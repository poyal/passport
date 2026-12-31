import {contextBridge,ipcRenderer} from "electron";
import {capture} from "./capture-90";
import {ScreenRecovery} from "./recovery-94";
import {Baselines,Assemblies,unpackRgb,expandBlocks} from "./desktop-compact";
const frames=new Baselines();
const assemblies=new Assemblies();
if(!process.sandboxed||!process.contextIsolated)throw Error("Isolated renderer required");
let port:MessagePort|undefined;
let manual=false;
let offered=false;
let control:ReturnType<typeof capture>|undefined;
let health:ReturnType<typeof watch>|undefined;
function revoke(id?:string){
  if(health&&(!id||health.id===id)){health.dispose();health=undefined;}
  if(control&&(!id||control.id===id)){control.dispose();control=undefined;}
}
let visibility:MutationObserver|undefined;
let receive:((value:unknown)=>void)|undefined;
const waiting=new Set<string>();
// A queued paint callback can run between the local stop and the
// main-process close notification. Revoke requests at stop time.
const requestable=new Set<string>();
const latest=new Map<string,number>();
type Box={x:number,y:number,w:number,h:number};
type Patch={id:string,sequence:number,width:number,height:number,rgba:Uint8Array,boxes:Box[],posted:number,extra:boolean,kind:number,
  probe?:boolean,total?:number,opaque?:boolean,reuse?:boolean,indexed?:boolean,receipt?:boolean};
const valid=(id:string)=>typeof id==="string"&&/^[a-f0-9-]{36}$/.test(id);

// Bound to the one manual session. The page cannot declare an interruption
// or pick the serial to refresh. Never inspect passwords or screen data.
function watch(id:string){
  const abort=new AbortController();
  const scene=()=>{
    const canvas=document.querySelector<HTMLCanvasElement>('canvas[data-lab-canvas="'+id+'"]');
    const serial=latest.get(id)??0;
    return {serial,visible:!!canvas&&canvas.isConnected&&!canvas.closest("[hidden]")&&
      canvas.dataset.frame===String(serial)&&requestable.has(id)};
  };
  let timer=0;
  const view:ScreenRecovery=new ScreenRecovery(state=>{
    if(control?.id===id)control.suspend(view.blocked);
    receive?.({type:"link",id,state,blocked:view.blocked});
  },serial=>{
    const current=scene();
    if(!manual||!port||!current.visible||current.serial!==serial)return false;
    port.postMessage({type:"refresh",id,serial});
    return true;
  });
  function schedule(){
    if(!view.timed&&timer){clearInterval(timer);timer=0;}
    if(view.timed&&!timer)timer=window.setInterval(()=>{
      view.tick(performance.now(),scene());schedule();
    },125);
  }
  window.addEventListener("offline",e=>{
    if(e.isTrusted){view.offline();schedule();}
  },{signal:abort.signal});
  window.addEventListener("online",e=>{
    if(e.isTrusted){view.online(performance.now());schedule();}
  },{signal:abort.signal});
  return {id,view,schedule,dispose(){abort.abort();view.dispose();clearInterval(timer);}};
}

// Keep the pixel payload inside this isolated world. Only a small completion
// notice crosses the context bridge. The page cannot obtain the IPC port.
window.addEventListener("click",e=>{
  if(e.isTrusted&&offered&&document.hasFocus()&&e.target instanceof Element&&
      e.target.closest("button[data-lab-control]:enabled"))port?.postMessage("openControl");
},true);
function draw(patch:Patch){
  const received=patch.posted?Date.now():0;
  const {id,sequence,width,height,boxes,kind}=patch;
  if(!valid(id))return;
  if(!waiting.delete(id)&&!patch.extra)throw Error("Unrequested patch");
  const {data:payload,joinUs}=assemblies.finish(id,sequence,patch.total??patch.rgba.byteLength,patch.rgba);
  const canvas=document.querySelector<HTMLCanvasElement>('canvas[data-lab-canvas="'+id+'"]');
  const prev=latest.get(id)??0;
  if(!canvas||!Number.isSafeInteger(sequence)||sequence<=prev||
     !Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>5120||height>2880||
     (prev&&(canvas.width!==width||canvas.height!==height))||
     !ArrayBuffer.isView(payload)||!Array.isArray(boxes)||boxes.length>512||
     !Number.isInteger(kind)||kind<0||kind>4||(!prev&&kind>1)||
     (!prev||kind===1||kind===2)&&(boxes.length!==1||boxes[0].w!==width||boxes[0].h!==height)||
     boxes.some(({x,y,w,h})=>![x,y,w,h].every(Number.isInteger)||x<0||y<0||w<=0||h<=0||x+w>width||y+h>height)||
     (!kind&&!patch.opaque&&!patch.indexed&&boxes.reduce((total,b)=>total+4*b.w*b.h,0)!==payload.byteLength))throw Error("Invalid patch");
  if(patch.receipt&&!canvas.closest("[hidden]"))
    port?.postMessage({type:"received",id,sequence});
  const before=patch.probe?performance.now():0;
  const bytes=patch.opaque?boxes.reduce((sum,r)=>sum+r.w*r.h*4,0):0;
  if(patch.opaque&&(!patch.probe||bytes>width*height*4))throw Error("Invalid RGB area");
  const target=patch.opaque&&patch.reuse?frames.destination(id,kind,bytes):undefined;
  if(patch.indexed&&patch.opaque)throw Error("Invalid block mode");
  const original=patch.indexed?expandBlocks(payload,width*height*4):
    patch.opaque?unpackRgb(payload,bytes,kind===2||kind===4,target):payload;
  if(patch.indexed&&!kind&&boxes.reduce((n,r)=>n+4*r.w*r.h,0)!==original.byteLength)
    throw Error("Invalid decoded length");
  const rgba=frames.expand(id,kind,original,width*height*4,boxes,width);
  const expanded=patch.probe?performance.now():0;
  if(!prev){canvas.width=width;canvas.height=height;}
  const ctx=canvas.getContext("2d",{alpha:false})!;
  let off=rgba.byteOffset;
  for(const {x,y,w,h} of boxes){
    const block=new Uint8ClampedArray(rgba.buffer as ArrayBuffer,off,4*w*h);
    ctx.putImageData(new ImageData(block,w,h),x,y);
    off+=block.byteLength;
  }
  latest.set(id,sequence);
  if(received){
    canvas.dataset.posted=String(patch.posted);
    canvas.dataset.received=String(received);
  }
  canvas.dataset.frame=String(sequence);
  if(health?.id===id){health.view.paint(sequence,performance.now());health.schedule();}
  if(patch.probe)port?.postMessage({type:"drawn",id,sequence,joinUs,reused:Number(!!target),
    expandUs:Math.round((expanded-before)*1000),drawUs:Math.round((performance.now()-expanded)*1000)});
  receive?.({type:"painted",id});
}
ipcRenderer.once("desktop-lab:port",event=>{
  port=event.ports[0];
  port.onmessage=event=>{
    const data=event.data;
    if(data.type==="manual"){manual=true;offered=data.offer===true;}
    if(data.type==="opened"&&valid(data.id)){
      requestable.add(data.id);
      if(data.control===true&&offered&&!control&&port)
        control=capture(data.id,port,()=>requestable.has(data.id)&&latest.has(data.id));
      if(manual&&!health)health=watch(data.id);
    }
    if(health&&data.id===health.id&&data.type==="refreshReply"){
      health.view.reply(data.serial,data.ok===true);health.schedule();
    }
    if(health&&data.id===health.id&&data.type==="actionReply"&&data.status==="resuming"){
      health.view.transport(performance.now());health.schedule();
    }
    if(data.type==="actionReply"&&control?.id===data.id&&data.done)control?.finish(data.status);
    if(data.type==="watchVisibility"){
      if(visibility)return;
      visibility=new MutationObserver(records=>{
        for(const {target} of records){
          if(!(target instanceof HTMLElement)||!target.classList.contains("view"))continue;
          const canvas=target.querySelector<HTMLCanvasElement>("canvas[data-lab-canvas]");
          const id=canvas?.dataset.labCanvas;
          if(canvas&&canvas.isConnected&&id&&valid(id))
            port?.postMessage((canvas.closest("[hidden]")?"hide:":"show:")+id);
        }
      });
      visibility.observe(document,{subtree:true,attributes:true,attributeFilter:["hidden"]});
      return;
    }
    if(data.type==="pixels"||data.type==="piece"){
      try{
        if(data.type==="piece"){
          if(!valid(data.id)||!waiting.has(data.id)||data.sequence<=(latest.get(data.id)??0))
            throw Error("Unrequested fragment");
          assemblies.push(data.id,data);
        }else draw(data);
      }
      catch{
        if(!valid(data.id))return;
        revoke(data.id);
        requestable.delete(data.id);
        waiting.delete(data.id);
        assemblies.forget(data.id);
        latest.delete(data.id);
        frames.forget(data.id);
        port?.postMessage("stop:"+data.id);
        receive?.({type:"failed",id:data.id});
      }
      return;
    }
    if(data.type==="closed"||data.type==="failed"){
      revoke(data.id);
      requestable.delete(data.id);
      assemblies.forget(data.id);
      latest.delete(data.id);
      frames.forget(data.id);
      waiting.delete(data.id);
    }
    receive?.(data);
  };
  port.onmessageerror=()=>{
    revoke();
    visibility?.disconnect();visibility=undefined;
    port?.close();port=undefined;
    requestable.clear();waiting.clear();latest.clear();frames.clear();assemblies.clear();
    receive?.({type:"disconnected"});
  };
  receive?.({type:"ready"});
});
contextBridge.exposeInMainWorld("desktopLab",{
  listen(fn:(value:unknown)=>void){
    receive=fn;
    if(port)fn({type:"ready"});
    if(manual)fn({type:"manual",offer:offered});
    return ()=>{if(receive===fn)receive=undefined;};
  },
  open(){port?.postMessage("open");},
  refresh(id:string){
    if(!manual||!port||!valid(id)||!requestable.has(id)||health?.id!==id)return false;
    const ok=health.view.manual(latest.get(id)??0);health.schedule();
    return ok;
  },
  next(id:string){
    if(!valid(id)||!requestable.has(id)||waiting.has(id)||!port)return;
    waiting.add(id);
    port.postMessage("next:"+id);
  },
  stop(id:string){
    if(!valid(id))return;
    revoke(id);
    requestable.delete(id);
    port?.postMessage("stop:"+id);
  }
});
