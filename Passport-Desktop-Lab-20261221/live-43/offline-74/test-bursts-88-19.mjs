// Only the order of update classes is retained. Generate new DCT payloads.
// This is an offline codec test, without a socket, screen or application.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {make,pack} from '../offline-63/patterns.mjs';
import {windowFor,schedule,order} from './bursts-88-19.mjs';
const w=5120,h=2880,tag=0x34375250;
function words(...xs){
  const b=Buffer.alloc(4*xs.length);
  xs.forEach((v,i)=>b.writeUInt32LE(v,i*4));
  return b;
}
function frame(data,x=w,y=h){
  return Buffer.concat([words(1,0,0,x,y,1011,data.length),data]);
}
// Refine one ninth of the moving tiles, rotating the subset on each pass.
// A last coefficient index of 0 and zero DC steps work on any DCT baseline.
function partial(offset){
  const codes=Array(9).fill('00');
  codes[offset]='0100000000';
  const n=w*h/64;
  assert.equal(n%9,0);
  // A complete nine-pass refinement discards all texture AC. Preserve
  // nine rows of baseline tiles so independent checkpoints stay distinct.
  const keep=w/8*9;
  const bits='00'.repeat(keep)+codes.join('').repeat((n-keep)/9);
  return frame(Buffer.concat([Buffer.from([1,0,0]),pack(bits+'011011010111011001110011')]));
}

const exe=resolve(process.argv[2]);
const light=process.argv[3]==='--overlap-light';
const overlap=light||process.argv[3]==='--overlap';
assert.deepEqual(process.argv.slice(3),light?['--overlap-light']:overlap?['--overlap']:[]);
assert.match(exe,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f0-9]{8}[/\\]bin[/\\]receiver\.exe$/);
const textures=Array.from({length:5},(_,k)=>frame(make('texture',w,h,8919+k)));
const patches=Array.from({length:9},(_,k)=>partial(k));
async function run(marker,cap){
  const {prefix,seq,groups}=windowFor(marker);
  const kinds=prefix.concat(seq),stop=schedule(groups,cap);
  const env={SystemRoot:process.env.SystemRoot};
  for(const key of ['STAGES','TUNED','LEAN','SHAPES','PARTIAL_COPIES','PIPELINE','CREDITS'])
    env['PASSPORT_LAB_'+key]='1';
  const p=spawn(exe,[],{env,windowsHide:true,stdio:'pipe'});
  const close=once(p,'close'),timeout=setTimeout(()=>p.kill(),30000);
  const times=[],types=[],errors=[];
  let enabled=false;
  p.stdin.on('error',()=>{});
  createInterface({input:p.stderr}).on('line',line=>{
    if(line==='partialCopies 1')enabled=true;
    const [key,id,...vals]=line.split(' ');
    if(key==='submit'){
      if(+id!==times.length+1)errors.push('serial');
      times.push(+vals[4]);
    }
    if(key==='shapes'){
      const [a,b,c,d,e,g]=vals.map(Number);
      if(+id!==types.length+1||a+c!==1||b+d+e+g!==0)errors.push('shape');
      types.push(c?'P':'L');
    }
  });
  const it=p.stdout[Symbol.asyncIterator]();
  let pending=Buffer.alloc(0);
  async function read(n){
    const out=Buffer.allocUnsafe(n);
    for(let i=0;i<n;){
      if(!pending.length){const r=await it.next();assert(!r.done);pending=r.value;}
      const len=pending.copy(out,i);pending=pending.subarray(len);i+=len;
    }
    return out;
  }
  async function write(b){
    await new Promise((ok,fail)=>p.stdin.write(b,err=>err?fail(err):ok()));
  }
  const canvas=Buffer.alloc(w*h);
  try{
    await write(words(tag,w,h,1));

    let large=0,patch=0,last=0;
    const packets=kinds.map(kind=>kind==='L'?textures[large++%textures.length]:patches[patch++%patches.length]);
    async function sendGroup(from,to){
      for(let n=from;n<to;n++)await write(packets[n]);
    }
    const out=[];
    const ends=[0,...stop];
    let start=performance.now(),pendingInput;
    for(const [j,serial] of ends.entries()){
      const from=j?ends[j-1]+prefix.length:0,to=serial+prefix.length;
      if(pendingInput)await pendingInput;
      else await sendGroup(from,to);
      pendingInput=undefined;
      await write(words(0x80000001));
      const hdr=await read(28);
      const [magic,reported,width,height,n,size,flags]=Array.from({length:7},(_,j)=>hdr.readUInt32LE(4*j));
      assert.deepEqual([magic,reported,width,height],[tag,to,w/2,h/2]);
      assert(n<=512&&size<=canvas.length&&!(flags>>>8));
      // The worker has sealed its current output. Feed at most one following
      // group. No second output request is issued until the first is read.
      if(cap===-1&&serial&&j+1<ends.length){
        pendingInput=sendGroup(to,ends[j+1]+prefix.length);
        pendingInput.catch(()=>{});
      }
      const rects=await read(16*n),body=await read(size);
      let pos=0;
      for(let k=0;k<n;k++){
        const [x,y,rw,rh]=Array.from({length:4},(_,j)=>rects.readUInt32LE(k*16+j*4));
        assert(x+rw<=width&&y+rh<=height);
        for(let j=0;j<rh;j++){
          assert.equal(body.copy(canvas,4*((y+j)*width+x),pos,pos+rw*4),rw*4);
          pos+=rw*4;
        }
      }
      assert.equal(pos,size);

      const receivedAt=performance.now();
      const digest=!light||serial===seq.length?createHash('sha256').update(canvas).digest('hex'):null;
      const us=Math.round(1000*((overlap&&!light?performance.now():receivedAt)-start));
      if(serial)out.push([serial,us,size,digest,serial-last]);
      // In light mode, only verify the final canvas after the timed section.
      // --overlap includes checksum work in both sets of timings.
      last=serial;start=performance.now();
    }
    p.stdin.end();
    assert.deepEqual(await close,[0,null]);
    assert.deepEqual(types,kinds);
    assert.deepEqual(errors,[]);
    assert(enabled&&times.length===kinds.length&&times.every(n=>Number.isSafeInteger(n)&&n>=0));
    assert.deepEqual(out.map(a=>a[0]),stop);
    return {marker,cap,out,times:times.slice(prefix.length)};
  }finally{
    clearTimeout(timeout);canvas.fill(0);
    if(p.exitCode===null&&p.signalCode===null)p.kill();
    await close;
  }
}
// Alternate order to avoid tying one condition to the warmed-up receiver.
for(const [i,cap] of (overlap?[0,-1,-1,0,-1,0,0,-1]:order).entries()){
  for(const marker of i%2?[44,28]:[28,44]){
    const result=await run(marker,cap);
    console.log('sample='+JSON.stringify(result));
  }
}
