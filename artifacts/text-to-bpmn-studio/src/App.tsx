import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Crown, Lasso, Network, PanelLeftClose, PanelLeftOpen, Paperclip, Send, Undo2, Upload, X } from 'lucide-react';
import { useEditBpmnSelection, useGenerateSqlSchema, useRefineBpmn, useUploadDocument, type BpmnGraph, type BpmnSelectionOperation } from '@workspace/api-client-react';
import BPMNViewer, { type SelectedDiagramElement, type SelectionAnchor } from './components/BPMNViewer';
import SelectionPromptPopover from './components/SelectionPromptPopover';
import SpecExportButton from './components/SpecExportButton';
import AdminPanel from './components/AdminPanel';
import { isAdminRoutePath } from './utils/adminRoute';
import FaqDialog from './components/FaqDialog';
import FeedbackDialog from './components/FeedbackDialog';
import {
  appendBpmnXmlBelowXml,
  appendGraphBelowXml,
  extractBpmnXmlModel,
  generateBpmnXmlFromJson,
  mergeRefinementGraphs,
} from './utils/bpmnBuilder';
import { convertSvgToBpmnXml } from './utils/svgToBpmnXml';
import { MINIMAL_BPMN_XML } from './utils/mockBpmn';
import { parseGeneratedGraph } from './utils/parseGeneratedGraph';
import { detectSourceLanguage, getInitialLanguage, getUiText, localizeKnownError, type Language } from './i18n';

type ChatMessage={sender:'ai'|'user';text:string;canRollback?:boolean};
type DiagramSnapshot={
  graph:BpmnGraph;
  xml:string;
  chatMessages:ChatMessage[];
  isValidated:boolean;
  sqlSchema:string|null;
};
type AuthStatus={
  authenticated:boolean;
  user?:{
    email:string;
    hasActivePremium:boolean;
    freeGenerationsLeft?:number;
    isWhitelisted:boolean;
  };
};
type PaymentProvider='1plat'|'lemonsqueezy';
type LemonSqueezyWindow=Window&{
  LemonSqueezy?:{
    Setup?:(options:{eventHandler:(event:unknown)=>void})=>void;
    Loader?:{
      Hide?:()=>void;
    };
    Url?:{
      Open?:(url:string)=>void;
      Close?:()=>void;
    };
  };
};

function getErrorText(error: unknown): string | null {
  if (error && typeof error === 'object' && 'data' in error) {
    const data = (error as {data?:unknown}).data;
    if (data && typeof data === 'object' && 'error' in data &&
      typeof data.error === 'string' && data.error.trim()) return data.error;
  }
  if (error instanceof Error && error.message.trim()) return error.message;
  return null;
}

function getErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object' || !('status' in error)) return null;
  const status = (error as {status?:unknown}).status;
  return typeof status === 'number' ? status : null;
}

function buildSingleProcessDiagramXml(graph: BpmnGraph, language: Language): string {
  const xml = generateBpmnXmlFromJson(graph, undefined, language);
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.getElementsByTagName('parsererror').length ||
      document.documentElement.localName !== 'definitions' ||
      document.documentElement.namespaceURI !== 'http://www.omg.org/spec/BPMN/20100524/MODEL') {
    throw new Error('Не удалось подготовить обновлённую BPMN-диаграмму.');
  }

  const processes = Array.from(document.getElementsByTagNameNS(
    'http://www.omg.org/spec/BPMN/20100524/MODEL', 'process',
  ));
  const planes = Array.from(document.getElementsByTagNameNS(
    'http://www.omg.org/spec/BPMN/20100524/DI', 'BPMNPlane',
  ));
  const process = processes[0];
  const plane = planes.find(candidate => candidate.getAttribute('bpmnElement') === process?.getAttribute('id')) ?? planes[0];
  if (!process || !plane) throw new Error('В обновлённой BPMN-диаграмме не найден процесс или плоскость.');

  processes.slice(1).forEach(extra => extra.parentNode?.removeChild(extra));
  planes.filter(candidate => candidate !== plane).forEach(extra => extra.parentNode?.removeChild(extra));
  const diagram = plane.parentNode;
  Array.from(document.getElementsByTagNameNS('http://www.omg.org/spec/BPMN/20100524/DI', 'BPMNDiagram'))
    .filter(candidate => candidate !== diagram)
    .forEach(extra => extra.parentNode?.removeChild(extra));

  const finalXml = new XMLSerializer().serializeToString(document);
  const finalDocument = new DOMParser().parseFromString(finalXml, 'application/xml');
  if (finalDocument.getElementsByTagName('parsererror').length ||
      finalDocument.getElementsByTagNameNS('http://www.omg.org/spec/BPMN/20100524/MODEL', 'process').length !== 1 ||
      finalDocument.getElementsByTagNameNS('http://www.omg.org/spec/BPMN/20100524/DI', 'BPMNPlane').length !== 1) {
    throw new Error('Обновлённая схема должна содержать один процесс и одну плоскость BPMN.');
  }
  return finalXml;
}

function refinementErrorMessage(error: unknown, language: Language): string {
  const message = getErrorText(error);
  return message
    ? localizeKnownError(message, language)
    : getUiText(language).refinementErrorFallback;
}

const DESCRIPTION_DRAFT_KEY = 'text-to-bpmn-description-draft';

function getApiUrl(path: string): string {
  const apiBaseUrl = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, "");
  if (!apiBaseUrl) return path;
  return `${apiBaseUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

function isAllowedPaymentUrl(value: unknown, provider: PaymentProvider): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url=new URL(value);
    if(provider==='1plat'){
      return url.protocol==='https:'&&url.hostname==='pay.1plat.cash'&&/^\/pay\/[A-Za-z\d-]+\/?$/.test(url.pathname);
    }
    return url.protocol==='https:'&&(url.hostname==='lemonsqueezy.com'||url.hostname.endsWith('.lemonsqueezy.com'));
  }catch{
    return false;
  }
}

function readDescriptionDraft(): string {
  try {
    return typeof window === 'undefined'
      ? ''
      : window.sessionStorage.getItem(DESCRIPTION_DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveDescriptionDraft(value: string): void {
  try {
    if (typeof window === 'undefined') return;
    if (value) window.sessionStorage.setItem(DESCRIPTION_DRAFT_KEY, value);
    else window.sessionStorage.removeItem(DESCRIPTION_DRAFT_KEY);
  } catch {
    // Storage can be unavailable in private or restricted browsing contexts.
  }
}

function getGoogleLoginHref(): string {
  const apiBaseUrl = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, "");
  if (!apiBaseUrl) return "/api/auth/google?next=%2F";

  const loginUrl = new URL("/api/auth/google", apiBaseUrl);
  loginUrl.searchParams.set("next", `${window.location.origin}/`);
  return loginUrl.toString();
}

function StudioApp(){
  const [language,setLanguage]=useState<Language>(getInitialLanguage);
  const copy=getUiText(language);
  const [userInput,setUserInput]=useState(readDescriptionDraft);
  const [currentXml,setCurrentXml]=useState(MINIMAL_BPMN_XML);
  const [diagramImportVersion,setDiagramImportVersion]=useState(0);
  const [graph,setGraph]=useState<BpmnGraph>({nodes:[],edges:[]});
  const [hasGenerated,setHasGenerated]=useState(false);
  const [chatMessages,setChatMessages]=useState<ChatMessage[]>([]);
  const [chatInput,setChatInput]=useState('');
  const [isValidated,setIsValidated]=useState(false);
  const [sqlSchema,setSqlSchema]=useState<string|null>(null);
  const [sqlSchemaError,setSqlSchemaError]=useState('');
  const [isCopied,setIsCopied]=useState(false);
  const [aiError,setAiError]=useState('');
  const [isReplyPending,setIsReplyPending]=useState(false);
  const [isDocumentUploading,setIsDocumentUploading]=useState(false);
  const [isGenerating,setIsGenerating]=useState(false);
  const [isDiagramImporting,setIsDiagramImporting]=useState(false);
  const [isDiagramImportMenuOpen,setIsDiagramImportMenuOpen]=useState(false);
  const [diagramImportError,setDiagramImportError]=useState('');
  const [authStatus,setAuthStatus]=useState<AuthStatus|null>(null);
  const [isAuthPromptOpen,setIsAuthPromptOpen]=useState(false);
  const [isPremiumPromptOpen,setIsPremiumPromptOpen]=useState(false);
  const [isClearConfirmOpen,setIsClearConfirmOpen]=useState(false);
  /* // TODO: restore currency selector when SBP is added
  const [isPaymentMenuOpen,setIsPaymentMenuOpen]=useState(false);
  */
  const [isPaymentPending,setIsPaymentPending]=useState(false);
  const [isLemonCheckoutOpen,setIsLemonCheckoutOpen]=useState(false);
  const [paymentFailed,setPaymentFailed]=useState(false);
  const [paymentErrorMessage,setPaymentErrorMessage]=useState('');
  const [rollbackSnapshot,setRollbackSnapshot]=useState<DiagramSnapshot|null>(null);
  const [asideWidth,setAsideWidth]=useState(410);
  const [isSidebarCollapsed,setIsSidebarCollapsed]=useState(false);
  const [isResizing,setIsResizing]=useState(false);
  const replyRequestId=useRef(0);
  const uploadRequestId=useRef(0);
  const currentXmlRef=useRef(MINIMAL_BPMN_XML);
  const flushDiagramXml=useRef<(()=>Promise<string>)|null>(null);
  const resizeCanvas=useRef<(()=>void)|null>(null);
  const resizeCanvasTimer=useRef<number|undefined>(undefined);
  const sqlSourceXmlRef=useRef<string|null>(null);
  const sqlSchemaRequestId=useRef(0);
  const selectionEditor=useRef<((operations:BpmnSelectionOperation[])=>Promise<string>)|null>(null);
  const documentInput=useRef<HTMLInputElement>(null);
  const diagramInput=useRef<HTMLInputElement>(null);
  const diagramImportMenuRef=useRef<HTMLDivElement>(null);
  const diagramImportFormat=useRef<'xml'|'svg'>('xml');
  const messageEnd=useRef<HTMLDivElement>(null);
  /* // TODO: restore currency selector when SBP is added
  const paymentMenuRef=useRef<HTMLDivElement>(null);
  */
  const refine=useRefineBpmn();
  const editSelection=useEditBpmnSelection();
  const [isSelectionMode,setIsSelectionMode]=useState(false);
  const [selectedElements,setSelectedElements]=useState<SelectedDiagramElement[]>([]);
  const selectedElementIds=selectedElements.map(element=>element.id);
  const [selectionAnchor,setSelectionAnchor]=useState<SelectionAnchor|null>(null);
  const [selectionError,setSelectionError]=useState('');
  const [isSelectionPending,setIsSelectionPending]=useState(false);
  const selectionRequestId=useRef(0);
  const uploadDocument=useUploadDocument();
  const sqlSchemaMutation=useGenerateSqlSchema();
  const busy=isGenerating;
  const hasAiMessage=chatMessages.some(m=>m.sender==='ai');
  const hasTextToClear=Boolean(userInput||chatInput||chatMessages.length||aiError);
  const replaceDiagramXml=(xml:string)=>{
    currentXmlRef.current=xml;
    setCurrentXml(xml);
    setDiagramImportVersion(version=>version+1);
  };
  const handleModelerXmlChange=(xml:string)=>{
    currentXmlRef.current=xml;
    setCurrentXml(xml);
    try { setGraph(extractBpmnXmlModel(xml).graph); }
    catch(error) { console.error('Не удалось синхронизировать граф с холстом:',error); }
  };
  const registerDiagramXmlFlush=(flush:(()=>Promise<string>)|null)=>{
    flushDiagramXml.current=flush;
  };
  const registerCanvasResize=(resize:(()=>void)|null)=>{
    resizeCanvas.current=resize;
  };
  const scheduleCanvasResize=useCallback((delay=280)=>{
    if(resizeCanvasTimer.current!==undefined)window.clearTimeout(resizeCanvasTimer.current);
    resizeCanvasTimer.current=window.setTimeout(()=>{
      resizeCanvasTimer.current=undefined;
      window.requestAnimationFrame(()=>resizeCanvas.current?.());
    },delay);
  },[]);
  const getCurrentDiagramXml=useCallback(async()=>{
    const liveXml=await flushDiagramXml.current?.();
    return liveXml??currentXmlRef.current;
  },[]);
  const refreshAuth=useCallback(async():Promise<AuthStatus>=>{
    try{
      const response=await fetch(getApiUrl('/api/auth/me'),{credentials:'include',cache:'no-store'});
      const responseStatus=await response.json() as AuthStatus;
      const status=response.ok?responseStatus:{authenticated:false};
      setAuthStatus(status);
      return status;
    }catch{
      const status={authenticated:false};
      setAuthStatus(status);
      return status;
    }
  },[]);
  const ensureGenerationAccess=useCallback(async()=>{
    const status=await refreshAuth();
    if(status.authenticated!==true||!status.user){
      setIsAuthPromptOpen(true);
      return false;
    }
    const user=status.user;
    if(!user.isWhitelisted&&!user.hasActivePremium&&(user.freeGenerationsLeft??0)<=0){
      setIsPremiumPromptOpen(true);
      return false;
    }
    return true;
  },[refreshAuth]);
  const handleGenerationAccessError=useCallback(async(error:unknown)=>{
    const statusCode=getErrorStatus(error);
    const status=await refreshAuth();
    if(statusCode===401||status.authenticated!==true||!status.user){
      setIsAuthPromptOpen(true);
      return true;
    }
    const user=status.user;
    if(statusCode===402||(!user.isWhitelisted&&!user.hasActivePremium&&(user.freeGenerationsLeft??0)<=0)){
      setIsPremiumPromptOpen(true);
      return true;
    }
    return false;
  },[refreshAuth]);
  const clearSqlSchema=()=>{
    sqlSchemaRequestId.current+=1;
    sqlSourceXmlRef.current=null;
    setSqlSchema(null);
    setSqlSchemaError('');
    setIsCopied(false);
  };
  const requestSqlSchema=useCallback(async(xml:string,targetLanguage:Language)=>{
    const requestId=++sqlSchemaRequestId.current;
    setSqlSchemaError('');
    if(!(await ensureGenerationAccess()))return;
    try{
      const result=await sqlSchemaMutation.mutateAsync({data:{xml,language:targetLanguage}});
      if(requestId!==sqlSchemaRequestId.current)return;
      setSqlSchema(result.sql);
      await refreshAuth();
    }catch(error){
      if(requestId!==sqlSchemaRequestId.current)return;
      if(await handleGenerationAccessError(error))return;
      setSqlSchema(null);
      setSqlSchemaError(getErrorText(error)??getUiText(targetLanguage).sqlGenerationError);
    }
  },[ensureGenerationAccess,handleGenerationAccessError,refreshAuth,sqlSchemaMutation.mutateAsync]);
  const handleGenerateSqlSchema=async()=>{
    if(sqlSchemaMutation.isPending||!(await ensureGenerationAccess()))return;
    sqlSourceXmlRef.current=null;
    setSqlSchema(null);
    setSqlSchemaError('');
    try{
      const xml=await getCurrentDiagramXml();
      sqlSourceXmlRef.current=xml;
      await requestSqlSchema(xml,language);
    }catch(error){
      if(await handleGenerationAccessError(error))return;
      setSqlSchemaError(getErrorText(error)??copy.sqlGenerationError);
    }
  };
  const registerSelectionEditor=useCallback((editor:((operations:BpmnSelectionOperation[])=>Promise<string>)|null)=>{
    selectionEditor.current=editor;
  },[]);

  const handleLogout=async()=>{
    try{await fetch(getApiUrl('/api/auth/logout'),{method:'POST',credentials:'include'});}
    finally{await refreshAuth();}
  };
  const handlePaymentCheckout=async(provider:PaymentProvider)=>{
    if(authStatus?.authenticated!==true||!authStatus.user||isPaymentPending)return;
    setIsPaymentPending(true);setPaymentFailed(false);setPaymentErrorMessage('');
    try{
      const response=await fetch(getApiUrl('/api/payment/create'),{
        method:'POST',
        credentials:'include',
        headers:{'Content-Type':'application/json','Accept':'application/json'},
        body:JSON.stringify({provider}),
      });
      const payload=await response.json().catch(()=>null) as {url?:unknown;payment_url?:unknown;error?:unknown;details?:unknown}|null;
      if(response.status===401)await refreshAuth();
      const checkoutUrl=payload?.url;
      if(!response.ok){
        const detail=typeof payload?.details==='string'?payload.details:typeof payload?.error==='string'?payload.error:'';
        throw new Error(detail||copy.paymentError);
      }
      if(!isAllowedPaymentUrl(checkoutUrl,provider))throw new Error(copy.paymentError);
      /* // TODO: restore currency selector when SBP is added
      if(provider==='1plat'){
        setIsPremiumPromptOpen(false);
        setIsPaymentMenuOpen(false);
        window.location.assign(checkoutUrl);
        return;
      }
      */
      if(provider==='lemonsqueezy'){
        const lemonSqueezy=(window as LemonSqueezyWindow).LemonSqueezy;
        if(!lemonSqueezy?.Url?.Open)throw new Error(copy.paymentError);
        lemonSqueezy.Setup?.({
          eventHandler:(event)=>{
            if(event==='close'){
              lemonSqueezy.Loader?.Hide?.();
              setIsLemonCheckoutOpen(false);
            }
          },
        });
        lemonSqueezy.Url.Open(checkoutUrl);
        setIsPremiumPromptOpen(false);
        setIsLemonCheckoutOpen(true);
        return;
      }
    }catch(error){
      setPaymentErrorMessage(error instanceof Error?error.message:copy.paymentError);
      setPaymentFailed(true);
    }finally{
      setIsPaymentPending(false);
    }
  };
  const closeLemonCheckout=()=>{
    const lemonSqueezy=(window as LemonSqueezyWindow).LemonSqueezy;
    let didClose=false;
    try{
      if(lemonSqueezy?.Url?.Close){
        lemonSqueezy.Url.Close();
        didClose=true;
      }
    }catch{/* Keep the return control available if the overlay API fails. */}
    lemonSqueezy?.Loader?.Hide?.();
    if(didClose)setIsLemonCheckoutOpen(false);
  };

  useEffect(()=>{messageEnd.current?.scrollIntoView({behavior:'smooth'});},[chatMessages]);
  useEffect(()=>{void refreshAuth();},[refreshAuth]);
  useEffect(()=>{
    if(!diagramImportError)return;
    const timeout=window.setTimeout(()=>setDiagramImportError(''),3000);
    return()=>window.clearTimeout(timeout);
  },[diagramImportError]);
  useEffect(()=>{
    const onKeyDown=(event:KeyboardEvent)=>{
      if(event.defaultPrevented||(!event.ctrlKey&&!event.metaKey)||event.altKey||event.code!=='Backslash')return;
      const target=event.target;
      if(target instanceof HTMLElement&&(
        target.isContentEditable||target.matches('input,textarea,select,[contenteditable="true"]')
      ))return;
      event.preventDefault();
      setIsSidebarCollapsed(collapsed=>!collapsed);
    };
    document.addEventListener('keydown',onKeyDown);
    return()=>document.removeEventListener('keydown',onKeyDown);
  },[]);
  useEffect(()=>{
    scheduleCanvasResize();
    return()=>{
      if(resizeCanvasTimer.current!==undefined){
        window.clearTimeout(resizeCanvasTimer.current);
        resizeCanvasTimer.current=undefined;
      }
    };
  },[isSidebarCollapsed,scheduleCanvasResize]);
  /* // TODO: restore currency selector when SBP is added
  useEffect(()=>{
    if(!isPaymentMenuOpen)return;
    const onPointerDown=(event:PointerEvent)=>{
      if(event.target instanceof Node&&!paymentMenuRef.current?.contains(event.target))setIsPaymentMenuOpen(false);
    };
    const onKeyDown=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){
        setIsPaymentMenuOpen(false);
        paymentMenuRef.current?.querySelector<HTMLButtonElement>('[data-testid="button-premium-payment"]')?.focus();
      }
    };
    document.addEventListener('pointerdown',onPointerDown);
    document.addEventListener('keydown',onKeyDown);
    return()=>{
      document.removeEventListener('pointerdown',onPointerDown);
      document.removeEventListener('keydown',onKeyDown);
    };
  },[isPaymentMenuOpen]);
  */
  useEffect(()=>{
    if(!isClearConfirmOpen)return;
    const onKeyDown=(event:KeyboardEvent)=>{
      if(event.key==='Escape')setIsClearConfirmOpen(false);
    };
    document.addEventListener('keydown',onKeyDown);
    return()=>document.removeEventListener('keydown',onKeyDown);
  },[isClearConfirmOpen]);
  useEffect(()=>{
    if(!isDiagramImportMenuOpen)return;
    const onPointerDown=(event:PointerEvent)=>{
      if(event.target instanceof Node&&!diagramImportMenuRef.current?.contains(event.target))setIsDiagramImportMenuOpen(false);
    };
    const onKeyDown=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){
        setIsDiagramImportMenuOpen(false);
        diagramImportMenuRef.current?.querySelector<HTMLButtonElement>('[data-testid="button-import-diagram"]')?.focus();
      }
    };
    document.addEventListener('pointerdown',onPointerDown);
    document.addEventListener('keydown',onKeyDown);
    return()=>{
      document.removeEventListener('pointerdown',onPointerDown);
      document.removeEventListener('keydown',onKeyDown);
    };
  },[isDiagramImportMenuOpen]);
  /* // TODO: restore currency selector when SBP is added
  useEffect(()=>{
    if(authStatus?.authenticated!==true){
      setIsPaymentMenuOpen(false);
      setPaymentFailed(false);
    }
  },[authStatus?.authenticated]);
  */
  useEffect(()=>{saveDescriptionDraft(userInput);},[userInput]);
  useEffect(()=>{
    document.documentElement.lang=language;
    document.title=copy.pageTitle;
    document.querySelector('meta[name="description"]')?.setAttribute('content',copy.pageDescription);
    document.querySelector('meta[property="og:description"]')?.setAttribute('content',copy.pageDescription);
    document.querySelector('meta[name="twitter:description"]')?.setAttribute('content',copy.pageDescription);
  },[language,copy]);
  useEffect(()=>{
    const xml=sqlSourceXmlRef.current;
    if(xml)void requestSqlSchema(xml,language);
  },[language,requestSqlSchema]);
  useEffect(()=>()=>{replyRequestId.current+=1;uploadRequestId.current+=1;},[]);
  useEffect(()=>{
    if(!isResizing)return;
    const move=(e:MouseEvent)=>setAsideWidth(Math.min(800,Math.max(320,e.clientX)));
    const up=()=>{setIsResizing(false);document.body.style.cursor='';document.body.style.userSelect='';scheduleCanvasResize(80);};
    document.addEventListener('mousemove',move);document.addEventListener('mouseup',up);
    document.body.style.cursor='col-resize';document.body.style.userSelect='none';
    return()=>{document.removeEventListener('mousemove',move);document.removeEventListener('mouseup',up);};
  },[isResizing,scheduleCanvasResize]);

  const applyGeneratedResult=(response:unknown,description:string,generatedXml?:string)=>{
    const generatedGraph=parseGeneratedGraph(response);
    const appended=hasGenerated?appendGraphBelowXml(currentXmlRef.current,generatedGraph):null;
    const combined=appended?.graph??generatedGraph;
    const xml=appended?.xml??generatedXml??generateBpmnXmlFromJson(generatedGraph,undefined,language);
    setUserInput(description);setGraph(combined);replaceDiagramXml(xml);setHasGenerated(true);
    const conversationCopy=getUiText(detectSourceLanguage(description));
    const task=generatedGraph.nodes.find(n=>n.type==='userTask'||n.type==='serviceTask')?.name||conversationCopy.fallbackTaskName;
    const question=conversationCopy.questions[Math.floor(Math.random()*conversationCopy.questions.length)].replace('{{task}}',task);
    setChatMessages([{sender:'ai',text:question}]);setChatInput('');setIsValidated(false);
    clearSqlSchema();
  };

  const handleGenerate=async()=>{
    const description=userInput.trim();if(!description||busy||isDocumentUploading)return;
    if(!(await ensureGenerationAccess()))return;
    uploadRequestId.current+=1;
    replyRequestId.current+=1;
    setIsReplyPending(false);
    setIsGenerating(true);setAiError('');setChatMessages([]);setRollbackSnapshot(null);
    try{
      const response=await fetch(getApiUrl('/api/bpmn/generate'),{
        method:'POST',
        credentials:'include',
        headers:{'Content-Type':'application/json','Accept':'application/xml, application/json'},
        body:JSON.stringify({textPrompt:description}),
      });
      if(!response.ok){
        const payload=await response.json().catch(()=>null) as {error?:string}|null;
        throw new Error(payload?.error||`Ошибка генерации: HTTP ${response.status}.`);
      }
      const generatedXml=await response.text();
      const generatedGraph=extractBpmnXmlModel(generatedXml).graph;
      applyGeneratedResult({graph:generatedGraph},description,generatedXml);
      await refreshAuth();
    }catch(error){
      if(await handleGenerationAccessError(error))return;
      setAiError(getErrorText(error)??copy.generationError);
    }finally{
      setIsGenerating(false);
    }
  };

  const handleDocumentSelected=async(file:File)=>{
    const requestId=++uploadRequestId.current;
    replyRequestId.current+=1;
    setIsReplyPending(false);
    setIsDocumentUploading(true);setAiError('');
    try{
      const extension=file.name.split('.').pop()?.toLowerCase();
      if(extension==='md'||extension==='txt'){
        const importedText=(await file.text()).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
        if(importedText.length>100000)throw new Error('textPrompt must contain between 1 and 100000 characters.');
      }
      const result=await uploadDocument.mutateAsync({data:{file}});
      if(requestId!==uploadRequestId.current)return;
      if(result.description.length>100000)throw new Error('textPrompt must contain between 1 and 100000 characters.');
      setUserInput(result.description);
      setChatMessages([]);setRollbackSnapshot(null);
      setIsValidated(false);
    }catch(error){
      if(requestId!==uploadRequestId.current)return;
      setAiError(getErrorText(error)??copy.documentErrorFallback);
    }finally{
      if(requestId===uploadRequestId.current)setIsDocumentUploading(false);
    }
  };
  const handleDiagramImportSelected=async(event:ChangeEvent<HTMLInputElement>)=>{
    const file=event.currentTarget.files?.[0];
    event.currentTarget.value='';
    if(!file)return;
    if(isGenerating||isDocumentUploading||isDiagramImporting)return;
    setIsDiagramImporting(true);
    setDiagramImportError('');
    try{
      const fileContents=await file.text();
      const importFormat=diagramImportFormat.current;
      const importedXml=importFormat==='svg'
        ? convertSvgToBpmnXml(fileContents,language)
        : fileContents;
      const importedModel=extractBpmnXmlModel(importedXml);
      if(!importedModel.graph.nodes.length)throw new Error(copy.diagramImportError);
      const existingXml=await flushDiagramXml.current?.()??currentXmlRef.current;
      const combined=appendBpmnXmlBelowXml(existingXml,importedXml);
      setGraph(combined.graph);
      replaceDiagramXml(combined.xml);
      setHasGenerated(true);
      setChatMessages([]);
      setChatInput('');
      setRollbackSnapshot(null);
      setIsValidated(false);
      clearSqlSchema();
      setAiError('');
    }catch(error){
      setDiagramImportError(diagramImportFormat.current==='svg'
        ? copy.svgImportError
        : error instanceof Error?error.message:copy.diagramImportError);
    }finally{
      setIsDiagramImporting(false);
    }
  };
  const handleReply=async()=>{
    const answer=chatInput.trim();if(!answer||!hasAiMessage||isReplyPending)return;
    if(!(await ensureGenerationAccess()))return;
    const sourceLanguage=detectSourceLanguage(userInput.trim());
    setChatMessages(v=>[...v,{sender:'user',text:answer}]);setChatInput('');
    setIsReplyPending(true);
    const requestId=++replyRequestId.current;
    setRollbackSnapshot(null);
    try{
      const baselineXml=await flushDiagramXml.current?.()??currentXmlRef.current;
      const baselineModel=extractBpmnXmlModel(baselineXml);
      const baselineGraph=baselineModel.graph;
      const previousValidatorMessage=[...chatMessages].reverse().find(message=>message.sender==='ai')?.text;
      setGraph(baselineGraph);
      setRollbackSnapshot({
        graph:{nodes:baselineGraph.nodes.map(node=>({...node})),edges:baselineGraph.edges.map(edge=>({...edge}))},
        xml:baselineXml,
        chatMessages:chatMessages.map(message=>({...message})),
        isValidated,
        sqlSchema,
      });
      const result=await refine.mutateAsync({data:{
        description:userInput.trim(),
        answer,
        previousValidatorMessage,
        graph:baselineGraph,
      }});
      if(requestId!==replyRequestId.current)return;
      if(result.changed===false){
        setRollbackSnapshot(null);
        setChatMessages(v=>[...v,{sender:'ai',text:result.message}]);
        return;
      }
      const updatedGraph=parseGeneratedGraph(result.graph);
      const mergedGraph=mergeRefinementGraphs(baselineGraph,updatedGraph);
      const updatedXml=buildSingleProcessDiagramXml(mergedGraph,sourceLanguage);
      setGraph(extractBpmnXmlModel(updatedXml).graph);replaceDiagramXml(updatedXml);
      setChatMessages(v=>[...v,{sender:'ai',text:result.message,canRollback:true}]);
      setIsValidated(true);clearSqlSchema();
      await refreshAuth();
    }catch(error){
      if(requestId!==replyRequestId.current)return;
      if(await handleGenerationAccessError(error))return;
      setChatMessages(v=>[...v,{sender:'ai',text:refinementErrorMessage(error,sourceLanguage),canRollback:true}]);
    }finally{
      if(requestId===replyRequestId.current)setIsReplyPending(false);
    }
  };
  const handleRollback=()=>{
    if(!rollbackSnapshot)return;
    replyRequestId.current+=1;
    setGraph(rollbackSnapshot.graph);
    replaceDiagramXml(rollbackSnapshot.xml);
    setChatMessages(rollbackSnapshot.chatMessages);
    setIsValidated(rollbackSnapshot.isValidated);
    sqlSourceXmlRef.current=rollbackSnapshot.sqlSchema?rollbackSnapshot.xml:null;
    sqlSchemaRequestId.current+=1;
    setSqlSchema(rollbackSnapshot.sqlSchema);
    setSqlSchemaError('');
    setChatInput('');
    setIsReplyPending(false);
    setRollbackSnapshot(null);
  };
  const handleClearText=()=>{
    uploadRequestId.current+=1;
    replyRequestId.current+=1;
    setUserInput('');setChatMessages([]);setChatInput('');setAiError('');setIsReplyPending(false);setIsDocumentUploading(false);setRollbackSnapshot(null);
  };
  const canSelectOnDiagram=hasGenerated&&graph.nodes.length>0&&!isReplyPending&&!isDocumentUploading&&!isSelectionPending;
  const closeSelection=()=>{
    selectionRequestId.current+=1;
    setIsSelectionMode(false);setSelectedElements([]);setSelectionAnchor(null);setSelectionError('');setIsSelectionPending(false);
  };
  const toggleSelectionMode=()=>{
    if(isSelectionMode||selectedElementIds.length){closeSelection();return;}
    if(!canSelectOnDiagram)return;
    setSelectionError('');setIsSelectionMode(true);
  };
  const handleSelectionComplete=(elements:SelectedDiagramElement[],anchor:SelectionAnchor)=>{
    setIsSelectionMode(false);setSelectedElements(elements);setSelectionAnchor(anchor);setSelectionError('');
  };
  useEffect(()=>{
    if(!isSelectionMode&&!selectedElementIds.length)return;
    const cancelOnEscape=(event:KeyboardEvent)=>{ if(event.key==='Escape')closeSelection(); };
    document.addEventListener('keydown',cancelOnEscape);
    return()=>document.removeEventListener('keydown',cancelOnEscape);
  },[isSelectionMode,selectedElementIds.length]);
  useEffect(()=>{
    if(!hasGenerated&&(isSelectionMode||selectedElementIds.length))closeSelection();
  },[hasGenerated]);
  const handleSelectionApply=async(prompt:string)=>{
    if(!selectedElementIds.length||isSelectionPending)return;
    if(!(await ensureGenerationAccess()))return;
    const requestId=++selectionRequestId.current;
    replyRequestId.current+=1;
    setIsSelectionPending(true);setSelectionError('');
    const sourceLanguage=detectSourceLanguage(`${userInput}\n${graph.nodes.map(node=>node.name).join('\n')}`.trim()||prompt);
    try{
      const saveLiveXml=flushDiagramXml.current;
      if(!saveLiveXml)throw new Error('Редактор диаграммы ещё не готов.');
      const baselineXml=await saveLiveXml();
      const baselineGraph=extractBpmnXmlModel(baselineXml).graph;
      const result=await editSelection.mutateAsync({data:{xml:baselineXml,selectedElementIds,selectedElements,prompt}});
      if(requestId!==selectionRequestId.current)return;
      if(!result.operations.length){
        // Keep the selection open so the request can be rephrased; never claim a change that did not happen.
        setSelectionError(result.message||getUiText(sourceLanguage).selectionNoChange);
        setIsSelectionPending(false);
        return;
      }
      const applySelectionEdit=selectionEditor.current;
      if(!applySelectionEdit)throw new Error('Редактор диаграммы ещё не готов.');
      const updatedXml=await applySelectionEdit(result.operations);
      const updatedGraph=extractBpmnXmlModel(updatedXml).graph;
      setRollbackSnapshot({
        graph:{nodes:baselineGraph.nodes.map(node=>({...node})),edges:baselineGraph.edges.map(edge=>({...edge}))},
        xml:baselineXml,
        chatMessages:chatMessages.map(message=>({...message})),
        isValidated,
        sqlSchema,
      });
      setGraph(updatedGraph);
      setChatMessages(v=>[...v,{sender:'user',text:prompt},{sender:'ai',text:result.message,canRollback:true}]);
      setIsValidated(true);clearSqlSchema();
      setIsSelectionPending(false);setSelectedElements([]);setSelectionAnchor(null);
      await refreshAuth();
    }catch(error){
      if(requestId!==selectionRequestId.current)return;
      if(await handleGenerationAccessError(error))return;
      const message=getErrorText(error);
      setSelectionError(message?localizeKnownError(message,sourceLanguage):getUiText(sourceLanguage).selectionEditFallback);
      setIsSelectionPending(false);
    }
  };
  const handleClearCanvas=()=>{
    if(!hasGenerated)return;
    uploadRequestId.current+=1;
    replyRequestId.current+=1;
    replaceDiagramXml(MINIMAL_BPMN_XML);setGraph({nodes:[],edges:[]});setHasGenerated(false);setChatMessages([]);
    setChatInput('');setIsValidated(false);clearSqlSchema();setRollbackSnapshot(null);setIsReplyPending(false);setIsDocumentUploading(false);
    closeSelection();
    setIsClearConfirmOpen(false);
  };
  const requestClearCanvas=()=>{
    if(hasGenerated)setIsClearConfirmOpen(true);
  };
  const copySql=async()=>{
    if(!sqlSchema)return;
    try{
      await navigator.clipboard.writeText(sqlSchema);
    }catch{
      const temp=document.createElement('textarea');temp.value=sqlSchema;document.body.appendChild(temp);temp.select();document.execCommand('copy');temp.remove();
    }
    setIsCopied(true);window.setTimeout(()=>setIsCopied(false),2000);
  };
  const signedInUser=authStatus?.authenticated?authStatus.user:undefined;
  const needsGoogleLoginForGenerate=authStatus?.authenticated===false&&Boolean(userInput.trim());

  return <div className="studio-shell">
    <div className={`studio${isSidebarCollapsed?' sidebar-collapsed':''}`} data-testid="studio-workspace">
    <aside
      id="studio-sidebar"
      className={`control-rail${isSidebarCollapsed?' is-collapsed':''}`}
      style={{width:isSidebarCollapsed?0:asideWidth,flexBasis:isSidebarCollapsed?0:asideWidth}}
      aria-hidden={isSidebarCollapsed}
      inert={isSidebarCollapsed}
      onTransitionEnd={event=>{
        if(event.target!==event.currentTarget)return;
        if(!['width','flex-basis','padding-left','padding-right'].includes(event.propertyName))return;
        scheduleCanvasResize(60);
      }}
      data-testid="panel-controls"
    >
      <header className="brand">
        <div className="brand-identity">
          <img className="brand-mark" src="/favicon.svg" width={38} height={38} alt="" aria-hidden="true" draggable={false}/>
          <div className="brand-copy min-w-0 flex-1"><div className="brand-title">{copy.brandName}</div><div className="brand-caption truncate">{copy.brandCaption}</div></div>
        </div>
        <div className="brand-controls shrink-0">
          <button
            type="button"
            className="sidebar-toggle-btn"
            onClick={()=>setIsSidebarCollapsed(true)}
            aria-label={copy.collapseSidebar}
            title={copy.collapseSidebar}
            aria-controls="studio-sidebar"
            aria-expanded={!isSidebarCollapsed}
            data-testid="button-collapse-sidebar"
          >
            <PanelLeftClose size={15} aria-hidden="true"/>
          </button>
          <div className="language-switch" role="group" aria-label={copy.languageSwitcher} data-testid="language-switch">
          <button type="button" className={language==='en'?'active':''} aria-pressed={language==='en'} aria-label={copy.switchToEnglish} onClick={()=>setLanguage('en')} data-testid="button-language-en">Eng</button>
          <button type="button" className={language==='ru'?'active':''} aria-pressed={language==='ru'} aria-label={copy.switchToRussian} onClick={()=>setLanguage('ru')} data-testid="button-language-ru">Рус</button>
          </div>
        </div>
      </header>
      <section>
        <div className="description-head">
          <div className="section-title">{copy.describeProcess}</div>
          <button type="button" className="text-action" onClick={handleClearText} disabled={!hasTextToClear} title={hasTextToClear?copy.clearTextTitle:copy.nothingToClearTitle} data-testid="button-clear-text">{copy.clearText}</button>
        </div>
        <div className="description-import-row">
          <button type="button" className="import-btn" onClick={()=>documentInput.current?.click()} disabled={busy||isDocumentUploading} data-testid="button-import-document">
            {isDocumentUploading?<span className="spin import-spinner" aria-hidden="true"/>:<Paperclip size={13}/>}
            {isDocumentUploading?copy.processingDocument:copy.importDocument}
          </button>
          <span className="import-note">{copy.importNote}</span>
          <input ref={documentInput} type="file" accept=".docx,.txt,.md,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden aria-label={copy.chooseDocument} data-testid="input-import-document" onChange={event=>{
            const file=event.target.files?.[0];
            if(file)void handleDocumentSelected(file);
            event.target.value='';
          }}/>
        </div>
        <div className={`description-wrap${busy?' is-generating':''}`} aria-busy={busy} data-testid="description-loading-state">
          <textarea className={`description${busy?' is-blurred':''}`} value={userInput} onChange={e=>setUserInput(e.target.value)} placeholder={copy.descriptionPlaceholder} maxLength={100000} disabled={isDocumentUploading||busy} data-testid="input-process-description" aria-label={copy.descriptionAria}/>
          {busy&&<span className="description-loader" role="status" aria-label={copy.designingAria}>
            <span className="spin description-spinner" aria-hidden="true"/>
          </span>}
        </div>
        <div
          className={`generate-button-wrap${needsGoogleLoginForGenerate?' auth-required':''}`}
          tabIndex={needsGoogleLoginForGenerate?0:undefined}
          aria-label={needsGoogleLoginForGenerate?copy.loginToGenerateAria:undefined}
          aria-describedby={needsGoogleLoginForGenerate?'generate-login-tooltip':undefined}
          data-testid="generate-button-tooltip"
        >
          <button type="button" className="primary-btn" style={{width:'100%'}} onClick={()=>void handleGenerate()} disabled={busy||isDocumentUploading||!userInput.trim()} data-testid="button-generate-bpmn">
            {isDocumentUploading?copy.importingDocument:busy?copy.designingProcess:copy.generateDiagram}
          </button>
          {needsGoogleLoginForGenerate&&<span className="generate-tooltip" id="generate-login-tooltip" role="tooltip">{copy.loginWithGoogle}</span>}
        </div>
        {userInput.length > 10000&&<p className="generation-progress" role="note" data-testid="status-large-document">{copy.largeDocumentNotice}</p>}
        {busy&&<p className="generation-progress" role="status">{copy.modelBuildingProgress}</p>}
        {isDocumentUploading&&<p className="generation-progress" role="status" data-testid="status-document-upload">{copy.documentBuildingProgress}</p>}
        {aiError&&<div className="error-box" role="alert" data-testid="status-generation-error">{localizeKnownError(aiError,language)}</div>}
      </section>

      <section className="chat-box" aria-label={copy.validatorTitle}>
        <div className="chat-head">
          <div className="chat-status"><span className={`status-dot ${hasAiMessage?'active':''}`}/><span>{copy.validatorTitle}</span></div>
          <div className="chat-head-actions">
          <button type="button" className={`select-diagram-btn${isSelectionMode||selectedElementIds.length?' active':''}`} onClick={toggleSelectionMode} disabled={!isSelectionMode&&!selectedElementIds.length&&!canSelectOnDiagram} aria-pressed={isSelectionMode||selectedElementIds.length>0} title={copy.selectOnDiagramTitle} data-testid="button-select-on-diagram"><Lasso size={12}/>{copy.selectOnDiagram}</button>
          </div>
        </div>
        <div className="messages" data-testid="list-validator-messages">
          {chatMessages.length===0?<p className="chat-empty" data-testid="empty-validator">{copy.chatEmptyFirstLine}<br/>{copy.chatEmptySecondLine}</p>:chatMessages.map((m,i)=><div key={i} className={`message-row ${m.sender}${m.canRollback?' has-rollback':''}`}><div className={`message ${m.sender}`} data-testid={`message-validator-${i}`}>{m.text}</div>{m.canRollback&&i===chatMessages.length-1&&rollbackSnapshot&&<button type="button" className="rollback-btn" onClick={handleRollback} data-testid="button-rollback-validator-step"><Undo2 size={12}/>{copy.rollback}</button>}</div>)}
          {isReplyPending&&<p className="generation-progress" role="status" data-testid="status-refining-diagram">{copy.refiningDiagram}</p>}
          <div ref={messageEnd}/>
        </div>
        <div className="chat-compose">
          <input className="chat-input" value={chatInput} onChange={e=>setChatInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')handleReply();}} disabled={!hasAiMessage||isReplyPending||isDocumentUploading} placeholder={copy.replyPlaceholder} aria-label={copy.replyAria} data-testid="input-validator-reply"/>
          <button type="button" className="send-btn" onClick={handleReply} disabled={!hasAiMessage||!chatInput.trim()||isReplyPending||isDocumentUploading} data-testid="button-validator-reply"><Send size={13}/></button>
        </div>
      </section>
      <div className="control-rail-footer">
        <span className="eyebrow">v0.1</span>
        <div className="studio-help-actions">
          <FeedbackDialog key={signedInUser?.email ?? 'guest'} language={language} email={signedInUser?.email}/>
          <FaqDialog language={language}/>
        </div>
      </div>
    </aside>
    <div className={`resize-grip${isResizing?' dragging':''}${isSidebarCollapsed?' is-collapsed':''}`} onMouseDown={()=>setIsResizing(true)} title={copy.resizeTitle} role="separator" aria-label={copy.resizeAria} data-testid="resize-sidebar"/>
    <main className="work-area">
      <header className="topbar">
        <div className="canvas-heading">
          {isSidebarCollapsed&&<button
            type="button"
            className="sidebar-reopen-btn"
            onClick={()=>setIsSidebarCollapsed(false)}
            aria-label={copy.expandSidebar}
            title={copy.expandSidebar}
            aria-controls="studio-sidebar"
            aria-expanded={false}
            data-testid="button-expand-sidebar"
          >
            <PanelLeftOpen size={15} aria-hidden="true"/>
          </button>}
          <div className="canvas-icon"><Network size={16}/></div>
          <div><div className="canvas-title">{copy.canvasTitle}</div><div className="canvas-sub" data-testid="status-canvas-summary">{hasGenerated?copy.canvasSummary(graph.nodes.length,graph.edges.length):copy.canvasReady}</div></div>
        </div>
        <div className="toolbar">
          <div className="canvas-import-control" ref={diagramImportMenuRef}>
            <button
              type="button"
              className="secondary-btn canvas-import-btn"
              onClick={()=>setIsDiagramImportMenuOpen(open=>!open)}
              disabled={isDiagramImporting||isGenerating||isDocumentUploading}
              aria-expanded={isDiagramImportMenuOpen}
              aria-haspopup="menu"
              aria-controls="canvas-import-menu"
              data-testid="button-import-diagram"
            >
              {isDiagramImporting?<span className="spin" aria-hidden="true"/>:<Upload size={13}/>}
              {isDiagramImporting?copy.importingDiagram:copy.importDiagram}
              {!isDiagramImporting&&<ChevronDown size={13}/>}
            </button>
            {isDiagramImportMenuOpen&&<div className="spec-menu canvas-import-menu" id="canvas-import-menu" role="menu" data-testid="menu-import-diagram">
              <button type="button" role="menuitem" onClick={()=>{
                diagramImportFormat.current='xml';
                setIsDiagramImportMenuOpen(false);
                diagramInput.current?.click();
              }} data-testid="button-import-xml">{copy.importXml}</button>
              <button type="button" role="menuitem" onClick={()=>{
                diagramImportFormat.current='svg';
                setIsDiagramImportMenuOpen(false);
                diagramInput.current?.click();
              }} data-testid="button-import-svg">{copy.importSvg}</button>
            </div>}
            <input
              ref={diagramInput}
              type="file"
              accept=".bpmn,.xml,.svg,application/xml,text/xml,image/svg+xml"
              onChange={event=>void handleDiagramImportSelected(event)}
              hidden
              data-testid="input-import-diagram"
              aria-label={copy.importDiagram}
            />
          </div>
          <SpecExportButton xml={currentXml} getCurrentXml={getCurrentDiagramXml} sourceDescription={userInput} disabled={!hasGenerated} hasDiagram={hasGenerated} databasePending={sqlSchemaMutation.isPending} language={language} onAccessRequest={ensureGenerationAccess} onAccessError={handleGenerationAccessError} onGenerateDatabase={()=>void handleGenerateSqlSchema()} onGenerated={async()=>{await refreshAuth();}}/>
          {signedInUser&&!signedInUser.hasActivePremium&&!signedInUser.isWhitelisted&&<div className="payment-control">
            <button
              type="button"
              className="payment-trigger"
              disabled={isPaymentPending}
              data-testid="button-premium-payment"
              onClick={()=>{
                setPaymentFailed(false);
                setPaymentErrorMessage('');
                void handlePaymentCheckout('lemonsqueezy');
              }}
            >
              {isPaymentPending?<><span className="spin" aria-hidden="true"/>{copy.paymentCreating}</>:<><Crown size={13}/>{copy.buyPremium}</>}
            </button>
            {paymentFailed&&<div className="payment-error" role="alert" data-testid="status-payment-error">{paymentErrorMessage||copy.paymentError}</div>}
            {/* // TODO: restore currency selector when SBP is added
            <div className="payment-control" ref={paymentMenuRef}>
              <button
                type="button"
                className="payment-trigger"
                aria-expanded={isPaymentMenuOpen}
                aria-controls="premium-payment-menu"
                disabled={isPaymentPending}
                data-testid="button-premium-payment"
                onClick={()=>{
                  setPaymentFailed(false);
                  setPaymentErrorMessage('');
                  setIsPaymentMenuOpen(open=>!open);
                }}
              >
                {isPaymentPending?<><span className="spin" aria-hidden="true"/>{copy.paymentCreating}</>:<><Crown size={13}/>{copy.buyPremium}<ChevronDown size={13}/></>}
              </button>
              {isPaymentMenuOpen&&<div className="payment-menu" id="premium-payment-menu" role="group" aria-label={copy.paymentCurrencyAria}>
              <div className="payment-menu-title">{copy.paymentCurrencyPrompt}</div>
              <button type="button" className="payment-option" disabled={isPaymentPending} data-testid="button-pay-sbp" onClick={()=>void handlePaymentCheckout('1plat')}>
                <span className="payment-currency-mark" aria-hidden="true">₽</span>
                <span>{copy.payInRublesSbp}</span>
              </button>
              <button type="button" className="payment-option" disabled={isPaymentPending} data-testid="button-pay-usd" onClick={()=>void handlePaymentCheckout('lemonsqueezy')}>
                <span className="payment-currency-mark" aria-hidden="true">$</span>
                <span>{copy.payInUsd}</span>
              </button>
              {paymentFailed&&<div className="payment-error" role="alert" data-testid="status-payment-error">{paymentErrorMessage||copy.paymentError}</div>}
              </div>}
            </div>
            */}
          </div>}
          <div className={`auth-bar${signedInUser?' is-authenticated':''}`} data-testid="auth-status">
            {signedInUser?<>
              <div className="auth-summary">
                <span className="auth-email" title={signedInUser.email}>{signedInUser.email}</span>
                <span
                  className={`auth-quota${signedInUser.isWhitelisted === true ? ' admin-unlimited' : ''}`}
                  data-testid="status-user-quota"
                >
                  {signedInUser.isWhitelisted === true
                    ? copy.adminUnlimited
                    : signedInUser.hasActivePremium
                      ? copy.unlimited
                      : copy.freeQuota(signedInUser.freeGenerationsLeft ?? 0)}
                </span>
              </div>
              <button type="button" className="auth-action" onClick={()=>void handleLogout()}>{copy.logout}</button>
            </>:<>
              <span className="auth-prompt" title={copy.authPrompt}>{authStatus===null?copy.authChecking:copy.authPrompt}</span>
              <a className="auth-action" href={getGoogleLoginHref()} onClick={()=>saveDescriptionDraft(userInput)}>{copy.loginWithGoogle}</a>
            </>}
          </div>
        </div>
      </header>
      <div className="canvas-wrap" data-testid="panel-bpmn-canvas">
        <BPMNViewer
          xml={currentXml}
          importVersion={diagramImportVersion}
          language={language}
          onXmlChange={handleModelerXmlChange}
          onRegisterXmlFlush={registerDiagramXmlFlush}
          onRegisterCanvasResize={registerCanvasResize}
          onRegisterSelectionEditor={registerSelectionEditor}
          selectionMode={isSelectionMode}
          highlightedIds={selectedElementIds}
          onSelectionComplete={handleSelectionComplete}
        />
        {selectedElementIds.length>0&&createPortal(<SelectionPromptPopover
          anchor={selectionAnchor}
          count={selectedElementIds.length}
          copy={copy}
          pending={isSelectionPending}
          error={selectionError}
          onApply={prompt=>void handleSelectionApply(prompt)}
          onCancel={closeSelection}
        />,document.body)}
        {diagramImportError&&<div className="canvas-import-error" role="alert" data-testid="status-diagram-import-error">{diagramImportError}</div>}
        <button type="button" className="canvas-clear" onClick={requestClearCanvas} disabled={!hasGenerated} data-testid="button-clear-canvas">{copy.clearCanvas}</button>
      </div>
    </main>
    </div>
    {(sqlSchema!==null||sqlSchemaError)&&<div className="modal-backdrop" onClick={clearSqlSchema} role="presentation">
      <div className="sql-modal" role="dialog" aria-modal="true" aria-labelledby="sql-heading" onClick={e=>e.stopPropagation()}>
        <div className="modal-head"><div><h2 id="sql-heading">{copy.sqlTitle}</h2><p>{copy.sqlDescription}</p></div><div className="modal-actions">
          <button type="button" onClick={()=>void copySql()} disabled={!sqlSchema||sqlSchemaMutation.isPending} data-testid="button-copy-sql">{isCopied?copy.copied:copy.copySql}</button>
          <button type="button" onClick={clearSqlSchema} data-testid="button-close-sql">{copy.close}</button>
        </div></div>
        {sqlSchemaError?<div className="error-box" role="alert">{sqlSchemaError}</div>:<pre className="sql-code" data-testid="result-sql-schema"><code>{sqlSchema}</code></pre>}
      </div>
    </div>}
    {isAuthPromptOpen&&<div className="modal-backdrop" onClick={()=>setIsAuthPromptOpen(false)} role="presentation">
      <section className="access-modal" role="dialog" aria-modal="true" aria-labelledby="auth-required-heading" onClick={event=>event.stopPropagation()} data-testid="modal-auth-required">
        <button type="button" className="access-modal-close" onClick={()=>setIsAuthPromptOpen(false)} aria-label={copy.closeAccessPrompt}><X size={16}/></button>
        <h2 id="auth-required-heading">{copy.authRequiredTitle}</h2>
        <p>{copy.authRequiredMessage}</p>
        <a className="access-modal-primary" href={getGoogleLoginHref()} onClick={()=>saveDescriptionDraft(userInput)} data-testid="button-login-for-generation">{copy.loginWithGoogle}</a>
      </section>
    </div>}
    {isPremiumPromptOpen&&<div className="modal-backdrop" onClick={()=>setIsPremiumPromptOpen(false)} role="presentation">
      <section className="access-modal" role="dialog" aria-modal="true" aria-labelledby="premium-required-heading" onClick={event=>event.stopPropagation()} data-testid="modal-premium-required">
        <button type="button" className="access-modal-close" onClick={()=>setIsPremiumPromptOpen(false)} aria-label={copy.closeAccessPrompt}><X size={16}/></button>
        <h2 id="premium-required-heading">{copy.premiumRequiredTitle}</h2>
        <p>{copy.premiumRequiredMessage}</p>
        <div className="access-modal-options">
          <button type="button" className="payment-option" disabled={isPaymentPending} onClick={()=>void handlePaymentCheckout('lemonsqueezy')} data-testid="button-premium-usd">
            {isPaymentPending?<><span className="spin" aria-hidden="true"/><span>{copy.paymentCreating}</span></>:<><span className="payment-currency-mark" aria-hidden="true">$</span><span>{copy.payInUsd}</span></>}
          </button>
          {/* // TODO: restore currency selector when SBP is added
          <button type="button" className="payment-option" disabled={isPaymentPending} onClick={()=>void handlePaymentCheckout('1plat')} data-testid="button-premium-sbp">
            <span className="payment-currency-mark" aria-hidden="true">₽</span><span>{copy.payInRublesSbp}</span>
          </button>
          */}
        </div>
        {paymentFailed&&<div className="payment-error" role="alert" data-testid="status-premium-modal-payment-error">{paymentErrorMessage||copy.paymentError}</div>}
        <button type="button" className="access-modal-secondary" onClick={()=>setIsPremiumPromptOpen(false)}>{copy.closeAccessPrompt}</button>
      </section>
    </div>}
    {isClearConfirmOpen&&createPortal(
      <div className="modal-backdrop clear-confirm-backdrop" style={{zIndex:9999}} onClick={()=>setIsClearConfirmOpen(false)} role="presentation" data-testid="modal-clear-confirmation-backdrop">
        <section className="clear-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="clear-confirm-heading" onClick={event=>event.stopPropagation()} data-testid="modal-clear-confirmation">
          <h2 id="clear-confirm-heading">{copy.clearCanvasConfirmMessage}</h2>
          <div className="clear-confirm-actions">
            <button type="button" className="clear-confirm-cancel" onClick={()=>setIsClearConfirmOpen(false)} data-testid="button-cancel-clear-canvas">{copy.clearCanvasConfirmCancel}</button>
            <button type="button" className="clear-confirm-delete" onClick={handleClearCanvas} data-testid="button-confirm-clear-canvas">{copy.clearCanvasConfirmDelete}</button>
          </div>
        </section>
      </div>,
      document.body,
    )}
    {isLemonCheckoutOpen&&createPortal(
      <button
        type="button"
        className="flex h-10 w-10 items-center justify-center rounded-full border border-[#d5e0dc] bg-white text-[#267b70] shadow-lg transition hover:bg-[#f0f7f4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#267b70]"
        style={{position:'fixed',top:'42px',left:'10px',zIndex:2147483647}}
        aria-label={copy.paymentClose}
        title={copy.paymentClose}
        onClick={closeLemonCheckout}
        data-testid="button-close-lemon-checkout"
      >
        <X size={18} aria-hidden="true"/>
      </button>,
      document.body,
    )}
  </div>;
}

export default function App(){
  const isAdminRoute = typeof window !== 'undefined' &&
    isAdminRoutePath(window.location.pathname);
  return isAdminRoute ? <AdminPanel/> : <StudioApp/>;
}
