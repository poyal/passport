import {spawn, type ChildProcessWithoutNullStreams} from "node:child_process";
import type {Readable, Writable} from "node:stream";
import {createConnection} from "node:net";
import {createInterface} from "node:readline";
import {createInflate, constants} from "node:zlib";
import path from "node:path";
import {TrialHistory} from "./history";

const magic=0x34375250;
const trace=process.env.PASSPORT_LAB_STAGES==="1";
const compact=process.env.PASSPORT_LAB_COMPACT==="1";
const regions=compact&&process.env.PASSPORT_LAB_REGIONS==="1";
const pipeline=process.env.PASSPORT_LAB_PIPELINE==="1";
const flow=trace&&process.env.PASSPORT_LAB_FLOW==="1";
const credits=flow&&process.env.PASSPORT_LAB_CREDITS==="1";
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
// One reader with at most one pending read. The stream pauses when downstream
// writes block. No concatenation of an ever-growing sequence of chunks.
function reader(source:Readable){
  const it=source[Symbol.asyncIterator]();
  let chunk=Buffer.alloc(0) as Buffer;
  return async(size:number)=>{
    check(Number.isInteger(size)&&size>=0&&size<=62*1024**2);
    if(chunk.length>=size){
      const part=chunk.subarray(0,size);
      chunk=chunk.subarray(size);
      return part;
    }
    const b=Buffer.allocUnsafeSlow(size);
    let n=chunk.copy(b);
    while(n<size){
      const next=await it.next();
      check(!next.done&&Buffer.isBuffer(next.value));
      chunk=next.value;
      const used=chunk.copy(b,n);
      n+=used;
      chunk=chunk.subarray(used);
    }
    return b;
  };
}
function send(dest:Writable,b:Buffer){
  return new Promise<void>((resolve,reject)=>dest.write(b,(e)=>e?reject(e):resolve()));
}
function shape(w:number,h:number,half:number){
  check(w>0&&h>0&&w<=5120&&h<=2880&&(half===0||half===1));
  return {width:Math.ceil(w/(1+half)),height:Math.ceil(h/(1+half)),limit:w*h*4+1048576+512*24+4};
}
type Feed={start:(w:number,h:number,half:number)=>Promise<void>,update:(b:Buffer)=>Promise<void>};
type Box={x:number,y:number,w:number,h:number};
type Patch={sequence:number,width:number,height:number,boxes:Box[],rgba:Uint8Array,gap:number,extra:boolean,kind:number};
type Options={port?:number,apple?:string[]};
export function receive(root:string,options:Options,opened:()=>void,pixels:(p:Patch)=>void,
    fail:()=>void,helperCount:(n:number)=>void,finished:()=>void){
  const child=spawn(path.join(root,"bin","receiver"),[],{
    windowsHide:true,stdio:"pipe",cwd:root,env:{SystemRoot:process.env.SystemRoot,
      PASSPORT_LAB_TUNED:process.env.PASSPORT_LAB_TUNED==="1"?"1":"0",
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
  let deferUntil=0;
  const feed:Feed={
    async start(w,h,half){
      check(!geometry&&!stopped);
      geometry=shape(w,h,half);
      await send(child.stdin,words(magic,w,h,half));
      if(!stopped)opened();
    },
    async update(b){
      check(!stopped&&geometry&&b.length>=4&&b.length<=geometry.limit);
      const count=b.readUInt32LE();
      check(count>=1&&count<=512);
      // A credit must never interleave with a rectangle header or body.
      history?.record(++incoming,{input:Date.now(),...(flow?{inputTick:tick()}:{})});
      const sent=send(child.stdin,b);
      tryReserve();
      await sent;
      if(deferUntil&&incoming>=deferUntil){
        deferUntil=0;
        next();
      }
    }
  };
  async function output(){
    const read=reader(child.stdout);
    for(;;){
      const hdr=await read(28);
      if(stopped)return;
      check(geometry&&busy&&hdr.readUInt32LE()===magic);
      const next=hdr.readUInt32LE(4),width=hdr.readUInt32LE(8),height=hdr.readUInt32LE(12);
      const count=hdr.readUInt32LE(16),size=hdr.readUInt32LE(20),flags=hdr.readUInt32LE(24);
      const gap=flags&255,kind=flags>>>8;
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
      if(kind===2||kind===4)check(sequence>0&&bytes%512===0&&size>=bytes/128&&size<bytes&&(size-bytes/128)%16===0);
      else check(bytes===size);
      const body=await read(size);
      history?.record(next,{output:Date.now(),...(flow?{outputTick:tick()}:{}),prior:sequence,
        ...(credits?{grantTick,grantAfter}:{})});
      if(stopped)return;
      // Do not expose an unrelated slice of a pooled ArrayBuffer over IPC.
      const rgba=body.byteOffset===0&&body.buffer.byteLength===size
        ?new Uint8Array(body.buffer):new Uint8Array(body);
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
      pixels({sequence,width,height,boxes,rgba,gap,extra,kind});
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
    grant();
  }
  void output().catch(failed);
  // Defer the start until caller has associated the worker with its window.
  void Promise.resolve().then(async()=>{
    if(stopped)return;
    if(options.apple)await appleFeed(root,options.apple,feed,release,failed,helperCount,finished,history,
      recovery?fn=>{notify=fn}:undefined);
    else await loopback(options.port!,feed,release,failed);
  }).catch(failed);
  return {child,next,stop,history,renew,setVisible};
}

// The helper owns the pinned encrypted connection and local credential UI.
// Only framed binary pixels and codec bodies go through its stdout pipe.
async function appleFeed(root:string,args:string[],feed:Feed,release:(()=>void)[],failed:()=>void,
    helperCount:(n:number)=>void,finished:()=>void,history:TrialHistory|undefined,
    enable?: (fn:(serial:number)=>boolean)=>void){
  check(process.platform==="win32");
  const script=path.resolve(root,"../../../../Passport-Desktop-Lab-20261221/live-43/offline-74/apple-feed.ps1");
  const pwsh=path.join(process.env.ProgramFiles!,"PowerShell","7","pwsh.exe");
  const helper:ChildProcessWithoutNullStreams=spawn(pwsh,["-NoProfile","-NonInteractive","-File",script,...args],{
    windowsHide:true,stdio:"pipe",cwd:root,env:{...process.env,POWERSHELL_TELEMETRY_OPTOUT:"1"}
  });
  release.push(()=>{if(helper.exitCode===null)helper.kill()});
  if(history)history.helperPid=helper.pid;
  helperCount(1);
  const ended=new Promise<number|null>(done=>helper.once("exit",done));
  helper.once("close",()=>helperCount(-1));
  helper.once("error",failed);
  helper.stdin.on("error",failed);
  if(enable){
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
  // One complete native write and at most one additional small message.
  // A failed write must also interrupt a blocked read from the helper.
  let prior:Promise<void>|undefined;
  for(;;){
    const length=(await read(4)).readUInt32LE();
    if(prior&&(!length||length>1048576)){await prior;prior=undefined;}
    if(length===0){
      check(await ended===0);
      finished();
      return;
    }
    check(length>=4&&length<=limit);
    const packet=await read(length);
    if(prior)await prior;
    if(pipeline){
      prior=feed.update(packet);
      void prior.catch(failed);
    }else await feed.update(packet);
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
