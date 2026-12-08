import { useEffect, useRef, useState } from 'react';
import { FileText, ChevronDown, X, Workflow, Database, PanelsTopLeft } from 'lucide-react';
import { useGenerateSpec, useGenerateUserFlow, useGenerateCjm, type BpmnUserFlowResponse, type BpmnCjmResponse } from '@workspace/api-client-react';
import { buildDocxFromMarkdown } from '../utils/exportDocx';
import { downloadFile } from '../utils/downloadFile';
import { getUiText, type Language } from '../i18n';
import UserFlowDialog from './UserFlowDialog';
import CjmDialog from './CjmDialog';

type Props = {
  xml: string;
  getCurrentXml: () => Promise<string>;
  sourceDescription: string;
  disabled: boolean;
  hasDiagram: boolean;
  databasePending: boolean;
  language: Language;
  onAccessRequest: () => Promise<boolean>;
  onAccessError: (error: unknown) => Promise<boolean>;
  onGenerateDatabase: () => void;
  onGenerated: () => Promise<void>;
};

function getUserFlowErrorMessage(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const data = 'data' in error ? (error as { data?: unknown }).data : null;
  if (data && typeof data === 'object' && 'error' in data) {
    const message = (data as { error?: unknown }).error;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return error instanceof Error && error.message.trim() ? error.message : null;
}

export default function SpecExportButton({
  xml,
  getCurrentXml,
  sourceDescription,
  disabled,
  hasDiagram,
  databasePending,
  language,
  onAccessRequest,
  onAccessError,
  onGenerateDatabase,
  onGenerated,
}: Props) {
  const copy=getUiText(language);
  const [open,setOpen]=useState(false),[error,setError]=useState(false);
  const ref=useRef<HTMLDivElement>(null);
  const specMutation=useGenerateSpec();
  const userFlowMutation=useGenerateUserFlow();
  const cjmMutation=useGenerateCjm();
  const isPending=specMutation.isPending||userFlowMutation.isPending||cjmMutation.isPending||databasePending;
  const [userFlowOpen,setUserFlowOpen]=useState(false);
  const [userFlowLoading,setUserFlowLoading]=useState(false);
  const [userFlowError,setUserFlowError]=useState('');
  const [userFlowData,setUserFlowData]=useState<BpmnUserFlowResponse|null>(null);
  const [cjmOpen,setCjmOpen]=useState(false);
  const [cjmLoading,setCjmLoading]=useState(false);
  const [cjmError,setCjmError]=useState('');
  const [cjmData,setCjmData]=useState<BpmnCjmResponse|null>(null);
  useEffect(()=>{setError(false);},[xml]);
  useEffect(()=>{
    if(!open)return;
    const outside=(e:MouseEvent)=>{if(!ref.current?.contains(e.target as Node))setOpen(false);};
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false);};
    document.addEventListener('mousedown',outside);document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('mousedown',outside);document.removeEventListener('keydown',escape);};
  },[open]);
  const download=async(format:'md'|'docx')=>{
    setOpen(false);setError(false);
    if(disabled||isPending||!(await onAccessRequest()))return;
    try{
      const currentXml=await getCurrentXml();
      const response=await specMutation.mutateAsync({data:{xml:currentXml,sourceDescription}});
      if(!response.spec)throw new Error('Server returned an empty specification.');
      await onGenerated();
      if(format==='md')downloadFile(response.spec,'text/markdown;charset=UTF-8','tech-spec.md');
      else {
        const docx = buildDocxFromMarkdown(response.spec);
        const docxBuffer = new ArrayBuffer(docx.byteLength);
        new Uint8Array(docxBuffer).set(docx);
        downloadFile(docxBuffer,'application/vnd.openxmlformats-officedocument.wordprocessingml.document','tech-spec.docx');
      }
    }catch(error){
      if(!(await onAccessError(error)))setError(true);
    }
  };
  const generateUserFlow=async()=>{
    setOpen(false);
    if(disabled||isPending||!(await onAccessRequest()))return;
    setUserFlowData(null);
    setUserFlowError('');
    setUserFlowOpen(true);
    setUserFlowLoading(true);
    try{
      const currentXml=await getCurrentXml();
      const result=await userFlowMutation.mutateAsync({data:{xml:currentXml,language}});
      setUserFlowData(result);
      await onGenerated();
    }catch(error){
      if(await onAccessError(error)){
        setUserFlowOpen(false);
        return;
      }
      setUserFlowError(getUserFlowErrorMessage(error) ?? copy.userFlowGenerationError);
    }finally{
      setUserFlowLoading(false);
    }
  };
  const generateCjm=async()=>{
    setOpen(false);
    if(disabled||isPending||!(await onAccessRequest()))return;
    setCjmData(null);
    setCjmError('');
    setCjmOpen(true);
    setCjmLoading(true);
    try{
      const currentXml=await getCurrentXml();
      const result=await cjmMutation.mutateAsync({data:{xml:currentXml,language}});
      setCjmData(result);
      await onGenerated();
    }catch(error){
      if(await onAccessError(error)){
        setCjmOpen(false);
        return;
      }
      setCjmError(getUserFlowErrorMessage(error)??copy.cjmGenerationError);
    }finally{
      setCjmLoading(false);
    }
  };
  const generateDatabase=()=>{
    setOpen(false);
    setError(false);
    if(disabled||isPending)return;
    onGenerateDatabase();
  };
  const toggleMenu=async()=>{
    if(disabled||isPending||!(await onAccessRequest()))return;
    setOpen(value=>!value);
  };
  return <div ref={ref} style={{position:'relative'}}>
    <span style={{display:'inline-flex'}} title={disabled&&hasDiagram?copy.specTooltip:undefined}>
    <button type="button" className="secondary-btn" style={disabled?{pointerEvents:'none'}:undefined} disabled={disabled||isPending} onClick={()=>void toggleMenu()} aria-expanded={open} data-testid="button-generate-spec">
       {isPending?<><span className="spin"/>{databasePending?copy.sqlGenerating:cjmMutation.isPending?copy.cjmGenerating:userFlowMutation.isPending?copy.userFlowGenerating:copy.specGenerating}</>:<>{copy.specGenerate} <ChevronDown size={13}/></>}
    </button>
    </span>
    {open&&!disabled&&<div className="spec-menu" role="menu" data-testid="menu-spec-export">
      <button type="button" role="menuitem" onClick={()=>void download('md')} data-testid="button-spec-markdown"><FileText size={13}/> {copy.specDownloadMarkdown}</button>
      <button type="button" role="menuitem" onClick={()=>void download('docx')} data-testid="button-spec-docx"><FileText size={13}/> {copy.specDownloadWord}</button>
      <div className="spec-menu-separator" role="separator"/>
      <button type="button" role="menuitem" onClick={()=>void generateUserFlow()} data-testid="button-generate-user-flow"><Workflow size={13}/> {copy.userFlowGenerate}</button>
      <div className="spec-menu-separator" role="separator"/>
       <button type="button" role="menuitem" onClick={()=>void generateCjm()} data-testid="button-generate-cjm"><PanelsTopLeft size={13}/> {copy.cjmGenerate}</button>
       <div className="spec-menu-separator" role="separator"/>
      <button type="button" role="menuitem" onClick={generateDatabase} data-testid="button-generate-sql"><Database size={13}/> {copy.databaseButton}</button>
    </div>}
    {error&&<div className="spec-error" role="alert" data-testid="status-spec-error">
      <button type="button" className="spec-error-close" onClick={()=>setError(false)} aria-label={copy.closeError} title={copy.close} data-testid="button-close-spec-error"><X size={16} aria-hidden="true"/></button>
      <strong>{copy.specErrorTitle}</strong><br/>{copy.specErrorMessage}
    </div>}
    <UserFlowDialog
      open={userFlowOpen}
      loading={userFlowLoading}
      error={userFlowError}
      data={userFlowData}
      language={language}
      copy={copy}
      onOpenChange={setUserFlowOpen}
    />
    <CjmDialog
      open={cjmOpen}
      loading={cjmLoading}
      error={cjmError}
      data={cjmData}
      language={language}
      copy={copy}
      onOpenChange={setCjmOpen}
      onRetry={()=>void generateCjm()}
    />
  </div>;
}
