import {buttonMask,command,keysym,point,release,type Input} from "./control-90";

// Lives in the isolated preload. The React world never receives a raw input
// API. Only the owning, painted canvas can capture trusted browser events.
export function capture(id:string,port:MessagePort,painted:()=>boolean){
  const abort=new AbortController();
  const listen={signal:abort.signal,capture:true};
  const keys=new Map<string,number>();
  const canvas=()=>document.querySelector<HTMLCanvasElement>('canvas[data-lab-canvas="'+id+'"]');
  const editor=()=>document.querySelector<HTMLTextAreaElement>('textarea[data-lab-editor="'+id+'"]');
  const visible=(c:HTMLCanvasElement|null):c is HTMLCanvasElement=>!!c&&painted()&&
    c.width===2560&&c.height===1440&&!c.closest("[hidden]")&&c.isConnected&&
    document.visibilityState==="visible"&&document.hasFocus();
  let request=0,drag=-1,buttons=0,move:Input|undefined,busy=false,paused=false,blocked=false;
  function send(event:Input){port.postMessage({type:"input",id,event});}
  function reset(){
    cancelAnimationFrame(request);request=0;move=undefined;
    const c=canvas(),pointer=drag;
    drag=-1;buttons=0;keys.clear();
    if(pointer>=0&&c?.hasPointerCapture(pointer))c.releasePointerCapture(pointer);
    send(release());
  }
  function action(name:string){
    if(paused||(blocked||busy)&&name!=="cancel"||!visible(canvas()))return;
    reset();
    busy=true;
    port.postMessage({type:"action",id,name,...(name==="insert"?{text:editor()?.value??""}:{})});
  }
  function flush(){
    request=0;
    const c=canvas();
    if(move&&visible(c)&&c===document.activeElement&&!busy&&!paused&&!blocked)send(move);
    move=undefined;
  }
  function pointer(e:PointerEvent){
    const c=canvas();
    if(!e.isTrusted||busy||paused||blocked||!visible(c)||e.target!==c||!e.isPrimary||e.pointerType!=="mouse")return;
    if(e.type!=="pointerdown"&&c!==document.activeElement)return;
    const xy=point(c.getBoundingClientRect(),e.clientX,e.clientY,drag===e.pointerId);
    if(xy===undefined){
      if(e.type==="pointerdown"){e.preventDefault();e.stopImmediatePropagation();c.blur();}
      return;
    }
    e.preventDefault();e.stopImmediatePropagation();
    if(e.type==="pointerdown"){
      if(e.button>2)return;
      c.focus({preventScroll:true});
      if(document.activeElement!==c)return;
      c.setPointerCapture(e.pointerId);
      drag=e.pointerId;
    }
    if(e.buttons&&drag!==e.pointerId)return;
    const mask=buttonMask(e.buttons);
    const v:Input=[-1,xy,mask];
    if(e.type==="pointermove"&&buttons===mask){
      move=v;
      if(!request)request=requestAnimationFrame(flush);
      return;
    }
    cancelAnimationFrame(request);request=0;move=undefined;
    send(v);buttons=mask;
    if(!buttons)drag=-1;
  }
  for(const t of ["pointerdown","pointermove","pointerup"] as const)window.addEventListener(t,pointer,listen);
  for(const t of ["pointercancel","lostpointercapture"] as const)
    window.addEventListener(t,e=>{if(e.isTrusted&&e.pointerId===drag)reset();},listen);
  window.addEventListener("contextmenu",e=>{
    if(e.target===canvas()){e.preventDefault();e.stopImmediatePropagation();}
  },listen);
  window.addEventListener("wheel",e=>{
    const c=canvas();
    if(!e.isTrusted||busy||paused||blocked||!visible(c)||e.target!==c||c!==document.activeElement||!e.deltaY)return;
    const xy=point(c.getBoundingClientRect(),e.clientX,e.clientY);
    if(xy===undefined)return;
    e.preventDefault();e.stopImmediatePropagation();
    cancelAnimationFrame(request);request=0;move=undefined;
    send([-1,xy,buttons|(e.deltaY>0?16:8)]);
  },{...listen,passive:false});
  function key(e:KeyboardEvent){
    const c=canvas();
    if(e.isTrusted&&e.target===editor()&&e.type==="keydown"&&e.ctrlKey&&e.code==="Enter"){
      e.preventDefault();e.stopImmediatePropagation();
      if(!e.isComposing&&!e.repeat&&!busy)action("insert");
      return;
    }
    if(!e.isTrusted||!visible(c)||e.target!==c||document.activeElement!==c||paused)return;
    e.preventDefault();e.stopImmediatePropagation();
    if(busy||blocked)return;
    if(e.code==="F8"){reset();c.blur();return;}
    if(e.type==="keyup"){
      // An IME can start after an ordinary key went down. Always
      // release the mapped key even if this keyup is composing.
      const sym=keys.get(e.code);
      if(sym){
        keys.delete(e.code);
        if(![...keys.values()].includes(sym))send([-2,sym,0]);
      }
      return;
    }
    // A key held across F8, a tab switch or an interruption has no
    // corresponding down event in this capture. Never restart it.
    if(e.isComposing||e.repeat&&!keys.has(e.code))return;
    if(e.ctrlKey&&!keys.has("ControlRight")&&!e.altKey&&!e.metaKey&&!e.shiftKey&&(e.code==="KeyC"||e.code==="KeyV")){
      if(keys.has("ControlLeft")&&!e.repeat)action(e.code==="KeyC"?"copy":"paste");
      return;
    }
    const sym=keys.get(e.code)??keysym(e.code,e.key,e.shiftKey);
    if(!sym)return;
    // Map Ctrl to Command for familiar editor shortcuts. Right Ctrl
    // preserves macOS Control for terminal control characters.
    const mapped=e.code==="ControlLeft"?command:sym;
    if(e.repeat&&mapped>=0xffe1||!e.repeat&&keys.has(e.code))return;
    if(![...keys.values()].includes(mapped)||e.repeat)send([-2,mapped,1]);
    keys.set(e.code,mapped);
  }
  window.addEventListener("keydown",key,listen);
  window.addEventListener("keyup",key,listen);
  function notify(hidden=false){
    const c=canvas();
    port.postMessage({type:"capture",id,hidden,paused,blocked,focus:!blocked&&!hidden&&visible(c)&&document.activeElement===c});
  }
  window.addEventListener("focus",e=>{if(e.target===window||e.target===canvas())notify();},listen);
  window.addEventListener("blur",e=>{
    if(e.target===window||e.target===canvas()){reset();notify();}
  },listen);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)reset();notify(document.hidden);},listen);
  const hidden=new MutationObserver(()=>{
    const gone=!!canvas()?.closest("[hidden]");
    if(gone)reset();
    notify(gone);
  });
  hidden.observe(document,{subtree:true,attributes:true,attributeFilter:["hidden"]});
  window.addEventListener("click",e=>{
    if(!e.isTrusted||!(e.target instanceof Element))return;
    const b=e.target.closest<HTMLButtonElement>('button[data-lab-owner="'+id+'"]');
    if(!b||b.disabled||!visible(canvas()))return;
    const name=b.dataset.labAction;
    if(name==="pause"){
      paused=!paused;reset();
      if(paused)canvas()?.blur();
      notify();
    }else if(name&&["copy","paste","local","send","sendFolder","receive","cancel","insert","retryCopy"].includes(name))action(name);
  },listen);
  return {
    suspend(value:boolean){
      if(value===blocked)return;
      blocked=value;
      if(blocked){reset();canvas()?.blur();}
      notify();
    },
    id,finish(status:string){
      busy=false;
      const field=editor();
      if(status==="inserted"&&field){
        field.value="";
        const c=canvas();
        if(!blocked&&visible(c))c.focus({preventScroll:true});
      }
    },
    dispose(){reset();abort.abort();hidden.disconnect();}
  };
}
