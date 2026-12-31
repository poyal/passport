import {spawn, type ChildProcessWithoutNullStreams} from "node:child_process";
import type {Readable} from "node:stream";
import {reader,send} from "./streams-89-16";
import {createConnection} from "node:net";
import {randomBytes} from "node:crypto";
import {createInterface} from "node:readline";
import {createInflate, constants} from "node:zlib";
import path from "node:path";
import {existsSync} from "node:fs";
import {TrialHistory} from "./history";

const magic=0x34375250;
const trace=process.env.PASSPORT_LAB_STAGES==="1";
const compact=process.env.PASSPORT_LAB_COMPACT==="1";
const regions=compact&&process.env.PASSPORT_LAB_REGIONS==="1";
const pipeline=process.env.PASSPORT_LAB_PIPELINE==="1";
const flow=trace&&process.env.PASSPORT_LAB_FLOW==="1";
const credits=flow&&process.env.PASSPORT_LAB_CREDITS==="1";
const handoff=flow&&process.env.PASSPORT_LAB_HANDOFF==="1";
const mixed=process.env.PASSPORT_LAB_SOURCE==="apple-mixed";
const tick=()=>Number(process.hrtime.bigint()/1000n);
function meter(pipe:Readable,history:TrialHistory|undefined,source:'worker'|'helper'){
  if(!history){pipe.resume();return;}
  createInterface({input:pipe}).on("line",line=>history.line(line,source));
}
function check(test:unknown):asserts test {
  if(!test)throw Error("Unexpected desktop stream");
}
function words(...fields:number[]){
  const b=Buffer.alloc(fields.length*4);
  fields.forEach((value,i)=>b.writeUInt32LE(value,4*i));
  return b;
}
function shape(w:number,h:number,half:number){
  check(w>0&&h>0&&w<=5120&&h<=2880&&(half===0||half===1));
  return {width:Math.ceil(w/(1+half)),height:Math.ceil(h/(1+half)),limit:w*h*4+1048576+512*24+4};
}
type Feed={start:(w:number,h:number,half:number)=>Promise<void>,update:(b:Buffer,assembledTick?:number,tail?:Buffer[])=>Promise<void>,
  staged?:(at:number)=>void};
type Box={x:number,y:number,w:number,h:number};
export type Patch={sequence:number,width:number,height:number,boxes:Box[],rgba:Uint8Array,gap:number,extra:boolean,kind:number,
  probe?:boolean,total?:number,opaque?:boolean,reuse?:boolean,indexed?:boolean};
type Piece={sequence:number,offset:number,total:number,rgba:Uint8Array};
import {type Input,validInput} from "./control-90";
type Options={port?:number,apple?:string[],hostSlot?:string,control?:boolean};
export type SlotApi={
  create:(key:string,capacity:number)=>object,
  read:(slot:object,id:number,size:number)=>ArrayBuffer,
  close:(slot:object)=>void,
  count:()=>number
};
export function receive(root:string,options:Options,opened:()=>void,pixels:(p:Patch)=>void,
    fail:()=>void,helperCount:(n:number)=>void,finished:()=>void,part?:(p:Piece)=>void){
  const probe=(!!options.port||mixed)&&flow&&process.env.PASSPORT_LAB_DELIVERY==="1";
  const step=probe?Number(process.env.PASSPORT_LAB_SLICE_KIB??0)*1024:0;
  const rgb=probe&&process.env.PASSPORT_LAB_OPAQUE_RGB==="1";
  const reuse=rgb&&process.env.PASSPORT_LAB_RGB_REUSE==="1";
  const mapped=process.env.PASSPORT_LAB_SLOT==="1";
  const preview=!!options.apple&&["apple-short","apple-stall","apple-preview","apple-rollover"].includes(process.env.PASSPORT_LAB_SOURCE??"");
  const blocks=process.env.PASSPORT_LAB_BLOCKS==="1";
  check(!blocks||mapped&&((mixed&&handoff||!!options.port)&&probe||preview&&!probe));
  const postGrant=process.env.PASSPORT_LAB_POST_GRANT==="1";
  check(!postGrant||mapped&&probe&&!preview);
  const rapid=!!options.hostSlot&&mixed&&process.env.PASSPORT_LAB_RAPID==="1";
  const stageHalf=rapid&&process.env.PASSPORT_LAB_HALF_STAGE==="1";
  check(!mapped||process.platform==="win32"&&(probe||preview)&&credits&&compact&&!step&&(!rgb||stageHalf)&&
    process.env.PASSPORT_LAB_PARTIAL_COPIES==="1"&&
    !["AHEAD","RESERVE","ADAPT"].some(k=>process.env["PASSPORT_LAB_"+k]==="1"));
  // In the dedicated replay worker only the main thread owns the read
  // mapping. One outstanding display credit pins its bytes until draw.
  const hostSlot=options.hostSlot;
  const trial=process.env.PASSPORT_LAB_WINDOW_TRIAL==="1";
  const fixture=process.env.PASSPORT_LAB_SOURCE==="apple-stall";
  if(trial)check(!!hostSlot&&/^[a-f0-9]{32}$/.test(hostSlot)&&mapped&&preview&&handoff&&pipeline&&
    !blocks&&!postGrant&&!probe&&!mixed&&!options.port&&process.env.PASSPORT_LAB_DEDICATED==="1"&&
    (fixture?options.apple?.[0]==="-Fixture":process.env.PASSPORT_LAB_SOURCE==="apple-preview"&&options.apple?.[0]==="-Address"));
  if(hostSlot!==undefined&&!trial)check(/^[a-f0-9]{32}$/.test(hostSlot)&&mixed&&mapped&&probe&&handoff&&
    process.env.PASSPORT_LAB_LONG_REPLAY==="1"&&options.apple?.length===1&&options.apple[0]==="-Mixed"&&
    !postGrant&&!blocks&&(!rgb||stageHalf)&&!step&&!options.port);
  const api:SlotApi|undefined=mapped&&!hostSlot?require(path.join(root,"bin","slot.node")):undefined;
  let slot:object|undefined;
  if(api)Object.assign(globalThis,{desktopLabSlotCount:api.count.bind(api)});
  check(!rgb||!step);
  check([0,262144,524288,1048576].includes(step)&&(!step||!!part));
  check(!(step||rgb)||!['AHEAD','ADAPT','RESERVE'].some(k=>process.env['PASSPORT_LAB_'+k]==='1'));
  const child=spawn(path.join(root,"bin","receiver"),[],{
    windowsHide:true,stdio:"pipe",cwd:root,env:{SystemRoot:process.env.SystemRoot,
      PASSPORT_LAB_SLOT:mapped?"1":"0",
      PASSPORT_LAB_RAPID:rapid?"1":"0",PASSPORT_LAB_HALF_STAGE:stageHalf?"1":"0",
      PASSPORT_LAB_GROUPED:(trial||stageHalf)&&process.env.PASSPORT_LAB_GROUPED==="1"?"1":"0",
      PASSPORT_LAB_WIDE_AC:mixed&&stageHalf&&process.env.PASSPORT_LAB_WIDE_AC==="1"?"1":"0",
      PASSPORT_LAB_DENSE_AC:(trial||mixed&&stageHalf)&&process.env.PASSPORT_LAB_DENSE_AC==="1"?"1":"0",
      PASSPORT_LAB_SHORT_BATCH:mixed&&stageHalf&&process.env.PASSPORT_LAB_SHORT_BATCH==="1"?"1":"0",
      PASSPORT_LAB_WINDOW_TRIAL:trial?"1":"0",PASSPORT_LAB_WINDOW_FIXTURE:trial&&fixture?"1":"0",
      PASSPORT_LAB_PREFIX:(trial||stageHalf)&&process.env.PASSPORT_LAB_PREFIX==="1"?"1":"0",
      PASSPORT_LAB_OFFLINE_REPLAY:mixed&&process.env.PASSPORT_LAB_LONG_REPLAY==="1"?"1":"0",
      PASSPORT_LAB_RUN_SPANS:mixed&&process.env.PASSPORT_LAB_RUN_SPANS==="1"?"1":"0",
      PASSPORT_LAB_FAST_STAGES:mixed&&process.env.PASSPORT_LAB_LONG_REPLAY==="1"&&process.env.PASSPORT_LAB_FAST_STAGES==="1"?"1":"0",
      PASSPORT_LAB_FUSE_ROWS:mixed&&process.env.PASSPORT_LAB_LONG_REPLAY==="1"&&process.env.PASSPORT_LAB_FUSE_ROWS==="1"?"1":"0",
      PASSPORT_LAB_FAST_PARTIAL:mixed&&process.env.PASSPORT_LAB_FAST_PARTIAL==="1"?"1":"0",
      PASSPORT_LAB_BLOCKS:blocks?"1":"0",
      PASSPORT_LAB_OPAQUE_RGB:rgb?"1":"0",PASSPORT_LAB_TUNED:process.env.PASSPORT_LAB_TUNED==="1"?"1":"0",
      PASSPORT_LAB_GROUP:credits&&process.env.PASSPORT_LAB_GROUP==="1"?"1":"0",
      PASSPORT_LAB_SHAPES:credits&&process.env.PASSPORT_LAB_SHAPES==="1"?"1":"0",
      PASSPORT_LAB_PATHS:credits&&process.env.PASSPORT_LAB_PATHS==="1"?"1":"0",
      PASSPORT_LAB_DETAIL:credits&&process.env.PASSPORT_LAB_DETAIL==="1"?"1":"0",
      PASSPORT_LAB_PACKED:credits&&process.env.PASSPORT_LAB_PACKED==="1"?"1":"0",
      PASSPORT_LAB_SPARSE:credits&&process.env.PASSPORT_LAB_SPARSE==="1"?"1":"0",
      PASSPORT_LAB_CHROMA:credits&&process.env.PASSPORT_LAB_CHROMA==="1"?"1":"0",
      PASSPORT_LAB_BATCH_COPIES:credits&&process.env.PASSPORT_LAB_BATCH_COPIES==="1"?"1":"0",
      PASSPORT_LAB_PARTIAL_COPIES:credits&&process.env.PASSPORT_LAB_PARTIAL_COPIES==="1"?"1":"0",
      PASSPORT_LAB_CREDITS:credits?"1":"0",PASSPORT_LAB_PRIORITY:credits&&process.env.PASSPORT_LAB_PRIORITY==="1"?"1":"0",
      PASSPORT_LAB_FLOW:flow?"1":"0",PASSPORT_LAB_LEAN:process.env.PASSPORT_LAB_LEAN==="1"?"1":"0",
      PASSPORT_LAB_STAGES:trace?"1":"0",PASSPORT_LAB_COMPACT:compact?"1":"0",
      PASSPORT_LAB_REGIONS:regions?"1":"0",PASSPORT_LAB_PIPELINE:pipeline?"1":"0",
      PASSPORT_LAB_STABLE:regions&&process.env.PASSPORT_LAB_STABLE==="1"?"1":"0"}
  });
  let busy=false,credit=false,stopped=false,sequence=0;
  const ahead=process.env.PASSPORT_LAB_AHEAD==="1";
  let geometry:ReturnType<typeof shape>|undefined;
  const release:(()=>void)[]=[];
  const stop=()=>{
    if(stopped)return;
    stopped=true;
    if(api&&slot){api.close(slot);slot=undefined;}
    for(const fn of release)fn();
    child.stdin.end();
    child.stdout.resume();
    const t=setTimeout(()=>{if(child.exitCode===null)child.kill()},1500);
    t.unref();
    child.once("close",()=>clearTimeout(t));
  };
  function failed(){
    if(stopped)return;
    stop();
    fail();
  }
  child.once("error",failed);
  child.once("exit",failed);
  child.stdin.on("error",failed);
  child.stdout.on("error",failed);
  const history=trace?new TrialHistory(!!options.apple,process.env.PASSPORT_LAB_WIDE_RING==="1"?524288:131072):undefined;
  const adapt=flow&&process.env.PASSPORT_LAB_ADAPT==="1";
  let previousBlock=0,holdUntil=0;
  // Legacy one-session runners read the latest session after it closes.
  // Active tabs always write to their own history, even after reconnect.
  if(history)Object.assign(globalThis,{desktopLabTimes:history.rows,desktopLabTrace:history});
  meter(child.stderr,history,'worker');
  let incoming=0;
  const recovery=process.env.PASSPORT_LAB_CHART_RENEW==="1"&&flow&&!!options.apple;
  let notify:((serial:number)=>boolean)|undefined;
  let forward:((v:Input)=>boolean)|undefined;
  function input(v:Input){
    return !!(options.control&&!stopped&&forward&&validInput(v)&&forward(v));
  }
  let requested=0,attempts=0;
  // Accessible only from the trial controller in the main process. Reject
  // old canvases and outstanding decodes even with confirmed source changes.
  function renew(serial:number){
    if(!notify||stopped||!Number.isSafeInteger(serial)||serial<2||serial!==incoming||
       serial!==sequence||serial<=requested||attempts>=2||!history?.rows.get(serial)?.flushedTick)return false;
    if(!notify(serial))return false;
    requested=serial;attempts++;return true;
  }
  let grantTick=0,grantAfter=0;
  // Permit just one unsolicited snapshot after a paid display if new
  // updates pile up before the next renderer acknowledgement. No timer.
  const reserve=credits&&process.env.PASSPORT_LAB_RESERVE==="1";
  const late=reserve&&process.env.PASSPORT_LAB_LATE==="1";
  const guarded=reserve&&process.env.PASSPORT_LAB_GUARD==="1";
  const joint=guarded&&process.env.PASSPORT_LAB_JOINT==="1";
  let lastOutput=0;
  let mayReserve=false;
  // An already granted output must still reach the canvas to keep its
  // incremental baseline. Only speculative grants are gated on visibility.
  let visible=true;
  function setVisible(value:boolean){visible=value;}
  function tryReserve(){
    if(!visible||!reserve||!mayReserve||busy||credit||stopped||incoming-sequence<3)return;
    // A healthy UI normally acknowledges a delivery within one refresh.
    // Give it a chance to do so before spending the single reserve.
    if(late&&tick()-lastOutput<20000)return;
    if(guarded&&!history?.pendingLongEnough(sequence,incoming,tick(),joint?lastOutput:0))return;
    mayReserve=false;
    grant();
    if(history)history.pregrants++;
  }
  // Hiding a renderer acknowledgement is restricted to the synthetic source.
  // The producer continues to read and decode all packets while it is held.
  const holds=new Map<number,number>();
  if(credits&&process.env.PASSPORT_LAB_SOURCE==="apple-regions"&&process.env.PASSPORT_LAB_TEST_HOLD==="1"){
    let start=2;
    for(const n of [27,61,61,27,61,27,27,61]){
      holds.set(start,start+n);
      start+=n+2;
    }
  }
  // Offline matched-output comparison only. Hold credit up to each chosen
  // serial, then pause further writes until its pixels are posted. Decoding
  // can still overlap the previous renderer acknowledgement.
  const schedule=mixed&&handoff?process.env.PASSPORT_LAB_MIXED_POINTS:undefined;
  let blocked:Promise<void>|undefined,unblock:(()=>void)|undefined;
  if(schedule){
    check(probe&&mapped&&credits&&!reserve&&!ahead&&!adapt&&!postGrant);
    const points=schedule.split(",").map(Number);
    if(process.env.PASSPORT_LAB_LONG_REPLAY==="1"){
      // Synthetic ablation only. Never infer these stops from a live stream.
      check(points.length===25&&points[0]===1&&points.slice(1).every((n,j)=>
        n===76*(1+Math.floor(j/2))+j%2));
    }else check(points.length===49&&points[0]===1&&points.at(-1)===297);
    let prior=0;
    for(const n of points){
      check(Number.isSafeInteger(n)&&n>prior);
      holds.set(prior,n);
      prior=n;
    }
    release.push(()=>{blocked=undefined;unblock?.();});
  }
  let deferUntil=0;
  // In previews only count requests that find a fully assembled message.
  // The policy which moves a grant stays confined to the mixed fixture.
  const observe=preview&&handoff&&mapped&&process.env.PASSPORT_LAB_READY==="observe";
  const policy=observe?"observe":mixed&&handoff?process.env.PASSPORT_LAB_READY:undefined;
  if(observe)check(credits&&pipeline&&!reserve&&!ahead&&!adapt&&!postGrant);
  else if(policy)check((policy==="observe"||policy==="latest")&&probe&&mapped&&credits&&pipeline&&
    !schedule&&!reserve&&!ahead&&!adapt&&!postGrant&&process.env.PASSPORT_LAB_MIXED_DEPTH==="1"&&
    process.env.PASSPORT_LAB_MIXED_PREFETCH!=="1");
  let stagedAt=0,requestedAt=0;
  const feed:Feed={
    staged:policy?at=>{check(!stagedAt&&!requestedAt&&at>0);stagedAt=at;}:undefined,
    async start(w,h,half){
      check(!geometry&&!stopped);
      geometry=shape(w,h,half);
      const init=words(magic,w,h,half);
      if(hostSlot){
        check((trial&&fixture?w===1024&&h===512:w===5120&&h===2880)&&half===1);
        await send(child.stdin,Buffer.concat([init,Buffer.from(hostSlot,"ascii")]));
      }else if(api){
        const key=randomBytes(16).toString("hex");
        slot=api.create(key,geometry.width*geometry.height*4);
        await send(child.stdin,Buffer.concat([init,Buffer.from(key,"ascii")]));
      }else await send(child.stdin,init);
      if(!stopped)opened();
    },
    async update(b,assembledTick,tail){
      while(blocked)await blocked;
      const size=tail?tail.reduce((n,p)=>n+p.length,b.length):b.length;
      check(!stopped&&geometry&&b.length>=4&&size<=geometry.limit&&(!tail||hostSlot&&tail.length<=15));
      const count=b.readUInt32LE();
      check(count>=1&&count<=512);
      // A credit must never interleave with a rectangle header or body.
      const serial=++incoming;
      if(schedule){
        const target=holds.get(sequence);
        check(target&&serial<=target);
        if(serial===target)blocked=new Promise<void>(resolve=>{unblock=resolve;});
      }
      history?.record(serial,{input:Date.now(),...(flow?{inputTick:tick()}:{}),
        ...(assembledTick?{assembledTick,packetBytes:size}:{}),...(tail?{views:tail.length+1}:{})});
      const sent=send(child.stdin,b,tail);
      if(stagedAt){
        check(stagedAt===assembledTick);
        if(requestedAt){
          const wait=policy==="latest";
          if(wait){
            check(credit&&!busy);
            grant();
          }
          history?.record(serial,{readyRequest:requestedAt,readyGrant:grantTick,
            readyAfter:grantAfter,readyShift:Number(wait)});
        }
        stagedAt=requestedAt=0;
      }
      tryReserve();
      await sent;
      if(handoff)history?.record(serial,{sentTick:tick()});
      if(deferUntil&&incoming>=deferUntil){
        deferUntil=0;
        next();
      }
    }
  };
  async function output(){
    const read=reader(child.stdout);
    for(;;){
      const meter=probe?{first:0,wait:0,copy:0,chunks:0}:undefined;
      const hdr=await read(28,meter);
      const headerTick=probe?tick():0;
      if(stopped)return;
      check(geometry&&busy&&hdr.readUInt32LE()===magic);
      const next=hdr.readUInt32LE(4),width=hdr.readUInt32LE(8),height=hdr.readUInt32LE(12);
      const count=hdr.readUInt32LE(16),size=hdr.readUInt32LE(20),flags=hdr.readUInt32LE(24);
      const gap=flags&255,opaque=!!(flags&2048),indexed=!!(flags&8192),kind=(flags&~(2048|4096|8192))>>>8;
      check(!indexed||blocks&&!opaque&&size>=24&&size%4===0);
      check(!!(flags&4096)===mapped);
      check(!opaque||rgb);
      check(!kind||compact&&kind<=(regions?4:2));
      check(width===geometry.width&&height===geometry.height&&next>sequence);
      check(count<=512&&size<=width*height*4&&[4,8,16].includes(gap));
      const rect=await read(count*16);
      const boxes:Box[]=[];
      let bytes=0;
      for(let i=0;i<count*16;i+=16){
        const x=rect.readUInt32LE(i),y=rect.readUInt32LE(i+4),w=rect.readUInt32LE(i+8),h=rect.readUInt32LE(i+12);
        check(w&&h&&x+w<=width&&y+h<=height);
        boxes.push({x,y,w,h});
        bytes+=w*h*4;
      }
      check(bytes<=width*height*4);
      if(kind===1||kind===2||!sequence)check(count===1&&bytes===width*height*4);
      if(kind>=3)check(sequence>0&&count>0&&(kind===3||bytes>=32768));
      const delta=kind===2||kind===4,mask=delta?bytes/128:0;
      if(mapped&&opaque)check(stageHalf&&!delta);
      if(opaque)check(size>mask&&(size-mask)%12===0);
      let original=opaque?mask+(size-mask)/3*4:size;
      const validateLength=()=>{
        if(opaque||indexed)check(original>=1048576);
        if(delta)check(sequence>0&&bytes%512===0&&original>=mask&&original<bytes&&(original-mask)%16===0);
        else check(bytes===original);
      };
      if(!indexed)validateLength();
      const bodyTick=probe?tick():0;
      const bodyMeter=probe?{first:0,wait:0,copy:0,chunks:0}:undefined;
      let offset=0,slicePostUs=0,isolateUs=0;
      // Each IPC view must own exactly its bytes. Keep one final piece for
      // the usual ordered display message and never grant per piece.
      const own=(b:Buffer)=>{
        const start=probe?tick():0;
        const view=b.byteOffset===0&&b.buffer.byteLength===b.byteLength
          ?new Uint8Array(b.buffer):new Uint8Array(b);
        if(probe)isolateUs+=tick()-start;
        return view;
      };
      if(step&&part&&size>=1048576){
        while(size-offset>step){
          const bytes=await read(step,bodyMeter);
          if(stopped)return;
          const rgba=own(bytes),start=tick();
          part({sequence:next,offset,total:size,rgba});
          slicePostUs+=tick()-start;offset+=step;
        }
      }
      let body:Buffer;
      if(hostSlot){
        check(!offset&&!indexed);
        body=Buffer.alloc(0);
      }else if(api){
        if(stopped)return;
        check(slot&&offset===0);
        // The producer publishes before its header. Keep the grant busy
        // until the main process has a private copy of these exact bytes.
        if(bodyMeter)bodyMeter.first=tick();
        body=Buffer.from(api.read(slot,next,size));
        check(body.length===size);
        if(bodyMeter)bodyMeter.copy=tick()-bodyMeter.first;
      }else body=await read(size-offset,bodyMeter);
      if(indexed){
        original=body.readUInt32LE(0);
        const entries=body.readUInt32LE(4);
        const prefix=original%32;
        check(original%4===0&&entries>0&&entries<=Math.min((original-prefix)/64,32768)&&
          size===8+prefix+(original-prefix)/8+16*entries);
        validateLength();
      }
      history?.record(next,{...(hostSlot?{descriptorTick:tick()}:{output:Date.now(),...(flow?{outputTick:tick()}:{})}),prior:sequence,
        ...(credits?{grantTick,grantAfter}:{})});
      if(stopped)return;
      // Do not expose an unrelated slice of a pooled ArrayBuffer over IPC.
      const rgba=own(body);
      if(meter&&bodyMeter)history?.record(next,{firstTick:meter.first,headerTick,bodyTick,
        bodyFirstTick:bodyMeter.first||bodyTick,awaitUs:bodyMeter.wait,assembleUs:bodyMeter.copy,
        reads:bodyMeter.chunks,isolateUs,slicePostUs,parts:offset?offset/step:0,payloadBytes:size,
        codec:kind,originalBytes:original,opaque:Number(opaque),indexed:Number(indexed)});
      busy=false;
      sequence=next;
      const extra=!credit;
      credit=false;
      if(late||joint)lastOutput=tick();
      mayReserve=reserve&&!extra;
      tryReserve();
      // Overlap one large IPC copy with the next decode. A prefetch without a
      // fresh UI credit cannot generate another prefetch. A hidden canvas must
      // still apply the final in-flight patch to retain the correct base.
      if(visible&&(ahead||adapt)&&!extra&&size>=1048576){
        let allow=true;
        if(adapt){
          const now=tick(),sample=history?.rows.get(next);
          const age=now-(sample?.endTick??NaN);
          const blocked=sample?.blockedUs;
          if(blocked===undefined||!(age>=0&&age<65000))allow=false;
          if(blocked!==undefined){
            if(blocked-previousBlock>=2000)holdUntil=now+400000;
            previousBlock=blocked;
          }
          if(now<holdUntil)allow=false;
        }
        if(allow){grant();if(history)history.pregrants++;}
        else if(history)history.withheld++;
      }
      if(blocks&&!probe)history?.record(next,{indexed:Number(indexed),originalBytes:original,payloadBytes:size});
      pixels({sequence,width,height,boxes,rgba,gap,extra,kind,...(trial?{total:size}:probe?{probe:true,total:size,opaque,reuse,indexed}:
        indexed?{indexed:true}:{})});
      if(schedule){
        check(blocked&&unblock&&sequence===incoming);
        blocked=undefined;unblock();unblock=undefined;
      }
      // Allow at most one extra picture after IPC accepted the private
      // copy, and only if another complete input has already arrived.
      if(postGrant&&visible&&!extra&&size>=1048576&&incoming>sequence&&!stopped){
        grant();
        if(history)history.pregrants++;
      }
    }
  }
  function grant(){
    if(!geometry||busy||stopped)return;
    busy=true;
    if(credits){grantAfter=incoming;grantTick=tick();}
    void send(child.stdin,words(0x80000001)).catch(failed);
  }
  function next(){
    if(!geometry||credit||stopped)return;
    if(deferUntil)return;
    const until=holds.get(sequence);
    if(until&&incoming<until){deferUntil=until;return;}
    credit=true;
    if(stagedAt&&incoming>sequence){
      check(!busy&&!requestedAt);
      requestedAt=tick();
      // Withhold this single request only until the already complete
      // message is enqueued. Stop cancels the outstanding write as usual.
      if(policy==="latest")return;
    }
    grant();
  }
  void output().catch(failed);
  // Defer the start until caller has associated the worker with its window.
  void Promise.resolve().then(async()=>{
    if(stopped)return;
    if(options.apple)await appleFeed(root,options.apple,feed,release,failed,helperCount,finished,history,
      recovery?fn=>{notify=fn}:undefined,options.control?fn=>{forward=fn}:undefined);
    else await loopback(options.port!,feed,release,failed);
  }).catch(failed);
  return {child,next,stop,history,renew,setVisible,input};
}

// The helper owns the pinned encrypted connection and local credential UI.
// Only framed binary pixels and codec bodies go through its stdout pipe.
async function appleFeed(root:string,args:string[],feed:Feed,release:(()=>void)[],failed:()=>void,
    helperCount:(n:number)=>void,finished:()=>void,history:TrialHistory|undefined,
    enable?: (fn:(serial:number)=>boolean)=>void,control?:(fn:(v:Input)=>boolean)=>void){
  check(process.platform==="win32");
  if(control)check(!!enable&&args[0]==="-Address"&&process.env.PASSPORT_LAB_SOURCE==="apple-preview"&&
    process.env.PASSPORT_LAB_MANUAL==="1"&&process.env.PASSPORT_LAB_CONTROL_OFFER==="1");
  const location="Passport-Desktop-Lab-20261221/live-43/offline-74/apple-feed.ps1";
  const local=path.resolve(root,"../../../",location);
  const script=existsSync(local)?local:path.resolve(root,"../../../../",location);
  const pwsh=path.join(process.env.ProgramFiles!,"PowerShell","7","pwsh.exe");
  const helper:ChildProcessWithoutNullStreams=spawn(pwsh,["-NoProfile","-NonInteractive","-File",script,...args],{
    windowsHide:true,stdio:"pipe",cwd:root,env:{...process.env,PASSPORT_LAB_INPUT:control?"1":"0",POWERSHELL_TELEMETRY_OPTOUT:"1"}
  });
  release.push(()=>{
    if(helper.exitCode!==null)return;
    if(!control){helper.kill();return;}
    // EOF gives the sole RFB writer time to release outstanding inputs.
    helper.stdin.end();helper.stdout.resume();
    const timer=setTimeout(()=>{if(helper.exitCode===null)helper.kill()},1250);
    timer.unref();helper.once("close",()=>clearTimeout(timer));
  });
  if(history)history.helperPid=helper.pid;
  helperCount(1);
  const ended=new Promise<number|null>(done=>helper.once("exit",done));
  helper.once("close",()=>helperCount(-1));
  helper.once("error",failed);
  helper.stdin.on("error",failed);
  if(enable){
    control?.(v=>{
      if(helper.stdin.destroyed||!helper.stdin.writable||helper.stdin.writableLength>12*256)return false;
      const note=Buffer.alloc(12);
      v.forEach((n,i)=>note.writeInt32LE(n,4*i));
      helper.stdin.write(note);
      return true;
    });
    enable(serial=>{
        if(helper.stdin.destroyed||!helper.stdin.writable)return false;
      const note=Buffer.alloc(12);
      note.writeInt32LE(serial);note.writeBigInt64LE(BigInt(Date.now()),4);
      helper.stdin.write(note);
        return true;
    });
  }else helper.stdin.end();
  helper.stdout.on("error",failed);
  meter(helper.stderr,history,'helper');
  const read=reader(helper.stdout);
  const head=await read(16);
  check(head.readUInt32LE()===magic);
  const w=head.readUInt32LE(4),h=head.readUInt32LE(8),half=head.readUInt32LE(12);
  const {limit}=shape(w,h,half);
  await feed.start(w,h,half);
  // The two-write variant is confined to the short synthetic fixture.
  // A write contains all rectangles, so requests never split a message.
  const depth=mixed&&handoff?process.env.PASSPORT_LAB_MIXED_DEPTH:undefined;
  if(depth==="2"){
    const pending:Promise<void>[]=[];
    for(;;){
      const length=(await read(4)).readUInt32LE();
      if(!length){
        await Promise.all(pending);
        check(await ended===0);
        finished();
        return;
      }
      check(length>=4&&length<=Math.min(limit,1048576));
      const packet=await read(length),ready=tick();
      if(pending.length===2)await pending.shift();
      const sent=feed.update(packet,ready);
      void sent.catch(failed);
      pending.push(sent);
    }
  }
  // One complete native write and at most one additional small message.
  // A failed write must also interrupt a blocked read from the helper.
  let prior:Promise<void>|undefined;
  const gather=mixed&&handoff&&process.env.PASSPORT_LAB_DEDICATED==="1"&&process.env.PASSPORT_LAB_VIEWS==="1";
  if(gather)check(depth==="1"&&pipeline&&process.env.PASSPORT_LAB_LONG_REPLAY==="1");
  const windowBytes=mixed&&handoff&&process.env.PASSPORT_LAB_MIXED_PREFETCH==="1"?2097152:1048576;
  for(;;){
    const length=(await read(4)).readUInt32LE();
    if(prior&&(!length||length>windowBytes)){await prior;prior=undefined;}
    if(length===0){
      check(await ended===0);
      finished();
      return;
    }
    check(length>=4&&length<=limit);
    const tail=gather?[] as Buffer[]:undefined;
    const packet=await read(length,undefined,tail);
    if(tail)check(tail.reduce((n,b)=>n+b.length,packet.length)===length);
    const ready=handoff?tick():0;
    if(prior)feed.staged?.(ready);
    if(prior)await prior;
    if(pipeline&&depth!=="0"){
      prior=feed.update(packet,ready,tail);
      void prior.catch(failed);
    }else await feed.update(packet,ready);
  }
}

// This endpoint is solely for a disposable RFB 3.8 fixture on 127.0.0.1.
// It cannot be pointed at a LAN server and never sends input or clipboard data.
async function loopback(port:number,feed:Feed,release:(()=>void)[],failed:()=>void){
  check(Number.isInteger(port)&&port>=1024&&port<=65535);
  const sock=createConnection({host:"127.0.0.1",port});
  const inflate=createInflate();
  release.push(()=>{sock.destroy();inflate.destroy()});
  sock.on("error",failed);
  sock.setNoDelay(true);
  sock.setTimeout(12000,failed);
  const read=reader(sock);
  const write=(hex:string)=>send(sock,Buffer.from(hex,"hex"));
  const version=Buffer.from("RFB 003.008\n");
  check((await read(12)).equals(version));
  await send(sock,version);
  check((await read(2)).equals(Buffer.from([1,1])));
  await write("01");
  check((await read(4)).readUInt32BE()===0);
  await write("01");
  const init=await read(24);
  const width=init.readUInt16BE(),height=init.readUInt16BE(2),size=init.readUInt32BE(20);
  check(size===11&&(await read(size)).toString()==="PassportLab");
  const half=width>=3840?1:0,{limit}=shape(width,height,half);
  const request=Buffer.alloc(10);
  request[0]=3;request.writeUInt16BE(width,6);request.writeUInt16BE(height,8);
  await write("000000002018000100ff00ff00ff100800000000");
  await write("02000003000003f30000000600000000");
  await send(sock,request);
  request[1]=1;
  await feed.start(width,height,half);
  sock.setTimeout(0);
  let dest:Buffer|undefined,used=0;
  let rejectCurrent:((e:Error)=>void)|undefined;
  inflate.on("error",e=>{rejectCurrent?.(e);failed()});
  inflate.on("data",(buf:Buffer)=>{
    if(!dest||used+buf.length>dest.length){inflate.destroy(Error("zlib size"));return;}
    used+=buf.copy(dest,used);
  });
  for(;;){
    const header=await read(4);
    const count=header.readUInt16BE(2);
    check(header[0]===0&&count>0&&count<=512);
    const chunks:Buffer[]=[words(count)];
    let total=4,area=0;
    for(let i=0;i<count;i++){
      const rect=await read(12);
      const x=rect.readUInt16BE(),y=rect.readUInt16BE(2),w=rect.readUInt16BE(4),h=rect.readUInt16BE(6);
      const enc=rect.readUInt32BE(8);
      check(x+w<=width&&y+h<=height&&(enc===0||enc===6||enc===1011));
      check((w&&h||enc===1011)&&(area+=w*h)<=2*width*height);
      const n=enc===0?w*h*4:(await read(4)).readUInt32BE();
      check(n>0&&n<=(enc===1011?32*1024**2:Math.ceil(w*h*4*1.01)+65536));
      const len=enc===1011?n:w*h*4;
      check((total+=24+len)<=limit);
      let block=await read(n);
      if(enc===6){
        used=0;dest=Buffer.allocUnsafeSlow(len);
        await new Promise<void>((ok,no)=>{
          rejectCurrent=no;
          inflate.write(block);
          inflate.flush(constants.Z_SYNC_FLUSH,()=>{rejectCurrent=undefined;ok()});
        });
        check(used===len);
        block=dest;dest=undefined;
      }
      chunks.push(words(x,y,w,h,enc===1011?1011:0,len),block);
    }
    await feed.update(Buffer.concat(chunks,total));
    await send(sock,request);
  }
}
