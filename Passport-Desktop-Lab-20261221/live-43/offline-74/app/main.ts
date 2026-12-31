import {app,BrowserWindow,MessageChannelMain} from "electron";
import {randomUUID} from "node:crypto";
import {isIP} from "node:net";
import {receive} from "./receive";
import {relay} from "./relay-89-16";
import {release as releaseKeys,validInput} from "./control-90";
import {exchange} from "./exchange-90";

type Session=ReturnType<typeof receive>|ReturnType<typeof relay>;
const workers=new Map<string,Session>();
const audit={started:0,ended:0,rejected:0,delivered:0,peak:0,helpers:0,helpersStarted:0,
  limit:0,invalidCommand:0,foreignStop:0,unknownNext:0,closedNext:0,closedStop:0,
  indexed:0,merged:0,full:0,sparse:0,empty:0,bytes:0,fullBytes:0,deltas:0,plainBytes:0,regionDeltas:0,regionRaw:0,regionSkip:0};
Object.assign(globalThis,{desktopLabAudit:audit,desktopLabWorkers:workers});

// The renderer can open only the endpoint selected at isolated app launch.
// A measured attempt is single-use. Manual trials allow another click only
// after the previous worker exits. Each click requires fresh local login.
function source(){
  if(process.env.PASSPORT_LAB_SOURCE==="apple-mixed")return {apple:["-Mixed"]};
  if(process.env.PASSPORT_LAB_SOURCE==="apple-fragment")
    return {apple:["-Fixture","-Frames","4","-Midstream","Fragment"]};
  if(process.env.PASSPORT_LAB_SOURCE==="apple-interrupt"||process.env.PASSPORT_LAB_SOURCE==="apple-ignore")
    return {apple:["-Fixture","-Frames","4","-Midstream",process.env.PASSPORT_LAB_SOURCE==="apple-ignore"?"Ignore":"Resume"]};
  if(process.env.PASSPORT_LAB_SOURCE==="apple-motion")return {apple:["-Motion"]};
  if(process.env.PASSPORT_LAB_SOURCE==="apple-regions")return {apple:["-Motion","-Regions"]};
  if(process.env.PASSPORT_LAB_SOURCE==="apple-fixture")return {apple:["-Fixture"]};
  if(process.env.PASSPORT_LAB_SOURCE==="apple-rollover")return {apple:["-Fixture","-Frames","8200"]};
  if(process.env.PASSPORT_LAB_SOURCE==="apple-short")return {apple:["-Fixture","-Frames","72"]};
  if(process.env.PASSPORT_LAB_SOURCE==="apple-stall")return {apple:["-Fixture","-Frames","72","-Startup","Silent"]};
  if(process.env.PASSPORT_LAB_SOURCE==="apple-preview"){
    const {PASSPORT_LAB_IP:ip,PASSPORT_LAB_PIN:pin,PASSPORT_LAB_USER:user}=process.env;
    if(process.platform!=="win32"||!ip||isIP(ip)!==4||!pin||!/^[a-f\d]{64}$/i.test(pin)||
        !user||!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}$/.test(user))throw Error("Missing verified target");
    return {apple:["-Address",ip,"-VerifiedSha256",pin,"-Account",user]};
  }
  const port=Number(process.env.PASSPORT_LAB_RFB_PORT);
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error("Missing loopback fixture");
  return {port};
}
let previewStarted=false;
export function attachDesktopLab(win:BrowserWindow){
  const preview=process.env.PASSPORT_LAB_SOURCE==="apple-preview";
  const manual=process.env.PASSPORT_LAB_MANUAL==="1";
  const offer=manual&&preview&&process.env.PASSPORT_LAB_CONTROL_OFFER==="1";
  if(manual&&(!preview&&process.env.PASSPORT_LAB_SOURCE!=="apple-stall"||
     process.env.PASSPORT_LAB_WINDOW_TRIAL!=="1"||process.env.PASSPORT_LAB_DEDICATED!=="1"||
     !(preview?["live120"]:["cancel","pulse15","fast120"]).includes(process.env.PASSPORT_LAB_SOAK??"")))
    throw Error("Unexpected manual trial");
  const expected=preview?"passive":"hidden";
  if(app.isPackaged||process.env.PASSPORT_E2E_WINDOW_MODE!==expected||
     !process.env.PASSPORT_DATA_DIR||app.getVersion()!=="1.5.8-lab")
    throw Error("Isolated lab required");
  const options=source();
  const web=win.webContents;
  let release=()=>{};
  web.on("did-start-navigation",d=>{if(d.isMainFrame&&!d.isSameDocument)release()});
  web.once("destroyed",()=>release());
  web.on("render-process-gone",()=>release());
  web.on("did-finish-load",()=>{
    release();
    if(web.getURL()!=="passport://app/index.html")return;
    if(manual&&preview){
      win.setTitle("Passport Lab · Mac mini");
      win.setFocusable(true);
      win.setSkipTaskbar(false);
      win.show();win.focus();
    }
    const {port1,port2}=new MessageChannelMain();
    const owned=new Map<string,Session>();
    let controlled="";
    const focused=()=>!win.isDestroyed()&&win.isVisible()&&win.isFocused()&&!win.isMinimized()&&
      !web.isDestroyed()&&web.getURL()==="passport://app/index.html";
    const operations=new Set<Promise<void>>();
    const lifetimes=new Set<Promise<void>>();
    let closingAfterTransfer=false;
    let transfer:ReturnType<typeof exchange>|undefined;
    let canvasFocus=false,paused=false,blocked=false;
    const blur=()=>{
      transfer?.leave();
      if(controlled)owned.get(controlled)?.input(releaseKeys());
    };
    function shortcuts(){
      if(controlled&&canvasFocus&&!paused&&!blocked)web.setIgnoreMenuShortcuts(true);
    }
    function settleBeforeClosing(event:{preventDefault:()=>void,defaultPrevented:boolean}){
      // The host asks about any other SSH/file tabs first. If it has
      // deferred this close, wait for its confirmed close event.
      if(event.defaultPrevented||!operations.size&&!lifetimes.size)return;
      event.preventDefault();
      if(closingAfterTransfer)return;
      closingAfterTransfer=true;
      for(const id of owned.keys())remove(id);
      void Promise.allSettled([...operations,...lifetimes]).then(()=>setImmediate(()=>{
        closingAfterTransfer=false;
        if(!win.isDestroyed())win.close();
      }));
    }
    if(offer){
      web.on("before-input-event",shortcuts);
      win.on("close",settleBeforeClosing);
    }
    win.on("blur",blur);
    let lastPost=0;
    let pendingRefresh=false;
    const closed=new Set<string>();
    const speculative=['AHEAD','ADAPT','RESERVE','POST_GRANT'].some(k=>process.env['PASSPORT_LAB_'+k]==='1');
    const receipt=process.env.PASSPORT_LAB_RECEIPT==='1'&&(process.env.PASSPORT_LAB_SOURCE==='apple-mixed'||
      process.env.PASSPORT_LAB_WINDOW_TRIAL==='1'&&process.env.PASSPORT_LAB_AGE_GATE==='1');
    let live=true;
    function remove(id:string,failed=false){
      const s=owned.get(id);
      if(!s)return;
      const stages=s.history?.sessionStages;
      const reason=manual&&failed&&stages?(stages.includes("cancelled")?"cancelled":
        stages.includes("rejected")?"rejected":stages.includes("accepted")?"interrupted":"unavailable"):undefined;
      owned.delete(id);
      if(controlled===id){
        transfer?.close();transfer=undefined;
        canvasFocus=false;paused=false;blocked=false;
        s.input(releaseKeys());controlled="";
      }
      if(closed.size>=16)closed.delete(closed.values().next().value!);
      closed.add(id);
      s.stop();
      if(live)port1.postMessage({type:failed?"failed":"closed",id,...(reason?{reason}:{})});
    }
    release=()=>{
      if(!live)return;
      live=false;
      if(!win.isDestroyed())win.off("blur",blur);
      if(offer&&!web.isDestroyed())web.off("before-input-event",shortcuts);
      if(offer&&!win.isDestroyed())win.off("close",settleBeforeClosing);
      for(const id of owned.keys())remove(id);
      port1.close();
    };
    port1.on("close",release);
    function open(control=false){
      if(closingAfterTransfer||control&&(!offer||!focused()))return;
      if(owned.size>=4||workers.size>=8||previewStarted||manual&&(workers.size||operations.size)){
        audit.rejected++;audit.limit++;
        port1.postMessage({type:"limit"});
        return;
      }
      if(preview&&manual){
        if(win.isDestroyed()||!win.isVisible()||win.isMinimized()){
          if(live)port1.postMessage({type:"unavailable"});
          return;
        }
        process.env.PASSPORT_LAB_PROMPT_OWNER=win.getNativeWindowHandle().readBigUInt64LE().toString();
        win.focus();
      }else if(preview)previewStarted=true;
      const id=randomUUID();
      let last=0;
      const start:typeof receive|typeof relay=process.env.PASSPORT_LAB_DEDICATED==="1"?relay:receive;
      const s=start(app.getAppPath(),{...options,control},()=>{
        if(owned.has(id)){
          if(control){
            controlled=id;
            transfer=exchange(win,app.getAppPath(),()=>live&&!paused&&owned.get(id)===s&&focused(),
              event=>(!blocked||event[0]===-3)&&s.input(event),value=>{
                if(live&&owned.get(id)===s)port1.postMessage({type:"actionReply",id,...value});
              });
          }
          port1.postMessage({type:"opened",id,control});
        }
      },patch=>{
        if(!owned.has(id))return;
        const size=patch.width*patch.height*4;
        audit.merged+=patch.sequence-last-1;
        last=patch.sequence;
        if(manual)lastPost=performance.now();
        const length=patch.total??patch.rgba.byteLength;
        audit.bytes+=length;
        if(patch.indexed)audit.indexed++;
        audit.fullBytes+=size;
        const plain=patch.kind===2?size:patch.kind===4||patch.opaque||patch.indexed?
          patch.boxes.reduce((n,b)=>n+4*b.w*b.h,0):length;
        if(patch.kind===2||patch.kind===4)audit.deltas++;
        if(patch.kind===4)audit.regionDeltas++;
        if(patch.kind===3)audit.regionRaw++;
        if(!patch.kind&&plain&&plain<size)audit.regionSkip++;
        audit.plainBytes+=plain;
        if(plain===size)audit.full++;
        else if(length)audit.sparse++;
        else audit.empty++;
        const postTick=patch.probe?Number(process.hrtime.bigint()/1000n):0;
        const posted=process.env.PASSPORT_LAB_TIMING==="1"?Date.now():0;
        port1.postMessage({type:"pixels",id,posted,...(receipt?{receipt:true}:{}),...patch});
        if(patch.probe)s.history?.record(patch.sequence,{postTick,postEndTick:Number(process.hrtime.bigint()/1000n)});
        audit.delivered++;
      },()=>remove(id,true),n=>{
        audit.helpers+=n;
        if(n>0)audit.helpersStarted++;
      },()=>remove(id),piece=>{
        if(owned.has(id))port1.postMessage({type:"piece",id,...piece});
      });
      owned.set(id,s);
      workers.set(id,s);
      if(manual)port1.postMessage({type:"connecting",id});
      audit.started++;
      audit.peak=Math.max(audit.peak,workers.size);
      const lifecycle:{once(event:"close",callback:()=>void):unknown}=s.child;
      if(offer){
        const ended=new Promise<void>(resolve=>lifecycle.once("close",resolve));
        lifetimes.add(ended);
        void ended.then(()=>lifetimes.delete(ended));
      }
      lifecycle.once("close",()=>{
        workers.delete(id);
        audit.ended++;
        remove(id,true);
        if(manual&&s.history&&Reflect.get(globalThis,"desktopLabTrace")===s.history){
          // Non-manual benchmark runners collect timelines after close.
          // Manual sessions need only the fixed login-stage enumeration.
          const sessionStages=s.history.sessionStages.slice(0,8);
          Object.assign(globalThis,{desktopLabTrace:{sessionStages},desktopLabTimes:new Map()});
        }
        if(manual&&live)void Promise.allSettled([...operations]).then(()=>{
          if(live)port1.postMessage({type:"released",id});
        });
      });
    }
    port1.on("message",({data})=>{
      if(!live)return;
      if(data==="open")return open();
      if(data==="openControl")return open(true);
      if(data?.type==="capture"){
        if(!controlled||data.id!==controlled)return;
        canvasFocus=data.focus===true;
        if(typeof data.blocked==="boolean"){
          if(data.blocked&&!blocked)owned.get(controlled)?.input(releaseKeys());
          blocked=data.blocked;
        }
        if(data.hidden===true)transfer?.cancel();
        if(typeof data.paused==="boolean"){
          paused=data.paused;
          if(paused){transfer?.cancel();owned.get(controlled)?.input(releaseKeys());}
        }
        return;
      }
      if(data?.type==="input"){
        if(controlled&&data.id===controlled&&validInput(data.event)&&(data.event[0]===-3||
           canvasFocus&&!paused&&!blocked&&!transfer?.busy()&&focused()))
          owned.get(controlled)?.input(data.event);
        return;
      }
      if(data?.type==="action"){
        if(!closingAfterTransfer&&controlled&&data.id===controlled&&transfer&&typeof data.name==="string"&&
           (!blocked||data.name==="cancel")){
          const task=transfer.act(data.name,data.name==="insert"?data.text:undefined);
          operations.add(task);
          void task.then(()=>operations.delete(task),()=>operations.delete(task));
        }
        return;
      }
      // The owning preload requests its latest serial after a link change,
      // or the user explicitly asks for a new picture. Silence alone is normal.
      if(manual&&data?.type==="refresh"){
        const s=owned.get(data.id);
        const serial=data.serial;
        if(!s||!Number.isSafeInteger(serial)||serial<2||pendingRefresh)return;
        const possible=performance.now()-lastPost>=1800&&(!preview||win.isVisible()&&!win.isMinimized());
        pendingRefresh=true;
        Promise.resolve(possible&&s.renew(serial)).catch(()=>false).then(ok=>{
          pendingRefresh=false;
          if(live&&owned.get(data.id)===s)
            port1.postMessage({type:"refreshReply",id:data.id,serial,ok});
        });
        return;
      }
      if(receipt&&data?.type==="received"){
        const s=owned.get(data.id);
        if(s&&"received" in s&&Number.isSafeInteger(data.sequence))s.received(data.sequence);
        return;
      }
      if(data?.type==="drawn"&&(options.port||process.env.PASSPORT_LAB_SOURCE==="apple-mixed")&&process.env.PASSPORT_LAB_DELIVERY==="1"){
        const {id,sequence,joinUs,expandUs,drawUs}=data;
        const h=owned.get(id)?.history;
        if(h?.rows.get(sequence)?.postTick&&[joinUs,expandUs,drawUs].every(x=>Number.isSafeInteger(x)&&x>=0))
          h.record(sequence,{ackTick:Number(process.hrtime.bigint()/1000n),sliceJoinUs:joinUs,expandUs,drawUs,
            reused:Number(data.reused===1)});
        return;
      }
      if(speculative&&typeof data==="string"&&/^(hide|show):[a-f0-9-]{36}$/.test(data)){
        const [cmd,id]=data.split(":");
        // A view may have closed while its visibility notice was queued.
        owned.get(id)?.setVisible(cmd==="show");
        return;
      }
      if(typeof data!=="string"||!/^(next|stop):[a-f0-9-]{36}$/.test(data)){
        audit.rejected++;audit.invalidCommand++;return;
      }
      const [cmd,id]=data.split(":");
      const s=owned.get(id);
      if(!s){
        audit.rejected++;
        if(closed.has(id))cmd==="next"?audit.closedNext++:audit.closedStop++;
        else cmd==="next"?audit.unknownNext++:audit.foreignStop++;
        return;
      }
      if(cmd==="stop")return remove(id);
      s.next();
    });
    port1.start();
    if(manual)port1.postMessage({type:"manual",offer});
    if(speculative)port1.postMessage({type:"watchVisibility"});
    web.postMessage("desktop-lab:port",null,[port2]);
  });
}
