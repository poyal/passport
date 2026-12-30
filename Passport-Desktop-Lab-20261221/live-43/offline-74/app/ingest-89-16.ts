// Dedicated receiver for the isolated tab tests. No renderer port or
// native addon is loaded here. The main thread owns the display slot.
import {parentPort,workerData} from "node:worker_threads";
import {receive} from "./receive";

const port=parentPort;
const trial=process.env.PASSPORT_LAB_WINDOW_TRIAL==="1";
if(!port||process.env.PASSPORT_LAB_DEDICATED!=="1"||
   (trial?!Array.isArray(workerData.apple):process.env.PASSPORT_LAB_SOURCE!=="apple-mixed"||
    process.env.PASSPORT_LAB_LONG_REPLAY!=="1"))throw Error("Missing isolated receiver mode");
const {root,key}=workerData;
if(!workerData.programFiles||!workerData.systemRoot)throw Error("Missing Windows paths");
process.env.ProgramFiles=workerData.programFiles;
process.env.SystemRoot=workerData.systemRoot;
let stopped=false;
const session=receive(root,{apple:trial?workerData.apple:["-Mixed"],hostSlot:key,control:workerData.control===true},()=>{
  port.postMessage({type:"open",pid:session.child.pid,helper:session.history?.helperPid});
},patch=>{
  if(patch.rgba.byteLength||patch.extra||!!patch.probe===trial)throw Error("Invalid descriptor");
  const {rgba,...descriptor}=patch;
  const ageGate=process.env.PASSPORT_LAB_AGE_GATE==="1";
  const sample=ageGate?session.history?.rows.get(patch.sequence):undefined;
  port.postMessage({type:"display",descriptor,...(ageGate?{origin:sample?.inputTick}:{})});
},()=>end("error"),delta=>port.postMessage({type:"helper",delta}),()=>end("ended"));

// Batch only numeric observations. Never forward helper stderr or input bytes.
const samples=new Map<number,Record<string,number>>();
let interval:ReturnType<typeof setInterval>|undefined;
if(trial&&session.history){
  session.history.onSample=(id,row)=>{
    let pending=samples.get(id);
    if(!pending){pending={};samples.set(id,pending);}
    Object.assign(pending,row);
  };
  interval=setInterval(flush,40);
}
let sentPulses=0;
function flush(){
  const h=session.history;
  if(!trial||!h)return;
  const {traffic,reader,watch,sessionStages,renewals,discardedAtDeadline,finalRead,
    tuned,chroma,batchCopies,partialCopies,offsetUs,lean,pregrants,windowTrial}=h;
  const pulses=h.chartPulses.slice(sentPulses);
  sentPulses+=pulses.length;
  port!.postMessage({type:"samples",samples,pulses,meta:{traffic,reader,watch,sessionStages,renewals,screenEvents:h.screenEvents,chartRefresh:h.chartRefresh,
    discardedAtDeadline,finalRead,tuned,chroma,batchCopies,partialCopies,offsetUs,lean,pregrants,windowTrial}});
  samples.clear();
}
function end(type:string){
  if(stopped)return;
  stopped=true;
  clearInterval(interval);
  if(trial&&type!=="stop"){
    flush();
    const status=session.history?.summary();
    // Only the parent knows when a descriptor reached the display.
    const rolling=!!process.env.PASSPORT_LAB_SOAK;
    if(!status||status.invalid||status.late||(rolling?
       status.all.missing||status.all.incomplete:status.evicted))type="error";
  }
  session.stop();
  port!.postMessage({type,step:session.history?.helperPid?session.history.rows.size: -1});
  port!.close();
}
port.on("close",()=>end("stop"));
port.on("message",command=>{
  if(stopped)return;
  if(command==="next")session.next();
  else if(trial&&workerData.control&&Array.isArray(command)){
    if(!session.input(command as [number,number,number]))return end("error");
    port.postMessage({type:"input"});
  }
  else if(trial&&Number.isSafeInteger(command)&&command>0)
    port.postMessage({type:"renewed",serial:command,ok:session.renew(command)});
  else if(command==="stop")end("stop");
  else if(!trial&&command==="trace"&&session.history){
    // Requested once after the final edit. No per-input diagnostic traffic.
    const h=session.history;
    const {last,late,invalid,evicted}=h.summary();
    if(late||invalid||evicted||last!==h.rows.size||!Number.isSafeInteger(h.offsetUs))return end("error");
    port.postMessage({type:"trace",offset:h.offsetUs,rows:h.rows});
  }else end("error");
});
