import { useEffect, useRef, useState } from "react";
import { Monitor, X, Maximize2, Minimize2 } from "lucide-react";

type Notice = { type:"ready"|"limit"|"disconnected"|"manual"|"unavailable" } |
  { type:"opened"|"closed"|"painted"|"connecting"|"released", id:string } |
  { type:"failed",id:string,reason?:"cancelled"|"rejected"|"interrupted"|"unavailable" } |
  { type:"refreshReply",id:string,serial:number,ok:boolean } |
  { type:"pixels", id:string, sequence:number, rgba:Uint8Array };
declare global {
  interface Window {
    desktopLab:{
      listen(fn:(message:Notice)=>void):()=>void;
      open():void;
      refresh?(id:string):boolean;
      next(id:string):void;
      stop(id:string):void;
    }
  }
}
type Session = { id:string, label:string };
const key=(id:string)=>"desktop-lab-"+id;
const failure={
  cancelled:"로그인을 취소했습니다.",
  rejected:"Mac 로그인 또는 화면 공유 권한이 거절됐습니다.",
  interrupted:"화면 공유가 끊겼습니다. Mac mini에 다시 연결해 주세요.",
  unavailable:"Mac mini에 접속하지 못했습니다. 화면 공유 상태를 확인해 주세요."
};

export function useDesktopLab(active:string, select:(id:string)=>void) {
  const [sessions,setSessions]=useState<Session[]>([]);
  const [ready,setReady]=useState(false);
  const [manual,setManual]=useState(false);
  const [opening,setOpening]=useState("");
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  const [nativeSize,setNativeSize]=useState(false);
  const [quiet,setQuiet]=useState(0);
  const [refresh,setRefresh]=useState<"idle"|"waiting"|"sent"|"skipped">("idle");
  const lastPaint=useRef(0);
  const isManual=useRef(false);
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
        case "manual":isManual.current=true;setManual(true);break;
        case "connecting":setOpening(event.id);setBusy(true);setError("");break;
        case "released":setOpening("");setBusy(false);break;
        case "ready":setReady(true);break;
        case "unavailable":
          setBusy(false);setError("시험 창을 화면에 띄운 뒤 다시 연결해 주세요.");break;
        case "limit":
          if(isManual.current&&!owned.current.size){
            setBusy(false);setError("다른 창의 Mac mini 연결을 닫은 뒤 다시 시도해 주세요.");
          }else setError("시험 연결 한도에 도달했습니다.");
          break;
        case "opened":{
          const id=event.id;
          if(owned.current.has(id))return;
          setError("");
          setOpening("");setNativeSize(false);
          lastPaint.current=0;setQuiet(0);setRefresh("idle");
          owned.current.set(id,{id,label:isManual.current?"Mac mini":"원격 화면 "+(++serial.current)});
          setSessions([...owned.current.values()]);
          select(key(id));
          break;
        }
        case "refreshReply":{
          const canvas=canvases.current.get(event.id);
          if(canvas?.dataset.frame===String(event.serial))setRefresh(event.ok?"sent":"skipped");
          break;
        }
        case "painted":{
          if(isManual.current)lastPaint.current=performance.now();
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
        case "failed":
          remove(event.id);
          setError(event.reason?failure[event.reason]:"시험 화면 연결이 종료되었습니다.");
          break;
        case "disconnected":
          setReady(false);setBusy(false);setOpening("");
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
  useEffect(()=>{
    if(!manual||!sessions.some(s=>key(s.id)===active))return;
    const check=()=>{
      const age=lastPaint.current?Math.floor((performance.now()-lastPaint.current)/1000):0;
      setQuiet(age);
      if(!age)setRefresh("idle");
    };
    check();
    const timer=window.setInterval(check,250);
    return ()=>window.clearInterval(timer);
  },[active,manual,sessions]);
  return {
    owns:(id:string)=>sessions.some(s=>key(s.id)===id),
    tabs:<>
      {manual?<button className="app-tab fixed" disabled={!ready||busy||sessions.length>0}
          onClick={()=>{setError("");setBusy(true);setSent(true);window.desktopLab.open();}}>
        <Monitor size={15}/>{busy?(sessions.length?"Mac mini 연결됨":"연결 중…"):sent?"Mac mini 다시 연결":"Mac mini 연결"}
      </button>:<button className="app-tab fixed" disabled={!ready||sessions.length>=4}
          aria-label="시험 화면 열기" onClick={()=>window.desktopLab.open()}>
        <Monitor size={15}/>시험 화면 열기
      </button>}
      {manual&&opening&&<button className="app-tab fixed" onClick={()=>window.desktopLab.stop(opening)}>연결 취소</button>}
      {manual&&error&&<p role="alert" style={{margin:"4px 12px",fontSize:12,lineHeight:1.55}}>{error}</p>}
      {sessions.map(({id,label})=><div key={id} data-lab-id={id}
        className={"app-tab workspace-tab"+(active===key(id)?" active":"")}>
        <button className="workspace-select" onClick={()=>select(key(id))}>{label}</button>
        <button aria-label={label+" 닫기"} className="icon-button" onClick={()=>window.desktopLab.stop(id)}>
          <X size={14}/>
        </button>
      </div>)}
    </>,
    views:sessions.map(({id,label})=><div key={id} className="view" hidden={active!==key(id)}>
      {manual?<section style={{height:"100%",display:"flex",minHeight:0,flexDirection:"column",background:"#101316",color:"#edf1f5"}}>
        <header style={{display:"flex",alignItems:"center",gap:12,padding:"8px 14px",background:"#1e242c",flexWrap:"wrap"}}>
          <Monitor size={16} aria-hidden/><strong>Mac mini</strong>
          <span style={{fontSize:12,color:"#8de3cf"}}>보기 전용</span>
          <span style={{fontSize:12,color:"#ccd4de"}}>2560 × 1440</span>
          <span style={{fontSize:12,color:"#ccd4de"}} data-lab-quiet={quiet}>
            {quiet<2?"":refresh==="skipped"?"다시 연결해 주세요":refresh==="sent"||refresh==="waiting"?
              quiet>=8?"새 화면이 없으면 다시 연결해 주세요":"새 화면을 기다리고 있습니다":"마지막 갱신 "+quiet+"초 전"}
          </span>
          <button className="app-tab fixed" style={{marginLeft:"auto",color:"inherit"}}
            title="2초 이상 화면 변화가 없을 때 화면 공유를 다시 요청합니다."
            disabled={quiet<2||refresh!=="idle"} onClick={()=>{
              setRefresh(window.desktopLab.refresh?.(id)?"waiting":"skipped");
            }}>화면 갱신</button>
          <button className="app-tab fixed" style={{color:"inherit"}} aria-pressed={nativeSize}
            onClick={()=>setNativeSize(v=>!v)}>
            {nativeSize?<Minimize2 size={14}/>:<Maximize2 size={14}/>}{nativeSize?"창에 맞추기":"원본 크기"}
          </button>
          <button className="app-tab fixed" style={{color:"inherit"}} onClick={()=>window.desktopLab.stop(id)}>연결 끊기</button>
        </header>
        <div data-lab-viewport style={{flex:"1 1 0%",minHeight:0,overflow:"auto"}}>
          <canvas aria-label="Mac mini 화면" data-lab-canvas={id} width={16} height={9}
            ref={node=>{if(node)canvases.current.set(id,node);else canvases.current.delete(id);}}
            style={{display:"block",margin:"auto",width:nativeSize?"auto":"100%",height:nativeSize?"auto":"100%",objectFit:"contain"}}/>
        </div>
      </section>:<section style={{padding:24}}>
        <h2>{label}</h2><p>네이티브 디코더 · 보기 전용</p>
        <canvas width={16} height={8} aria-label={label} data-lab-canvas={id}
          ref={node=>{if(node)canvases.current.set(id,node);else canvases.current.delete(id);}}
          style={{maxWidth:"100%",maxHeight:"calc(100vh - 220px)",objectFit:"contain"}}/>
      </section>}
    </div>),
    status:<span data-lab-count={sessions.length} role="status">{manual?
      sessions.length?"Mac mini · 보기 전용":busy?"Mac mini에 연결하고 있습니다":error?"연결 종료":"Mac mini · 접속 대기":
      "원격 화면 "+sessions.length+" "+error}</span>
  };
}
