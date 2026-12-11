import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { BpmnSelectionOperation } from '@workspace/api-client-react';
import BpmnModeler from 'bpmn-js/lib/Modeler';
import { Download } from 'lucide-react';
import { downloadFile } from '../utils/downloadFile';
import { embedBpmnXmlInSvg } from '../utils/svgToBpmnXml';
import { prepareBpmnSvgForDownload } from '../utils/bpmnSvgExport';
import { taskChooserPaletteModule } from './taskChooserPalette';
import { getUiText, translateBpmnUi, type Language } from '../i18n';
import { applyBpmnSelectionOperations } from '../utils/bpmnSelectionOperations';
import { ensureBpmnXmlLabels } from '../utils/bpmnBuilder';

type Viewbox = {x:number;y:number;width:number;height:number;scale:number};
type CanvasApi = {
  zoom: (value:string|number)=>void;
  viewbox: (box?:Omit<Viewbox,'scale'>)=>Viewbox;
  resized: ()=>void;
  addMarker: (id:string,marker:string)=>void;
  removeMarker: (id:string,marker:string)=>void;
};
type DiagramElement = {
  id:string;
  type:string;
  x?:number;y?:number;width?:number;height?:number;
  waypoints?:Array<{x:number;y:number}>;
  source?:{id:string};
  target?:{id:string};
  businessObject?:{id?:string;name?:string;$type?:string;$instanceOf?:(type:string)=>boolean};
};
type ElementRegistryApi = {getAll:()=>DiagramElement[]};
export type SelectionAnchor = {clientX:number;clientY:number};
export type SelectedDiagramElement = {id:string;name:string;type:string;sourceId?:string;targetId?:string};
type Marquee = {startX:number;startY:number;x:number;y:number};
const SELECTION_MARKER='ai-selected';
const DRAG_THRESHOLD=4;
type ShapeType = 'bpmn:Task'|'bpmn:UserTask'|'bpmn:ServiceTask'|'bpmn:ExclusiveGateway'|'bpmn:ParallelGateway'|'bpmn:EventBasedGateway';
type ChooserKind = 'task'|'gateway';
type ChooserPosition = {left:number;top:number};
type ChooserEvent = {sourceEvent:Event};
type EventBusApi = {
  on: (eventName:string, callback:(event:ChooserEvent)=>void)=>void;
  off: (eventName:string, callback:(event:ChooserEvent)=>void)=>void;
};
type CreateApi = {start:(event:Event,element:unknown)=>void};
type ElementFactoryApi = {createShape:(attributes:{type:ShapeType})=>unknown};

export default function BPMNViewer({
  xml,
  importVersion,
  language,
  onXmlChange,
  onRegisterXmlFlush,
  onRegisterCanvasResize,
  onRegisterSelectionEditor,
  selectionMode=false,
  highlightedIds=[],
  preserveViewportVersion=-1,
  onSelectionComplete,
}:{
  xml:string;
  importVersion:number;
  language:Language;
  onXmlChange:(xml:string)=>void;
  onRegisterXmlFlush:(flush:(()=>Promise<string>)|null)=>void;
  onRegisterCanvasResize:(resize:(()=>void)|null)=>void;
  onRegisterSelectionEditor?:(editor:((operations:BpmnSelectionOperation[])=>Promise<string>)|null)=>void;
  selectionMode?:boolean;
  highlightedIds?:string[];
  /** Import version whose re-render should keep the current zoom and scroll instead of fitting the viewport. */
  preserveViewportVersion?:number;
  onSelectionComplete?:(elements:SelectedDiagramElement[],anchor:SelectionAnchor)=>void;
}) {
  const copy=getUiText(language);
  const host = useRef<HTMLDivElement>(null);
  const chooser = useRef<HTMLDivElement>(null);
  const chooserTrigger = useRef<HTMLElement|null>(null);
  const modeler = useRef<BpmnModeler|null>(null);
  const incomingXml = useRef(xml);
  const languageRef = useRef(language);
  const onXmlChangeRef = useRef(onXmlChange);
  const onRegisterXmlFlushRef = useRef(onRegisterXmlFlush);
  const onRegisterCanvasResizeRef = useRef(onRegisterCanvasResize);
  const onRegisterSelectionEditorRef = useRef(onRegisterSelectionEditor);
  const importing = useRef(false);
  const importRequestId = useRef(0);
  const importPromise = useRef<Promise<void>>(Promise.resolve());
  const exportRequestId = useRef(0);
  const exportTimer = useRef<number|undefined>(undefined);
  const [chooserKind,setChooserKind] = useState<ChooserKind|null>(null);
  const [chooserPosition,setChooserPosition] = useState<ChooserPosition>({left:68,top:8});
  const [renderError,setRenderError] = useState(false);
  const [exportError,setExportError] = useState<'xml'|'svg'|null>(null);
  const [modelerReady,setModelerReady] = useState(false);
  const [marquee,setMarquee] = useState<Marquee|null>(null);
  const [hint,setHint] = useState<{x:number;y:number}|null>(null);
  const [liveSelection,setLiveSelection] = useState<string[]>([]);
  const preserveViewportVersionRef = useRef(preserveViewportVersion);
  preserveViewportVersionRef.current=preserveViewportVersion;
  incomingXml.current=xml;
  // Last XML the modeler imported or exported; any other incoming xml string must be re-imported.
  const modelerXml = useRef<string|null>(null);
  const [syncTick,setSyncTick] = useState(0);
  languageRef.current=language;
  onXmlChangeRef.current=onXmlChange;
  onRegisterXmlFlushRef.current=onRegisterXmlFlush;
  onRegisterCanvasResizeRef.current=onRegisterCanvasResize;
  onRegisterSelectionEditorRef.current=onRegisterSelectionEditor;
  useEffect(()=>{
    if(!host.current) return;
    const instance = new BpmnModeler({
      container:host.current,
      additionalModules:[
        taskChooserPaletteModule,
        {
          translate: ['value', (template:string,replacements?:Record<string,string>) =>
            translateBpmnUi(template,languageRef.current,replacements)],
        },
      ],
    });
    modeler.current=instance;
    const canvas=instance.get<CanvasApi>('canvas');
    onRegisterCanvasResizeRef.current(()=>canvas.resized());
    setModelerReady(true);
    const eventBus=instance.get('eventBus') as EventBusApi;
    const flushXml=async()=>{
      exportRequestId.current++;
      if(exportTimer.current!==undefined)window.clearTimeout(exportTimer.current);
      await importPromise.current;
      const result=await instance.saveXML({format:true});
      if(!result.xml)throw new Error('Не удалось получить актуальный BPMN XML с холста.');
      modelerXml.current=result.xml;
      incomingXml.current=result.xml;
      onXmlChangeRef.current(result.xml);
      return result.xml;
    };
    onRegisterXmlFlushRef.current(flushXml);
    const applySelectionEdit=async(operations:BpmnSelectionOperation[])=>{
      await importPromise.current;
      if(!operations.length) {
        const saved=await flushXml();
        return saved;
      }
      let commandCount=0;
      const trackCommand=()=>{commandCount++;};
      eventBus.on('commandStack.changed',trackCommand);
      let result:{xml?:string};
      try {
        applyBpmnSelectionOperations(instance,operations);
        exportRequestId.current++;
        if(exportTimer.current!==undefined)window.clearTimeout(exportTimer.current);
        result=await instance.saveXML({format:true});
        if(!result.xml)throw new Error('Не удалось сохранить изменённую BPMN-диаграмму.');
      } catch(error) {
        eventBus.off('commandStack.changed',trackCommand);
        const commandStack=instance.get('commandStack') as {undo:()=>void};
        for(let index=0;index<commandCount;index++)commandStack.undo();
        exportRequestId.current++;
        if(exportTimer.current!==undefined)window.clearTimeout(exportTimer.current);
        throw error;
      }
      eventBus.off('commandStack.changed',trackCommand);
      modelerXml.current=result.xml;
      incomingXml.current=result.xml!;
      onXmlChangeRef.current(result.xml!);
      return result.xml!;
    };
    onRegisterSelectionEditorRef.current?.(applySelectionEdit);
    const saveManualChanges=()=>{
      if(importing.current)return;
      const requestId=++exportRequestId.current;
      if(exportTimer.current!==undefined)window.clearTimeout(exportTimer.current);
      exportTimer.current=window.setTimeout(async()=>{
        try {
          const result=await instance.saveXML({format:true});
          if(requestId!==exportRequestId.current||importing.current||!result.xml)return;
          modelerXml.current=result.xml;
          onXmlChangeRef.current(result.xml);
        } catch(error) {
          console.error('Не удалось сохранить изменения диаграммы:',error);
        }
      },120);
    };
    eventBus.on('commandStack.changed',saveManualChanges);
    const toggleChooser=(kind:ChooserKind)=>( {sourceEvent}:ChooserEvent )=>{
      const stage=host.current;
      if(!stage)return;
      const action=kind==='task'?'create.task':'create.exclusive-gateway';
      const target=sourceEvent.target;
      const entry=target instanceof Element
        ? target.closest<HTMLElement>(`.djs-palette [data-action="${action}"]`)
        : null;
      const trigger=entry??stage.querySelector<HTMLElement>(`.djs-palette [data-action="${action}"]`);
      if(!trigger)return;
      const stageRect=stage.getBoundingClientRect();
      const triggerRect=trigger.getBoundingClientRect();
      const left=triggerRect.right-stageRect.left+12;
      const panelHeight=300;
      const top=Math.min(
        Math.max(8,triggerRect.top-stageRect.top),
        Math.max(8,stageRect.height-panelHeight-8),
      );
      chooserTrigger.current=trigger;
      setChooserPosition({left,top});
      setChooserKind(current=>current===kind?null:kind);
    };
    const toggleTaskChooser=toggleChooser('task');
    const toggleGatewayChooser=toggleChooser('gateway');
    eventBus.on('taskChooser.toggle',toggleTaskChooser);
    eventBus.on('gatewayChooser.toggle',toggleGatewayChooser);
    return ()=>{
      eventBus.off('taskChooser.toggle',toggleTaskChooser);
      eventBus.off('gatewayChooser.toggle',toggleGatewayChooser);
      eventBus.off('commandStack.changed',saveManualChanges);
      if(exportTimer.current!==undefined)window.clearTimeout(exportTimer.current);
      onRegisterSelectionEditorRef.current?.(null);
      onRegisterXmlFlushRef.current(null);
      onRegisterCanvasResizeRef.current(null);
      instance.destroy();
      modeler.current=null;
    };
  },[]);
  useEffect(()=>{
    if(!modelerReady)return;
    const root=host.current;
    if(!root)return;
    const updateTitles=()=>{
      root.querySelectorAll<HTMLElement>('[title]').forEach(entry=>{
        const title=entry.getAttribute('title');
        if(title)entry.setAttribute('title',translateBpmnUi(title,languageRef.current));
      });
    };
    updateTitles();
    const observer=new MutationObserver(updateTitles);
    observer.observe(root,{childList:true,subtree:true});
    return()=>observer.disconnect();
  },[language,modelerReady]);
  useEffect(()=>{
    if(!chooserKind)return;
    const closeOnOutsidePointer=(event:PointerEvent)=>{
      const target=event.target;
      if(!(target instanceof Node))return;
      if(chooser.current?.contains(target)||chooserTrigger.current?.contains(target))return;
      setChooserKind(null);
    };
    const closeOnEscape=(event:KeyboardEvent)=>{
      if(event.key!=='Escape')return;
      setChooserKind(null);
      chooserTrigger.current?.focus();
    };
    document.addEventListener('pointerdown',closeOnOutsidePointer);
    document.addEventListener('keydown',closeOnEscape);
    return ()=>{
      document.removeEventListener('pointerdown',closeOnOutsidePointer);
      document.removeEventListener('keydown',closeOnEscape);
    };
  },[chooserKind]);
  useEffect(()=>{
    const requestId=++importRequestId.current;
    exportRequestId.current++;
    if(exportTimer.current!==undefined)window.clearTimeout(exportTimer.current);
    let disposed=false;
    const render=async()=>{
      if(!modeler.current)return;
      importing.current=true;
      const keepViewport=preserveViewportVersionRef.current===importVersion;
      let previousViewbox:Viewbox|null=null;
      if(keepViewport) {
        try { previousViewbox=modeler.current.get<CanvasApi>('canvas').viewbox(); } catch { previousViewbox=null; }
      }
      try {
        const incoming=incomingXml.current;
        const nextXml=ensureBpmnXmlLabels(incoming,languageRef.current);
        if(nextXml!==incoming) {
          incomingXml.current=nextXml;
          onXmlChangeRef.current(nextXml);
        }
        modelerXml.current=nextXml;
        await modeler.current.importXML(nextXml);
        if(disposed)return;
        setRenderError(false);
        const canvas=modeler.current.get<CanvasApi>('canvas');
        if(previousViewbox)canvas.viewbox({x:previousViewbox.x,y:previousViewbox.y,width:previousViewbox.width,height:previousViewbox.height});
        else canvas.zoom('fit-viewport');
      }catch(error){
        if(!disposed){ console.error('Ошибка BPMN:',error);setRenderError(true); }
      }finally{
        if(requestId===importRequestId.current)importing.current=false;
      }
    };
    importPromise.current=render();
    void importPromise.current;
    return ()=>{disposed=true;};
  },[importVersion,syncTick]);
  // Safety net: if the parent passes a new XML string without bumping importVersion, redraw the canvas anyway.
  useEffect(()=>{
    if(!modelerReady||modelerXml.current===null||xml===modelerXml.current)return;
    setSyncTick(tick=>tick+1);
  },[xml,modelerReady]);
  // Elements currently outlined: the live marquee result while dragging, otherwise the confirmed selection.
  const outlinedIds=selectionMode&&liveSelection.length?liveSelection:highlightedIds;
  const outlinedKey=outlinedIds.join('|');
  useEffect(()=>{
    const instance=modeler.current;
    if(!instance||!modelerReady)return;
    const ids=outlinedKey?outlinedKey.split('|'):[];
    const canvas=instance.get<CanvasApi>('canvas');
    const registry=instance.get<ElementRegistryApi>('elementRegistry');
    const existing=new Set(registry.getAll().map(element=>element.id));
    const applied=ids.filter(id=>existing.has(id));
    applied.forEach(id=>canvas.addMarker(id,SELECTION_MARKER));
    return()=>{
      const stillExisting=new Set(registry.getAll().map(element=>element.id));
      applied.forEach(id=>{ if(stillExisting.has(id))canvas.removeMarker(id,SELECTION_MARKER); });
    };
  },[outlinedKey,modelerReady,importVersion]);
  useEffect(()=>{
    if(selectionMode)return;
    setMarquee(null);setHint(null);setLiveSelection([]);
  },[selectionMode]);
  const selectableElements=():DiagramElement[]=>{
    const instance=modeler.current;
    if(!instance)return [];
    return instance.get<ElementRegistryApi>('elementRegistry').getAll().filter(element=>
      element.type!=='label'&&!element.id.endsWith('_label')&&
      element.type!=='bpmn:Process'&&element.type!=='bpmn:Collaboration'&&
      element.businessObject?.$type!=='bpmn:Process'&&element.businessObject?.$type!=='bpmn:Collaboration'&&
      Boolean(element.businessObject?.$instanceOf?.('bpmn:FlowNode')||element.businessObject?.$instanceOf?.('bpmn:SequenceFlow')),
    );
  };
  // Ids sent to the API: the BPMN XML id (businessObject.id), never label or root elements, without duplicates.
  const toSelectionIds=(elements:DiagramElement[]):SelectedDiagramElement[]=>{
    const byId=new Map<string,SelectedDiagramElement>();
    elements.forEach(element=>{
      if(element.type==='label'||element.id.endsWith('_label'))return;
      const id=element.id;
      if(!byId.has(id))byId.set(id,{
        id,
        type:element.type,
        name:element.businessObject?.name||'',
        ...(element.source?.id?{sourceId:element.source.id}:{}),
        ...(element.target?.id?{targetId:element.target.id}:{}),
      });
    });
    return [...byId.values()];
  };
  const toDiagramPoint=(clientX:number,clientY:number)=>{
    const instance=modeler.current,stage=host.current;
    if(!instance||!stage)return null;
    const rect=stage.getBoundingClientRect();
    const box=instance.get<CanvasApi>('canvas').viewbox();
    return {x:box.x+(clientX-rect.left)/box.scale,y:box.y+(clientY-rect.top)/box.scale,scale:box.scale};
  };
  const elementsInMarquee=(box:Marquee):SelectedDiagramElement[]=>{
    const a=toDiagramPoint(Math.min(box.startX,box.x),Math.min(box.startY,box.y));
    const b=toDiagramPoint(Math.max(box.startX,box.x),Math.max(box.startY,box.y));
    if(!a||!b)return [];
    const inside=(x:number,y:number)=>x>=a.x&&x<=b.x&&y>=a.y&&y<=b.y;
    return toSelectionIds(selectableElements().filter(element=>{
      if(element.waypoints)return element.waypoints.some(point=>inside(point.x,point.y));
      const {x=0,y=0,width=0,height=0}=element;
      return x<b.x&&x+width>a.x&&y<b.y&&y+height>a.y;
    }));
  };
  const elementAtPoint=(clientX:number,clientY:number):SelectedDiagramElement[]=>{
    const point=toDiagramPoint(clientX,clientY);
    if(!point)return [];
    const tolerance=6/point.scale;
    const segmentDistance=(p:{x:number;y:number},q:{x:number;y:number})=>{
      const dx=q.x-p.x,dy=q.y-p.y,length=dx*dx+dy*dy;
      const t=length?Math.max(0,Math.min(1,((point.x-p.x)*dx+(point.y-p.y)*dy)/length)):0;
      return Math.hypot(point.x-(p.x+t*dx),point.y-(p.y+t*dy));
    };
    const hits=selectableElements().filter(element=>{
      if(element.waypoints)return element.waypoints.slice(1).some((q,index)=>segmentDistance(element.waypoints![index],q)<=tolerance);
      const {x=0,y=0,width=0,height=0}=element;
      return point.x>=x-tolerance&&point.x<=x+width+tolerance&&point.y>=y-tolerance&&point.y<=y+height+tolerance;
    });
    // Prefer shapes over arrows and the smallest shape when several overlap.
    const shapes=hits.filter(element=>!element.waypoints).sort((l,r)=>(l.width??0)*(l.height??0)-(r.width??0)*(r.height??0));
    const pick=shapes[0]??hits[0];
    return pick?toSelectionIds([pick]):[];
  };
  const handleSelectionPointerDown=(event:ReactPointerEvent<HTMLDivElement>)=>{
    if(event.button!==0)return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setMarquee({startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY});
    setLiveSelection([]);
  };
  const handleSelectionPointerMove=(event:ReactPointerEvent<HTMLDivElement>)=>{
    const stage=host.current;
    if(stage) {
      const rect=stage.getBoundingClientRect();
      setHint({x:event.clientX-rect.left,y:event.clientY-rect.top});
    }
    if(!marquee)return;
    const next={...marquee,x:event.clientX,y:event.clientY};
    setMarquee(next);
    if(Math.abs(next.x-next.startX)>DRAG_THRESHOLD||Math.abs(next.y-next.startY)>DRAG_THRESHOLD)setLiveSelection(elementsInMarquee(next).map(element=>element.id));
  };
  const handleSelectionPointerUp=(event:ReactPointerEvent<HTMLDivElement>)=>{
    if(!marquee)return;
    const finished={...marquee,x:event.clientX,y:event.clientY};
    setMarquee(null);
    const dragged=Math.abs(finished.x-finished.startX)>DRAG_THRESHOLD||Math.abs(finished.y-finished.startY)>DRAG_THRESHOLD;
    const ids=dragged?elementsInMarquee(finished):elementAtPoint(event.clientX,event.clientY);
    if(!ids.length){setLiveSelection([]);return;}
    setHint(null);
    onSelectionComplete?.(ids,{clientX:Math.max(finished.x,finished.startX),clientY:Math.max(finished.y,finished.startY)});
  };
  const stageRect=host.current?.getBoundingClientRect();
  const createShape=(type:ShapeType,event:ReactMouseEvent<HTMLButtonElement>)=>{
    event.stopPropagation();
    const instance=modeler.current;
    if(!instance)return;
    const create=instance.get('create') as CreateApi;
    const elementFactory=instance.get('elementFactory') as ElementFactoryApi;
    create.start(event.nativeEvent,elementFactory.createShape({type}));
    setChooserKind(null);
  };
  const exportAs=async(kind:'xml'|'svg')=>{
    if(!modeler.current)return;setExportError(null);
    try{
      if(kind==='xml'){const result=await modeler.current.saveXML({format:true});if(!result.xml)throw new Error();downloadFile(result.xml,'application/bpmn20-xml;charset=UTF-8','diagram.bpmn');}
      else {
        const [svgResult,xmlResult]=await Promise.all([
          modeler.current.saveSVG(),
          modeler.current.saveXML({format:true}),
        ]);
        if(!svgResult.svg||!xmlResult.xml)throw new Error();
        const svgWithSource=embedBpmnXmlInSvg(svgResult.svg,xmlResult.xml);
        const exportSvg=prepareBpmnSvgForDownload(svgWithSource,xmlResult.xml);
        downloadFile(exportSvg,'image/svg+xml;charset=UTF-8','diagram.svg');
      }
    }catch{setExportError(kind);}
  };
  return <div className={`bpmn-stage${selectionMode?' is-selecting':''}`} data-testid="bpmn-stage">
    <div ref={host} className="bpmn-host" />
    {selectionMode&&<div
      className="selection-layer"
      data-testid="layer-diagram-selection"
      onPointerDown={handleSelectionPointerDown}
      onPointerMove={handleSelectionPointerMove}
      onPointerUp={handleSelectionPointerUp}
      onPointerLeave={()=>{ if(!marquee)setHint(null); }}
    >
      {marquee&&stageRect&&<div className="selection-marquee" style={{
        left:Math.min(marquee.startX,marquee.x)-stageRect.left,
        top:Math.min(marquee.startY,marquee.y)-stageRect.top,
        width:Math.abs(marquee.x-marquee.startX),
        height:Math.abs(marquee.y-marquee.startY),
      }}/>}
      {hint&&<div className="selection-hint" style={{left:hint.x+16,top:hint.y+20}} data-testid="status-selection-hint">{copy.selectionHint}</div>}
    </div>}
    {chooserKind&&<div
      ref={chooser}
      className="palette-chooser"
      role="dialog"
       aria-label={chooserKind==='task'?copy.tasks:copy.gateways}
      data-testid={`${chooserKind}-chooser`}
      style={{left:chooserPosition.left,top:chooserPosition.top}}
    >
      <div className="palette-chooser-head">
        <span>{chooserKind==='task'?'Tasks':'Gateways'}</span>
        <button
          type="button"
          className="palette-chooser-close"
          aria-label={chooserKind==='task'?copy.closeTaskChooser:copy.closeGatewayChooser}
          data-testid="button-close-chooser"
          onClick={()=>setChooserKind(null)}
        >×</button>
      </div>
      {chooserKind==='task'?<>
        <button
          type="button"
          className="palette-chooser-option"
          data-testid="button-create-task"
          onClick={event=>createShape('bpmn:Task',event)}
        >
          <span className="palette-chooser-icon bpmn-icon-task" aria-hidden="true" />
          <span className="palette-chooser-copy">
            <strong>{copy.task}</strong>
            <small>{copy.taskDescription}</small>
          </span>
        </button>
        <button
          type="button"
          className="palette-chooser-option"
          data-testid="button-create-user-task"
          onClick={event=>createShape('bpmn:UserTask',event)}
        >
          <span className="palette-chooser-icon bpmn-icon-user-task" aria-hidden="true" />
          <span className="palette-chooser-copy">
            <strong>{copy.userTask}</strong>
            <small>{copy.userTaskDescription}</small>
          </span>
        </button>
        <button
          type="button"
          className="palette-chooser-option"
          data-testid="button-create-service-task"
          onClick={event=>createShape('bpmn:ServiceTask',event)}
        >
          <span className="palette-chooser-icon bpmn-icon-service" aria-hidden="true" />
          <span className="palette-chooser-copy">
            <strong>{copy.serviceTask}</strong>
            <small>{copy.serviceTaskDescription}</small>
          </span>
        </button>
      </>:<>
        <button
          type="button"
          className="palette-chooser-option"
          data-testid="button-create-exclusive-gateway"
          onClick={event=>createShape('bpmn:ExclusiveGateway',event)}
        >
          <span className="palette-chooser-icon bpmn-icon-gateway-xor" aria-hidden="true" />
          <span className="palette-chooser-copy">
            <strong>{copy.exclusiveGateway}</strong>
            <small>{copy.exclusiveGatewayDescription}</small>
          </span>
        </button>
        <button
          type="button"
          className="palette-chooser-option"
          data-testid="button-create-parallel-gateway"
          onClick={event=>createShape('bpmn:ParallelGateway',event)}
        >
          <span className="palette-chooser-icon bpmn-icon-gateway-parallel" aria-hidden="true" />
          <span className="palette-chooser-copy">
            <strong>{copy.parallelGateway}</strong>
            <small>{copy.parallelGatewayDescription}</small>
          </span>
        </button>
        <button
          type="button"
          className="palette-chooser-option"
          data-testid="button-create-event-based-gateway"
          onClick={event=>createShape('bpmn:EventBasedGateway',event)}
        >
          <span className="palette-chooser-icon bpmn-icon-gateway-eventbased" aria-hidden="true" />
          <span className="palette-chooser-copy">
            <strong>{copy.eventBasedGateway}</strong>
            <small>{copy.eventBasedGatewayDescription}</small>
          </span>
        </button>
      </>}
    </div>}
    {renderError&&<div className="render-alert" role="status" data-testid="status-render-error">{copy.renderError}</div>}
    <div className="export-float">
      <button type="button" onClick={()=>void exportAs('xml')} data-testid="button-download-bpmn"><Download size={12}/> {copy.exportBpmn}</button>
      <button type="button" onClick={()=>void exportAs('svg')} data-testid="button-download-svg"><Download size={12}/> {copy.exportSvg}</button>
    </div>
    {exportError&&<div className="render-alert" style={{top:'auto',bottom:58}} role="status" data-testid="status-export-error">{exportError==='xml'?copy.exportXmlError:copy.exportSvgError}</div>}
  </div>;
}
