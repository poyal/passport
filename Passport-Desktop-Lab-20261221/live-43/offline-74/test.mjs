// Run against the real receiver binary. Only synthetic frames are accepted.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {resolve} from 'node:path';

const exe=resolve(process.argv[2]),magic=0x34375250;
const hex=s=>Buffer.from(s,'hex');
const mvs=[hex('000f1900000958368001ca56d0'),hex('010e1340a9436bb398'),hex('010e13405286d76730')];
const bgr=(r,g,b)=>Buffer.from([b,g,r,0]);
function words(...args){
  const b=Buffer.alloc(args.length*4);
  args.forEach((x,i)=>b.writeUInt32LE(x,i*4));
  return b;
}
const rect=(x,y,w,h,b,enc=0)=>Buffer.concat([words(x,y,w,h,enc,b.length),b]);
const update=(...boxes)=>Buffer.concat([words(boxes.length),...boxes]);
const full=(w,h,r,g,b)=>rect(0,0,w,h,Buffer.alloc(w*h*4,bgr(r,g,b)));
const cut=words(0x80000001);
const initial=words(magic,321,181,0);

function child(){
  const p=spawn(exe,[],{windowsHide:true,stdio:'pipe'});
  p.stdin.on('error',()=>{});
  const errors=[];
  p.stderr.on('data',b=>errors.push(b));
  const closed=once(p,'close');
  const timer=setTimeout(()=>p.kill(),30000);
  p.once('close',()=>clearTimeout(timer));
  async function done(code){
    const [exit,signal]=await closed;
    assert.equal(signal,null);
    assert.equal(exit,code);
    assert.equal(errors.length,0);
  }
  return {p,done};
}
async function run(w,h,half,body){
  const {p,done}=child();
  const width=Math.ceil(w/(half+1)),height=Math.ceil(h/(half+1));
  const canvas=Buffer.alloc(width*height*4);
  const pix=(x,y)=>[...canvas.subarray((y*width+x)*4,(y*width+x+1)*4)];
  const write=msg=>new Promise((ok,no)=>p.stdin.write(msg,e=>e?no(e):ok()));
  const it=p.stdout[Symbol.asyncIterator]();
  let chunk=Buffer.alloc(0);
  async function read(n){
    const b=Buffer.allocUnsafe(n);
    let used=0;
    while(used<n){
      if(!chunk.length){
        const next=await it.next();assert.equal(next.done,false);
        chunk=next.value;
      }
      const len=chunk.copy(b,used);
      used+=len;chunk=chunk.subarray(len);
    }
    return b;
  }
  let last=0;
  async function take(sequence){
    await write(cut);
    const header=await read(28);
    const [tag,seq,sw,sh,count,size,gap]=Array.from({length:7},(_,i)=>header.readUInt32LE(4*i));
    assert.deepEqual([tag,sw,sh],[magic,width,height]);
    if(typeof sequence==='function')sequence(seq);
    else assert.equal(seq,sequence);
    assert(seq>last&&count<=512&&size<=canvas.length&&[4,8,16].includes(gap));
    last=seq;
    const table=await read(count*16),data=await read(size);
    let pos=0;
    for(let i=0;i<count;i++){
      const [x,y,rw,rh]=Array.from({length:4},(_,j)=>table.readUInt32LE(16*i+4*j));
      assert(rw&&rh&&x+rw<=width&&y+rh<=height);
      for(let line=y;line<y+rh;line++){
        const at=(line*width+x)*4;
        assert.equal(data.copy(canvas,at,pos,pos+rw*4),rw*4);
        pos+=rw*4;
      }
    }
    assert.equal(pos,size);
    return {size,count,gap};
  }
  try{
    await write(words(magic,w,h,half));
    const result=await body({write,take,pix,canvas,width,height,quiet:()=>assert(!chunk.length&&!p.stdout.readableLength)});
    p.stdin.end();
    await done(0);
    return result;
  }finally{if(p.exitCode===null)p.kill();}
}

async function edges(half){
  const w=321,h=181;
  return run(w,h,half,async({write,take,pix,canvas,width,height,quiet})=>{
    const start=update(full(w,h,41,42,43),rect(0,0,16,8,mvs[0],1011));
    await write(start.subarray(0,2));
    await delay(8);
    await write(start.subarray(2,29));
    await write(start.subarray(29));
    assert.deepEqual(await take(1),{size:canvas.length,count:1,gap:16});
    assert.deepEqual(pix(0,0),[148,148,148,255]);
    assert.deepEqual(pix(width-1,height-1),[41,42,43,255]);
    const n=241;
    for(let i=1;i<=n;i++){
      await write(update(rect(0,0,16,8,mvs[i%2?1:2],1011),rect(w-1,h-1,1,1,bgr(91,i,30))));
    }
    await delay(75);quiet();
    const sparse=await take(n+1);
    assert.equal(sparse.count,2);
    assert(sparse.size<canvas.length/20);
    assert.deepEqual(pix(0,0),[151,147,148,255]);
    assert.deepEqual(pix(width-1,height-1),[91,n,30,255]);
    assert.deepEqual(pix(width>>1,height>>1),[41,42,43,255]);
    await write(update(rect(w-1,h-1,1,1,bgr(91,n,30))));
    assert.deepEqual(await take(n+2),{size:0,count:0,gap:4});
    await write(update(rect(128,64,64,32,Buffer.alloc(64*32*4,31))));
    const band=await take(n+3);
    assert.equal(band.gap,8);
    assert.deepEqual(pix(128/(1+half),64/(1+half)),[31,31,31,255]);
    await write(update(full(w,h,31,32,33)));
    assert.deepEqual(await take(n+4),{size:canvas.length,count:1,gap:16});
    assert(canvas.equals(Buffer.alloc(canvas.length,Buffer.from([31,32,33,255]))));
    return {half,hidden:n,merged:n-1,full:canvas.length,sparse:sparse.size,duplicate:0,cadence:[4,8,16]};
  });
}
async function fragmented(){
  // 600 isolated cells are deliberately over the 512-rectangle output cap.
  const w=1280,h=960;
  return run(w,h,0,async({write,take,canvas})=>{
    await write(update(full(w,h,1,2,3)));await take(1);
    const wanted=Buffer.from(canvas);
    let group=[],n=1;
    for(let y=0;y<h;y+=32)for(let x=(y%64?32:0);x<w;x+=64){
      group.push(rect(x,y,1,1,bgr(9,8,7)));
      wanted.set([9,8,7,255],4*(y*w+x));
      if(group.length===300){await write(update(...group));n++;group=[];}
    }
    assert.equal(group.length,0);
    const out=await take(n);
    assert.equal(out.count,1);assert.equal(out.size,canvas.length);
    assert(canvas.equals(wanted));
    return {cells:600,output:out.count,identical:true};
  });
}
async function invalid(){
  const r=rect(0,0,1,1,bgr(1,2,3));
  const bad=[
    [words(0,321,181,0)],[words(magic,5121,2880,0)],[words(magic,321,0,0)],[words(magic,1,1,2)],
    [initial,words(0)],[initial,words(513)],[initial,cut,cut],[initial,hex('0102')],
    [initial,words(1,0,0,1,1,0,4),hex('01')],[initial,words(1,0,0,1,1,0,8)],
    [initial,words(1,0,0,1,1,1011,33554433)],[initial,words(1,0,0,1,1,6,1)],
    [initial,cut,update(r,rect(321,0,1,1,bgr(4,5,6)))],
    [initial,cut,update(r,rect(0,0,16,8,hex('00'),1011))],
    [initial,cut,update(r,rect(0,0,0,0,hex('02'),1011))],
    [initial,cut,update(r,rect(0,0,16,8,hex('03'),1011))]
  ];
  for(const packets of bad){
    const {p,done}=child();
    let bytes=0;
    p.stdout.on('data',b=>bytes+=b.length);
    p.stdin.end(Buffer.concat(packets));
    await done(2);
    assert.equal(bytes,0);
  }
  return bad.length;
}
const latency=xs=>{
  const sorted=xs.toSorted((a,b)=>a-b);
  const pct=p=>Number(sorted[Math.ceil(p*sorted.length)-1].toFixed(2));
  return {n:xs.length,p50Ms:pct(0.5),p95Ms:pct(0.95),maxMs:pct(1)};
};
async function fixture(path){
  const data=await readFile(path);
  const w=data.readUInt32LE(),h=data.readUInt32LE(4);
  assert.equal(w,5120);assert.equal(h,2880);
  let pos=8;
  const packets=Array.from({length:3},()=>{
    const n=data.readUInt32LE(pos);pos+=4;
    const b=data.subarray(pos,pos+n);pos+=n;
    return update(rect(0,0,w,h,b,1011));
  });
  assert.equal(pos,data.length);
  return {w,h,packets};
}
async function measure(path){
  const {w,h,packets}=await fixture(path);
  return run(w,h,1,async({write,take,canvas,pix,width,height})=>{
    let seq=0;
    const cycle=async k=>{
      const start=performance.now();
      await write(packets[k]);
      const info=await take(++seq);
      return {ms:performance.now()-start,...info};
    };
    const refs=[];
    for(let k=0;k<3;k++){await cycle(k);refs.push(Buffer.from(canvas));}
    const samples=[],edges=[];
    let bytes=0;
    for(let i=0;i<60;i++){
      const item=await cycle(i%3);
      assert(canvas.equals(refs[i%3]));
      samples.push(item.ms);bytes+=item.size;
    }
    let sparse=0;
    for(let i=0;i<60;i++){
      const start=performance.now();
      await write(update(rect(w-2,h-2,2,2,Buffer.alloc(16,bgr(i,17,59)))));
      const item=await take(++seq);
      edges.push(performance.now()-start);
      assert.deepEqual(pix(width-1,height-1),[i,17,59,255]);
      sparse+=item.size;
    }
    const start=performance.now();
    for(let k=0;k<30;k++)await write(packets[k%3]);
    const final=await take(seq+=30);
    const ms=Number((performance.now()-start).toFixed(2));
    assert(canvas.equals(refs[2]));
    return {width:w,height:h,outputWidth:width,outputHeight:height,
      mixed:{...latency(samples),bytes},corner:{...latency(edges),bytes:sparse},
      burst:{updates:30,draws:1,bytes:final.size,elapsedMs:ms},fullBytes:canvas.length};
  });
}
async function paced(path,hz){
  const {w,h,packets}=await fixture(path);
  const total=90;
  return run(w,h,1,async({write,take,canvas})=>{
    const refs=[];
    for(let i=0;i<3;i++){
      await write(packets[i]);await take(i+1);
      refs.push(Buffer.from(canvas));
    }
    assert(refs.every((ref,i)=>!ref.equals(refs[(i+1)%3])));
    const start=performance.now()+75;
    const t=i=>start+(i-1)*1000/hz;
    const waits=[],endToEnd=[],fromWrite=[],sent=[0];
    let last=0,bytes=0,maxJump=0;
    async function produce(){
      for(let i=1;i<=total;i++){
        const wait=t(i)-performance.now();
        if(wait>0)await delay(Math.ceil(wait));
        sent.push(performance.now());
        waits.push(sent[i]-t(i));
        await write(packets[(i-1)%3]);
      }
    }
    async function consume(){
      while(last<total){
        let id;
        const info=await take(seq=>{id=seq-3;});
        const shown=performance.now();
        assert(id>last&&id<=total&&sent[id]);
        assert(canvas.equals(refs[(id-1)%3]));
        endToEnd.push(shown-t(id));
        fromWrite.push(shown-sent[id]);
        maxJump=Math.max(maxJump,id-last);
        last=id;
        bytes+=info.size;
      }
    }
    await Promise.all([produce(),consume()]);
    assert.equal(last,total);
    return {hz,total,last,delivered:endToEnd.length,merged:total-endToEnd.length,maxJump,bytes,
      fromScheduled:latency(endToEnd),fromWrite:latency(fromWrite),writeDrift:latency(waits),
      finalMs:Number(endToEnd.at(-1).toFixed(2))};
  });
}
if(process.argv[4]==='--paced'){
  for(const hz of [10,15,30])console.log(JSON.stringify(await paced(process.argv[3],hz)));
}else{
  const report={odd:[await edges(0),await edges(1)],fallback:await fragmented(),rejected:await invalid()};
  if(process.argv[3])report.pipe=await measure(process.argv[3]);
  console.log(JSON.stringify(report));
}
