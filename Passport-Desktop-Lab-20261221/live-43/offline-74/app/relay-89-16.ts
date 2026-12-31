import {Worker} from "node:worker_threads";
import {randomBytes} from "node:crypto";
import {EventEmitter} from "node:events";
import path from "node:path";
import {TrialHistory} from "./history";
import {Lookahead,freshInput} from "./lookahead-89-20";
import {type Input,validInput} from "./control-90";
import type {receive,Patch,SlotApi} from "./receive";

const tick=()=>Number(process.hrtime.bigint()/1000n);

// The isolated worker reads the helper and drives the decoder independently
// of Electron's synchronous pixel post. The renderer receives the same patch
// as before. The worker sends metadata only, never a mapping or pixel array.
export function relay(...args:Parameters<typeof receive>){
  const [root,options,opened,pixels,fail,helperCount,finished]=args;
  const trial=process.env.PASSPORT_LAB_WINDOW_TRIAL==="1";
  const fixture=trial&&process.env.PASSPORT_LAB_SOURCE==="apple-stall";
  const soak=process.env.PASSPORT_LAB_SOAK;
  if(soak&&(!trial||!(fixture?["fast15","pulse15","fast120","wall15","wall120","cancel","drop"]:["live15","live120"]).includes(soak)))
    throw Error("Invalid soak mode");
  if(options.control&&(!trial||fixture||soak!=="live120"||process.env.PASSPORT_LAB_MANUAL!=="1"||
      process.env.PASSPORT_LAB_CONTROL_OFFER!=="1"))throw Error("Invalid control mode");
  const maxSerial=soak?0xffffffff:trial?16384:913;
  if(trial){
    const {PASSPORT_LAB_SOURCE:source,PASSPORT_E2E_WINDOW_MODE:mode}=process.env;
    if(process.env.PASSPORT_LAB_SLOT!=="1"||process.env.PASSPORT_LAB_HANDOFF!=="1"||options.port||
       (fixture?mode!=="hidden"||options.apple?.[0]!=="-Fixture":
        mode!=="passive"||source!=="apple-preview"||options.apple?.[0]!=="-Address"||
        process.env.PASSPORT_LAB_CHART_RENEW!=="1"))throw Error("Invalid screen trial");
  }else if(process.env.PASSPORT_LAB_SOURCE!=="apple-mixed"||process.env.PASSPORT_LAB_LONG_REPLAY!=="1"||
     process.env.PASSPORT_LAB_SLOT!=="1"||options.apple?.[0]!=="-Mixed"||options.port||
     process.env.PASSPORT_E2E_WINDOW_MODE!=="hidden")throw Error("Hidden synthetic tab only");
  const api:SlotApi=require(path.join(root,"bin","slot.node"));
  const key=randomBytes(16).toString("hex");
  const width=fixture?512:2560,height=fixture?256:1440,capacity=width*height*4;
  const slot=api.create(key,capacity);
  const history=new TrialHistory(true);
  const child=Object.assign(new EventEmitter(),{pid:0});
  let worker:Worker;
  try{
    // The copied Windows environment in a worker is case-sensitive.
    worker=new Worker(path.join(root,"dist/main/ingest-89-16.cjs"),{workerData:{root,key,
      ...(trial?{apple:options.apple,control:options.control===true}:{}),
      programFiles:process.env.ProgramFiles,systemRoot:process.env.SystemRoot}});
  }catch(e){api.close(slot);throw e;}
  // The debug counter must not close over an otherwise retired session.
  Object.assign(globalThis,{desktopLabSlotCount:api.count.bind(api),desktopLabTrace:history,desktopLabTimes:history.rows});
  const overlap=!trial&&process.env.PASSPORT_LAB_OVERLAP==="1";
  const onReceipt=process.env.PASSPORT_LAB_RECEIPT==="1"&&(!trial||process.env.PASSPORT_LAB_AGE_GATE==="1");
  type Descriptor=Omit<Patch,"rgba">&{total:number};
  const ageGate=onReceipt&&process.env.PASSPORT_LAB_AGE_GATE==="1";
  const queue=new Lookahead<{p:Descriptor,received:number,origin:number}>();
  let inputTick=0,lastReceipt=0;
  let stopped=false,helpers=0,shown=0;
  let inFlight=0;
  function input(v:Input){
    if(!options.control||stopped||!shown||!validInput(v))return false;
    if(inFlight>=128){failed();return false;}
    worker.postMessage(v);inFlight++;
    return true;
  }
  let traceDone:((ok:boolean)=>void)|undefined;
  let renewal:{serial:number,done:(ok:boolean)=>void}|undefined;
  function renew(serial:number){
    if(!trial||(fixture&&soak!=="pulse15")||stopped||renewal||serial!==shown||serial<2)return false;
    return new Promise<boolean>(done=>{renewal={serial,done};worker.postMessage(serial);});
  }
  function stop(){
    if(stopped)return;
    stopped=true;
    queue.stop();
    api.close(slot);
    traceDone?.(false);
    renewal?.done(false);renewal=undefined;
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
        case "input":
          if(!options.control||!inFlight)throw Error("Unexpected input receipt");
          inFlight--;return;
        case "renewed":
          if(!trial||!renewal||msg.serial!==renewal.serial)throw Error("Unexpected renewal");
          renewal.done(msg.ok===true);renewal=undefined;return;
        case "samples":
          if(!trial||!(msg.samples instanceof Map)||msg.samples.size>16384)throw Error("Trial samples");
          if(!Array.isArray(msg.pulses)||msg.pulses.length>1900||
             msg.pulses.some((v:number[])=>!history.acceptPulse(v)))throw Error("Chart sample sequence");
          Object.assign(history,msg.meta);
          for(const [id,row] of msg.samples)history.record(id,row);
          return;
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
          if(p.extra||p.width!==width||p.height!==height||!Number.isSafeInteger(p.sequence)||
             p.sequence<=shown||p.sequence>maxSerial||p.total===undefined||!Number.isSafeInteger(p.total)||
             p.total<0||p.total>capacity||p.boxes.length>512||"rgba" in p)throw Error("Invalid display");
          if(ageGate&&(!Number.isSafeInteger(msg.origin)||msg.origin<=0||msg.origin>received))throw Error("Input tick");
          queue.ready({p:{...p,total:p.total},received,origin:ageGate?msg.origin:0});
          deliver();return;
        }
        default:
          Object.assign(globalThis,{desktopLabRelayError:"receiver",desktopLabRelayStep:msg.step});
          failed();
      }
    }catch{Object.assign(globalThis,{desktopLabRelayError:"descriptor"});failed();}
  });
  function grant(){
    if(queue.grant())worker.postMessage("next");
  }
  function deliver(){
    const packet=queue.take();
    if(!packet)return;
    const {p,received}=packet;
    // api.read copies the entire slot. No more accesses to its bytes
    // are possible after this point, even if the renderer stops responding.
    const rgba=new Uint8Array(api.read(slot,p.sequence,p.total));
    if(rgba.byteLength!==p.total)throw Error("Incomplete slot");
    history.record(p.sequence,{output:Date.now(),outputTick:tick(),relayTick:received});
    shown=p.sequence;
    inputTick=packet.origin;
    queue.release();
    if(overlap)grant();
    pixels({...p,rgba});
  }
  function next(){
    if(stopped||!child.pid||!queue.request())return;
    try{grant();deliver();}catch{failed();}
  }
  function collect(){
    if(stopped||traceDone||history.offsetUs!==null)throw Error("Unexpected history request");
    return new Promise<boolean>(resolve=>{traceDone=resolve;worker.postMessage("trace");});
  }
  function received(sequence:number){
    if(!onReceipt||stopped||sequence!==shown||sequence<=lastReceipt)return;
    lastReceipt=sequence;
    if(ageGate){
      const time=tick();
      history.record(sequence,{receiptTick:time});
      if(!freshInput(inputTick,time))return;
    }
    grant();
  }
  return {history,child,next,stop,collect,renew,received,input,setVisible:(_visible:boolean)=>{}};
}
