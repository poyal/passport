import { useEffect, useRef, useState } from "react";
import { Monitor, X } from "lucide-react";

type Notice = { type:"ready"|"limit"|"disconnected" } |
  { type:"opened"|"closed"|"failed"|"painted", id:string } |
  { type:"pixels", id:string, sequence:number, rgba:Uint8Array };
declare global {
  interface Window {
    desktopLab:{
      listen(fn:(message:Notice)=>void):()=>void;
      open():void;
      next(id:string):void;
      stop(id:string):void;
    }
  }
}
type Session = { id:string, label:string };
const key=(id:string)=>"desktop-lab-"+id;

export function useDesktopLab(active:string, select:(id:string)=>void) {
  const [sessions,setSessions]=useState<Session[]>([]);
  const [ready,setReady]=useState(false);
  const [error,setError]=useState("");
  const serial=useRef(0);
  const current=useRef(active);
  current.current=active;
  const owned=useRef(new Map<string,Session>());
  const canvases=useRef(new Map<string,HTMLCanvasElement>());
  const pending=useRef(new Set<string>());
  const schedule=useRef<(id:string,legacy?:boolean)=>void>(()=>{});
  const last=useRef(new Map<string,number>());
  useEffect(()=>{
    const api=window.desktopLab;
    const remove=(id:string)=>{
      owned.current.delete(id);
      pending.current.delete(id);
      last.current.delete(id);
      const open=[...owned.current.values()];
      setSessions(open);
      if(current.current===key(id))select(open.length?key(open.at(-1)!.id):"home");
    };
    const unsubscribe=api.listen(event=>{
      switch(event.type){
        case "ready":setReady(true);break;
        case "limit":setError("시험 연결 한도에 도달했습니다.");break;
        case "opened":{
          const id=event.id;
          if(owned.current.has(id))return;
          setError("");
          owned.current.set(id,{id,label:"원격 화면 "+(++serial.current)});
          setSessions([...owned.current.values()]);
          select(key(id));
          break;
        }
        case "painted":{
          if(owned.current.has(event.id)&&pending.current.delete(event.id))
            schedule.current(event.id);
          break;
        }
        case "pixels":{
          // Legacy 16x8 fixture only. Native streaming pixels never leave preload.
          const {id,sequence,rgba}=event;
          if(!owned.current.has(id)||!pending.current.delete(id))return;
          const prev=last.current.get(id)??0;
          const canvas=canvases.current.get(id);
          if(!canvas||sequence!==prev+1||rgba.byteLength!==512){
            api.stop(id);
            setError("화면 순서가 어긋나 연결을 닫았습니다.");
            return;
          }
          last.current.set(id,sequence);
          canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba),16,8),0,0);
          canvas.dataset.frame=String(sequence);
          schedule.current(id,true);
          break;
        }
        case "closed":remove(event.id);break;
        case "failed":remove(event.id);setError("시험 화면 연결이 종료되었습니다.");break;
        case "disconnected":
          setReady(false);
          for(const id of owned.current.keys())remove(id);
          break;
      }
    });
    return ()=>{
      unsubscribe();
      for(const id of owned.current.keys())api.stop(id);
      owned.current.clear();
      pending.current.clear();
      last.current.clear();
    };
  },[select]);
  useEffect(()=>{
    const session=sessions.find(s=>key(s.id)===active);
    if(!session)return;
    const request=()=>{
      const {id}=session;
      if(!pending.current.has(id)&&owned.current.has(id)&&current.current===key(id)){
        pending.current.add(id);
        window.desktopLab.next(id);
      }
    };
    // No polling while the remote desktop is idle. The worker holds exactly
    // one credit until an update arrives, including over a tab change.
    let timer=0;
    schedule.current=(id,legacy=false)=>{
      if(id!==session.id||current.current!==key(id)||pending.current.has(id))return;
      if(legacy)timer=window.setTimeout(request,100);
      else queueMicrotask(request);
    };
    request();
    return ()=>{
      schedule.current=()=>{};
      clearTimeout(timer);
    };
  },[active,sessions]);
  return {
    owns:(id:string)=>sessions.some(s=>key(s.id)===id),
    tabs:<>
      <button className="app-tab fixed" disabled={!ready||sessions.length>=4}
          aria-label="시험 화면 열기" onClick={()=>window.desktopLab.open()}>
        <Monitor size={15}/>시험 화면 열기
      </button>
      {sessions.map(({id,label})=><div key={id} data-lab-id={id}
        className={"app-tab workspace-tab"+(active===key(id)?" active":"")}>
        <button className="workspace-select" onClick={()=>select(key(id))}>{label}</button>
        <button aria-label={label+" 닫기"} className="icon-button" onClick={()=>window.desktopLab.stop(id)}>
          <X size={14}/>
        </button>
      </div>)}
    </>,
    views:sessions.map(({id,label})=><div key={id} className="view" hidden={active!==key(id)}>
      <section style={{padding:24}}>
        <h2>{label}</h2><p>네이티브 디코더 · 보기 전용</p>
        <canvas width={16} height={8} aria-label={label} data-lab-canvas={id}
          ref={node=>{if(node)canvases.current.set(id,node);else canvases.current.delete(id);}}
          style={{maxWidth:"100%",maxHeight:"calc(100vh - 220px)",objectFit:"contain"}}/>
      </section>
    </div>),
    status:<span data-lab-count={sessions.length}>원격 화면 {sessions.length} {error}</span>
  };
}
