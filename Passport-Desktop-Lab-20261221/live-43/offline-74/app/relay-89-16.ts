import {Worker} from "node:worker_threads";
import {randomBytes} from "node:crypto";
import {EventEmitter} from "node:events";
import path from "node:path";
import {TrialHistory} from "./history";
import type {receive,Patch,SlotApi} from "./receive";

const tick=()=>Number(process.hrtime.bigint()/1000n);

// The synthetic worker reads the helper and drives the decoder independently
// of Electron's synchronous pixel post. The renderer receives the same patch
// as before. The worker sends metadata only, never a mapping or pixel array.
export function relay(...args:Parameters<typeof receive>){
  const [root,options,opened,pixels,fail,helperCount,finished]=args;
  if(process.env.PASSPORT_LAB_SOURCE!=="apple-mixed"||process.env.PASSPORT_LAB_LONG_REPLAY!=="1"||
     process.env.PASSPORT_LAB_SLOT!=="1"||options.apple?.[0]!=="-Mixed"||options.port||
     process.env.PASSPORT_E2E_WINDOW_MODE!=="hidden")throw Error("Hidden synthetic tab only");
  const api:SlotApi=require(path.join(root,"bin","slot.node"));
  const key=randomBytes(16).toString("hex");
  const capacity=2560*1440*4;
  const slot=api.create(key,capacity);
  const history=new TrialHistory(true);
  const child=Object.assign(new EventEmitter(),{pid:0});
  let worker:Worker;
  try{
    // The copied Windows environment in a worker is case-sensitive.
    worker=new Worker(path.join(root,"dist/main/ingest-89-16.cjs"),{workerData:{root,key,
      programFiles:process.env.ProgramFiles,systemRoot:process.env.SystemRoot}});
  }catch(e){api.close(slot);throw e;}
  Object.assign(globalThis,{desktopLabSlotCount:()=>api.count(),desktopLabTrace:history,desktopLabTimes:history.rows});
  let stopped=false,requested=false,helpers=0,shown=0;
  let traceDone:((ok:boolean)=>void)|undefined;
  function stop(){
    if(stopped)return;
    stopped=true;
    api.close(slot);
    traceDone?.(false);
    worker.postMessage("stop");
  }
  function failed(){
    if(stopped)return;
    stop();
    fail();
  }
  worker.on("error",e=>{
    Object.assign(globalThis,{desktopLabRelayError:e instanceof Error?e.name:"worker"});
    failed();
  });
  worker.once("exit",()=>{
    if(!stopped)failed();
    if(helpers)helperCount(-helpers);
    child.emit("close");
  });
  worker.on("message",msg=>{
    if(stopped)return;
    try{
      switch(msg.type){
        case "helper":
          if(msg.delta!==1&&msg.delta!==-1)throw Error("Helper count");
          helpers+=msg.delta;helperCount(msg.delta);return;
        case "open":
          if(child.pid||!msg.pid||!msg.helper)throw Error("Worker start");
          child.pid=msg.pid;history.helperPid=msg.helper;opened();return;
        case "ended":stop();finished();return;
        case "trace":{
          if(!traceDone||!(msg.rows instanceof Map)||msg.rows.size!==913||!Number.isSafeInteger(msg.offset))
            throw Error("Trial ledger");
          history.offsetUs=msg.offset;
          for(const [id,r] of msg.rows)history.record(id,r);
          traceDone(true);traceDone=undefined;return;
        }
        case "display":{
          const received=tick();
          const p:Omit<Patch,"rgba">=msg.descriptor;
          if(!requested||p.extra||p.width!==2560||p.height!==1440||!Number.isSafeInteger(p.sequence)||
             p.sequence<=shown||p.sequence>913||p.total===undefined||!Number.isSafeInteger(p.total)||
             p.total<0||p.total>capacity||p.boxes.length>512||"rgba" in p)throw Error("Invalid display");
          // The same credit stays outstanding through the read and post.
          const rgba=new Uint8Array(api.read(slot,p.sequence,p.total));
          if(rgba.byteLength!==p.total)throw Error("Incomplete slot");
          history.record(p.sequence,{output:Date.now(),outputTick:tick(),relayTick:received});
          shown=p.sequence;requested=false;
          pixels({...p,rgba});return;
        }
        default:
          Object.assign(globalThis,{desktopLabRelayError:"receiver",desktopLabRelayStep:msg.step});
          failed();
      }
    }catch{Object.assign(globalThis,{desktopLabRelayError:"descriptor"});failed();}
  });
  function next(){
    if(stopped||requested||!child.pid)return;
    requested=true;
    worker.postMessage("next");
  }
  function collect(){
    if(stopped||traceDone||history.offsetUs!==null)throw Error("Unexpected history request");
    return new Promise<boolean>(resolve=>{traceDone=resolve;worker.postMessage("trace");});
  }
  return {history,child,next,stop,collect,setVisible:(_visible:boolean)=>{}};
}
