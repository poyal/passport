import {app,BrowserWindow,MessageChannelMain} from "electron";
import {randomUUID} from "node:crypto";
import {isIP} from "node:net";
import {receive} from "./receive";
import {relay} from "./relay-89-16";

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
  if(manual&&(!preview&&process.env.PASSPORT_LAB_SOURCE!=="apple-stall"||
     process.env.PASSPORT_LAB_WINDOW_TRIAL!=="1"||process.env.PASSPORT_LAB_DEDICATED!=="1"||
     !(preview?["live120"]:["cancel","pulse15"]).includes(process.env.PASSPORT_LAB_SOAK??"")))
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
      if(closed.size>=16)closed.delete(closed.values().next().value!);
      closed.add(id);
      s.stop();
      if(live)port1.postMessage({type:failed?"failed":"closed",id,...(reason?{reason}:{})});
    }
    release=()=>{
      if(!live)return;
      live=false;
      for(const id of owned.keys())remove(id);
      port1.close();
    };
    port1.on("close",release);
    function open(){
      if(owned.size>=4||workers.size>=8||previewStarted||manual&&workers.size){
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
      const s=start(app.getAppPath(),options,()=>{
        if(owned.has(id))port1.postMessage({type:"opened",id});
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
      lifecycle.once("close",()=>{
        workers.delete(id);
        audit.ended++;
        remove(id,true);
        if(manual&&live)port1.postMessage({type:"released",id});
      });
    }
    port1.on("message",({data})=>{
      if(!live)return;
      if(data==="open")return open();
      // The user sees a stale image. Do not declare a quiet desktop dead:
      // act only on the owning tab's explicit request for its latest serial.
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
    if(manual)port1.postMessage({type:"manual"});
    if(speculative)port1.postMessage({type:"watchVisibility"});
    web.postMessage("desktop-lab:port",null,[port2]);
  });
}
