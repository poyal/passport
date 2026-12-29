// Dedicated receiver for the local synthetic tab only. No renderer port or
// native addon is loaded here. The main thread owns the display slot.
import {parentPort,workerData} from "node:worker_threads";
import {receive} from "./receive";

const port=parentPort;
if(!port||process.env.PASSPORT_LAB_SOURCE!=="apple-mixed"||
    process.env.PASSPORT_LAB_LONG_REPLAY!=="1"||process.env.PASSPORT_LAB_DEDICATED!=="1")
  throw Error("Synthetic receiver only");
const {root,key}=workerData;
if(!workerData.programFiles||!workerData.systemRoot)throw Error("Missing Windows paths");
process.env.ProgramFiles=workerData.programFiles;
process.env.SystemRoot=workerData.systemRoot;
let stopped=false;
const session=receive(root,{apple:["-Mixed"],hostSlot:key},()=>{
  port.postMessage({type:"open",pid:session.child.pid,helper:session.history?.helperPid});
},patch=>{
  if(patch.rgba.byteLength||patch.extra||!patch.probe)throw Error("Invalid descriptor");
  const {rgba,...descriptor}=patch;
  port.postMessage({type:"display",descriptor});
},()=>end("error"),delta=>port.postMessage({type:"helper",delta}),()=>end("ended"));

function end(type:string){
  if(stopped)return;
  stopped=true;
  session.stop();
  port!.postMessage({type,step:session.history?.helperPid?session.history.rows.size: -1});
  port!.close();
}
port.on("close",()=>end("stop"));
port.on("message",command=>{
  if(stopped)return;
  if(command==="next")session.next();
  else if(command==="stop")end("stop");
  else if(command==="trace"&&session.history){
    // Requested once after the final edit. No per-input diagnostic traffic.
    const h=session.history;
    const {last,late,invalid,evicted}=h.summary();
    if(late||invalid||evicted||last!==h.rows.size||!Number.isSafeInteger(h.offsetUs))return end("error");
    port.postMessage({type:"trace",offset:h.offsetUs,rows:h.rows});
  }else end("error");
});
