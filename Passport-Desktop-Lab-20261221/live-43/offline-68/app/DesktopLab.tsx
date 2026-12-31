import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Monitor, X, Maximize2, Minimize2, Copy, ClipboardPaste, Upload, FolderUp, Download, Keyboard } from "lucide-react";

type Reply={type:"actionReply",id:string,status:string,done:boolean,amount?:number,total?:number,
  issue?:"busy"|"changed"|"stopped"|"other"};
const panel:CSSProperties={
  ...{"--surface":"#25303b","--hover":"#344352","--line":"#414d5b","--text":"#edf1f5"},
  height:"100%",display:"flex",minHeight:0,flexDirection:"column",background:"#101316",color:"#edf1f5"
};
const tool:CSSProperties={color:"inherit",fontSize:12,padding:"6px 8px",minHeight:30};
const transferText:Record<string,string>={
  busy:"Mac mini와 통신 중…",copied:"Mac에서 복사했습니다. Windows에서 Ctrl+V로 붙여넣으세요.",
  inserted:"작성한 텍스트를 Mac에 보냈습니다.",
  pasted:"Mac에 붙여넣기 키를 보냈습니다.",local:"Mac 클립보드로 붙여넣기 키를 보냈습니다.",
  filesCopied:"파일을 저장하고 복사했습니다. 탐색기에서 Ctrl+V로 붙여넣으세요.",
  filesPasted:"Mac 홈의 ‘Passport Lab 받은 파일’에 저장했습니다. Finder에서 ‘Mac 내부 붙여넣기’를 쓸 수 있습니다.",
  macSaved:"Mac 홈의 ‘Passport Lab 받은 파일’에 저장했습니다. Finder에서 직접 복사해 주세요.",
  sent:"Mac 홈의 ‘Passport Lab 받은 파일’에 저장했습니다.",received:"선택한 Windows 폴더에 저장했습니다.",
  savedOnly:"파일은 저장했지만 Windows 클립보드에 복사하지 못했습니다.",
  checkingSaved:"저장한 파일을 확인하고 있습니다…",
  filesRecopied:"저장한 파일을 다시 복사했습니다. 탐색기에서 Ctrl+V를 누르세요.",
  savedChanged:"저장한 파일이 바뀌었거나 열 수 없습니다. 받은 폴더에서 직접 확인해 주세요.",
  clipboardChanged:"Windows 클립보드가 바뀌어 새 내용을 유지했습니다.",
  pasteChanged:"Windows 클립보드가 바뀌어 보내지 않았습니다. 내용을 확인하고 다시 붙여넣으세요.",
  clipboardBusy:"다른 앱이 Windows 클립보드를 사용 중입니다. 잠시 후 다시 시도해 주세요.",
  exists:"이름이 겹칩니다. 다른 폴더나 파일 이름을 사용하세요.",
  unsupported:"일반 텍스트나 로컬 파일을 선택해 주세요.",invalid:"전송 요청을 확인하지 못했습니다.",
  changed:"전송 중 원본이 바뀌었습니다. 다시 선택해 주세요.",limit:"한글 입력은 8,192자, 일반 텍스트는 1 MiB, 최상위 항목은 16개까지 가능합니다.",
  treeLimit:"최상위 16개, 하위 포함 1,024개, 16단계, 합계 4 GiB까지 가능합니다.",
  pathLimit:"경로가 너무 깁니다. 더 짧은 폴더나 이름을 선택해 주세요.",
  treeChanged:"폴더나 원본, 복사한 항목이 바뀌었습니다. 다시 선택해 주세요.",
  space:"저장 공간이 부족합니다. 여유 공간을 확인해 주세요.",
  uncertain:"Mac의 최종 저장 응답이 끊겼습니다. 다시 보내기 전에 ‘Passport Lab 받은 파일’을 확인하세요.",
  cleanup:"일부 파일을 안전하게 정리하지 못했습니다. 받은 폴더를 확인해 주세요.",
  hidden:"점으로 시작하는 항목이 있습니다. 숨김 항목이 없는 파일이나 폴더를 선택해 주세요.",
  empty:"복사한 항목을 찾지 못했습니다.",focus:"시험 창이나 Mac의 입력 위치가 바뀌었습니다. 다시 시도해 주세요.",
  cancelled:"전송을 취소했습니다.",unsafe:"파일 위치와 이름을 확인해 주세요. 링크와 특수 파일은 지원하지 않습니다.",
  integrity:"파일 내용이 달라 전송을 중단했습니다.",permission:"파일과 폴더의 접근 권한을 확인해 주세요.",
  clipboard:"클립보드에 접근할 수 없습니다. 잠시 후 다시 시도해 주세요.",
  unchanged:"선택한 내용이 복사되지 않았습니다. Mac에서 다시 선택해 주세요.",
  connection:"전송에 실패했습니다. SSH 연결과 대상 폴더를 확인해 주세요."
};
function transferLabel(v:Reply|undefined){
  if(!v)return "화면을 클릭해 입력 · F8로 놓기 · 왼쪽 Ctrl은 ⌘, 오른쪽 Ctrl은 Control";
  if(v.status==="resuming")return "파일 연결을 다시 시도합니다 ("+v.amount+"/4) · 받은 내용 확인 후 이어서 전송";
  if(v.status==="listing")return "파일과 폴더 확인 중 · "+v.amount+(v.total?" / "+v.total:"")+"개";
  if(v.status==="checkingFiles"||v.status==="publishing"){
    const part=v.amount?v.amount+" / "+v.total:(v.total??0);
    return (v.status==="checkingFiles"?"내용 확인 중":"받은 폴더에 저장 중")+" · "+part+"개";
  }
  if(v.status==="progress"){
    const size=(n:number)=>n>=1073741824?(n/1073741824).toFixed(2)+" GiB":
      n>=1048576?(n/1048576).toFixed(1)+" MiB":n>=1024?(n/1024).toFixed(1)+" KiB":n+" B";
    const n=v.amount??0,total=v.total??0;
    return (n===total?"내용 확인 중":Math.floor(n*100/total)+"%")+" · "+size(n)+" / "+size(total);
  }
  const label=v.status!=="savedOnly"?transferText[v.status]:
    v.issue==="busy"?"파일은 저장했습니다. 다른 앱이 Windows 클립보드를 사용 중입니다.":
    v.issue==="changed"?"파일은 저장했습니다. Windows 클립보드가 바뀌어 새 내용을 유지했습니다.":
    v.issue==="stopped"?"파일을 저장한 뒤 클립보드 복사가 중단됐습니다.":transferText.savedOnly;
  return (v.amount?v.amount+"개 · ":"")+(label??transferText.connection);
}

type Notice = { type:"ready"|"limit"|"disconnected"|"unavailable" } |
  { type:"manual",offer?:boolean } | Reply |
  { type:"link",id:string,state:keyof typeof recoveryText,blocked:boolean } |
  { type:"opened"|"closed"|"painted"|"connecting"|"released", id:string,control?:boolean } |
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
type Session = { id:string, label:string,control?:boolean };
const recoveryText={
  ready:"",
  offline:"네트워크 연결을 확인하고 있습니다. 기존 화면을 유지합니다.",
  settling:"연결 복구 후 새 화면을 기다리고 있습니다.",
  refreshing:"같은 연결에서 화면을 다시 요청했습니다.",
  stalled:"새 화면이 오지 않았습니다. 화면 갱신 또는 다시 연결을 시도하세요."
};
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
  const [offer,setOffer]=useState(false);
  const [paused,setPaused]=useState(false);
  const [link,setLink]=useState<keyof typeof recoveryText>("ready");
  const [blocked,setBlocked]=useState(false);
  const [job,setJob]=useState<Reply>();
  const [editor,setEditor]=useState(false);
  const [typing,setTyping]=useState(false);
  const sending=!!job&&!job.done;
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
        case "manual":isManual.current=true;setManual(true);setOffer(event.offer===true);break;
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
          setLink("ready");setBlocked(false);setPaused(false);setJob(undefined);setEditor(false);setTyping(false);
          owned.current.set(id,{id,label:isManual.current?"Mac mini":"원격 화면 "+(++serial.current),control:event.control});
          setSessions([...owned.current.values()]);
          select(key(id));
          break;
        }
        case "link":{
          if(owned.current.has(event.id)){
            setLink(event.state);setBlocked(event.blocked);
            // A fresh frame can arrive while the tab's idle timer is
            // suspended. Retire the previous request at the paint boundary.
            if(event.state==="ready"){setQuiet(0);setRefresh("idle");}
            if(event.blocked)setTyping(false);
          }
          break;
        }
        case "actionReply":{
          if(owned.current.get(event.id)?.control)setJob(event);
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
          title="보기 전용으로 Mac mini 화면을 엽니다."
          onClick={()=>{setError("");setBusy(true);setSent(true);window.desktopLab.open();}}>
        <Monitor size={15}/>{busy?(sessions.length?"Mac mini 연결됨":"연결 중…"):sent?"Mac mini 다시 연결":"Mac mini 연결"}
      </button>:<button className="app-tab fixed" disabled={!ready||sessions.length>=4}
          aria-label="시험 화면 열기" onClick={()=>window.desktopLab.open()}>
        <Monitor size={15}/>시험 화면 열기
      </button>}
      {offer&&!sessions.length&&!busy&&<button className="app-tab fixed" disabled={!ready} data-lab-control
          title="Mac mini에 키보드와 마우스 입력을 보낼 수 있습니다." onClick={()=>setSent(true)}>
        <Monitor size={15}/>Mac mini 제어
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
    views:sessions.map(({id,label,control})=><div key={id} className="view" hidden={active!==key(id)}>
      {manual?<section style={panel}>
        <header style={{display:"flex",alignItems:"center",gap:12,padding:"8px 14px",background:"#1e242c",flexWrap:"wrap"}}>
          <Monitor size={16} aria-hidden/><strong>Mac mini</strong>
          <span style={{fontSize:12,minWidth:60,color:control&&!paused?"#ffd18c":"#8de3cf"}}>
            {control?paused||blocked?"입력 정지":typing?"입력 중":"제어 대기":"보기 전용"}</span>
          {control&&<button className="app-tab fixed" style={{color:"inherit"}} aria-pressed={paused}
            data-lab-owner={id} data-lab-action="pause" onClick={e=>{
              if(e.nativeEvent.isTrusted){setPaused(v=>!v);setEditor(false);}
            }}>
            {paused?"입력 재개":"입력 정지"}</button>}
          <span style={{fontSize:12,color:"#ccd4de"}}>2560 × 1440</span>
          <span style={{fontSize:12,color:"#ccd4de",flex:"1 1 0%",minWidth:0,overflow:"hidden",
              whiteSpace:"nowrap",textOverflow:"ellipsis"}} data-lab-quiet={quiet}>
            {quiet<2?"":refresh==="skipped"?"다시 연결해 주세요":refresh==="sent"||refresh==="waiting"?
              link==="stalled"?"다시 연결해 주세요":"새 화면을 기다리고 있습니다":"마지막 갱신 "+quiet+"초 전"}
          </span>
          <button className="app-tab fixed" style={{marginLeft:"auto",color:"inherit"}}
            title="2초 이상 화면 변화가 없을 때 화면 공유를 다시 요청합니다."
            disabled={quiet<2||refresh!=="idle"||link==="offline"||link==="refreshing"} onClick={()=>{
              setRefresh(window.desktopLab.refresh?.(id)?"waiting":"skipped");
            }}>화면 갱신</button>
          <button className="app-tab fixed" style={{color:"inherit"}} aria-pressed={nativeSize}
            onClick={()=>setNativeSize(v=>!v)}>
            {nativeSize?<Minimize2 size={14}/>:<Maximize2 size={14}/>}{nativeSize?"창에 맞추기":"원본 크기"}
          </button>
          <button className="app-tab fixed" style={{color:"inherit"}} onClick={()=>window.desktopLab.stop(id)}>연결 끊기</button>
        </header>
        {link!=="ready"&&<div role="status" data-lab-link={link}
          style={{fontSize:12,lineHeight:1.5,padding:"5px 14px",background:"#382f21",color:"#ffdc99"}}>
          {link==="stalled"&&refresh!=="idle"?"새 화면을 받지 못했습니다. 다시 연결해 주세요.":recoveryText[link]}
          {control&&blocked?" 새 화면이 오기 전까지 키보드와 마우스 입력을 보내지 않습니다.":""}
        </div>}
        {control&&<div style={{display:"flex",alignItems:"center",gap:6,padding:"5px 12px",background:"#171d23",
            flexWrap:"wrap",borderTop:"1px solid #333c45"}}>
          {([["copy","Mac에서 복사","Mac 선택 항목 → Windows 클립보드 · 왼쪽 Ctrl+C",Copy],
             ["paste","Mac에 붙여넣기","Windows 클립보드 → Mac · 왼쪽 Ctrl+V",ClipboardPaste],
             ["local","Mac 내부 붙여넣기","Mac 클립보드의 항목을 Mac의 현재 위치에 붙여넣습니다.",ClipboardPaste],
             ["send","파일 보내기","Windows에서 파일을 골라 Mac 홈의 ‘Passport Lab 받은 파일’에 저장합니다.",Upload],
             ["sendFolder","폴더 보내기","빈 폴더를 포함한 하위 항목도 Mac 홈의 ‘Passport Lab 받은 파일’에 저장합니다.",FolderUp],
             ["receive","파일 받기","Mac 클립보드의 파일과 폴더를 선택한 Windows 폴더에 저장합니다.",Download]] as const)
            .map(([action,label,title,Icon])=><button key={action} className="app-tab fixed" disabled={paused||blocked||sending}
                style={tool} data-lab-owner={id} data-lab-action={action} title={title}>
              <Icon size={14}/>{label}</button>)}
          {sending?<button className="app-tab fixed" style={{...tool,color:"#ffc998",minWidth:104}} data-lab-owner={id}
            data-lab-action="cancel">전송 취소</button>:
            <button className="app-tab fixed" style={{...tool,minWidth:104}} disabled={paused||blocked}
              aria-expanded={editor} onClick={()=>setEditor(v=>!v)}><Keyboard size={14}/>{editor?"입력창 닫기":"한글 입력"}</button>}
          <div style={{display:"flex",alignItems:"center",gap:8,flex:"1 1 100%",minWidth:0,flexWrap:"wrap"}}>
            <span aria-live="polite" data-lab-result={job?.status??"idle"} title={paused?undefined:transferLabel(job)}
              style={{fontSize:12,lineHeight:1.5,flex:"1 1 300px",padding:"1px 4px",
                color:paused||job?.status==="savedOnly"?"#ffcb91":"#c4d9e8",minWidth:0}}>
              {paused?"입력과 복사 기능이 일시 정지됐습니다.":transferLabel(job)}
            </span>
            {job?.id===id&&job.status==="savedOnly"&&job.done&&!paused&&!blocked&&
              <button className="app-tab fixed" style={{...tool,color:"#8de3cf"}} data-lab-owner={id}
                data-lab-action="retryCopy" title="저장한 파일로 Windows 클립보드를 교체합니다. Mac에서 다시 받지 않습니다.">
                <Copy size={14}/>저장한 파일 다시 복사</button>}
          </div>
        </div>}
        {control&&editor&&!paused&&active===key(id)&&<div style={{padding:"6px 12px 10px",
          display:"flex",alignItems:"center",gap:10,background:"#171d23"}}>
          <textarea rows={2} data-lab-editor={id} aria-label="Mac으로 보낼 텍스트" maxLength={8192}
            autoFocus autoComplete="off" autoCorrect="off" spellCheck={false} disabled={sending||blocked}
            style={{flex:1,minWidth:100,padding:"6px 10px",resize:"vertical",borderRadius:6,background:"#0e1319",
              color:"inherit",font:"inherit",border:"1px solid #566673"}}
            placeholder="여기서 한글을 완성한 뒤 Ctrl+Enter로 보냅니다. Mac 클립보드가 바뀝니다. 암호는 입력하지 마세요."/>
          <button className="app-tab fixed" style={{color:"inherit"}} disabled={sending||blocked}
            data-lab-owner={id} data-lab-action="insert">텍스트 보내기</button>
        </div>}
        <div data-lab-viewport style={{flex:"1 1 0%",minHeight:0,overflow:"auto"}}>
          <canvas aria-label="Mac mini 화면" data-lab-canvas={id} width={16} height={9} tabIndex={control&&!paused&&!blocked?0:undefined}
            onFocus={()=>setTyping(true)} onBlur={()=>setTyping(false)}
            title={control&&!paused&&!blocked?"화면을 클릭해 입력합니다. F8로 키보드와 마우스를 놓습니다.":undefined}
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
      sessions.length?sessions[0].control?paused||blocked?"Mac mini · 입력 정지":typing?"Mac mini · 입력 중 · F8로 놓기":"Mac mini · 화면 클릭 후 입력":"Mac mini · 보기 전용":
      busy?"Mac mini에 연결하고 있습니다":error?"연결 종료":"Mac mini · 접속 대기":
      "원격 화면 "+sessions.length+" "+error}</span>
  };
}
