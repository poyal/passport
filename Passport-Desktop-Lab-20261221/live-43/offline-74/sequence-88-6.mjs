// Only the order of update classes is retained. Generate new DCT payloads.
// This is an offline codec test, without a socket, screen or application.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {make,pack} from '../offline-63/patterns.mjs';
import {phase} from '../offline-61/replay.mjs';

const [live]=JSON.parse(await readFile(new URL('live-88-6.json',import.meta.url),'utf8'));
const sequence=live.shapeRows.slice(2).map(([a,b,c,d,e,g])=>{
  assert.equal(a+c,1);assert.equal(d+e+g,0);
  return c?'partial':b?'small':'large';
});
assert.equal(sequence[0],'large');
const observe=live.rows.filter(r=>phase(r.id)==='sustained').map(r=>r.credit[0]-2);
observe.push(sequence.length);
assert.equal(new Set(observe).size,13);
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
const compare=process.argv.includes('--compare');
const tail=process.argv.includes('--tail');
assert(!(compare&&tail));
assert.deepEqual(process.argv.slice(3),[...(process.argv[3]==='--mixed'?['--mixed']:[]),...(compare?['--compare']:[]),...(tail?['--tail']:[])]);
const pattern=process.argv[3]==='--mixed'?'mixed':'texture';
const pictures={
  large:observe.map((_,k)=>frame(make(pattern,w,h,886+k))),
  small:[0,1,2].map(k=>frame(make('mixed',128,128,886+k),128,128)),
  partial:Array.from({length:9},(_,k)=>partial(k))
};
const exe=resolve(process.argv[2]);
// Repeat the longest uninterrupted run of large updates without intervening
// checkpoints. Reuse the original texture indices, including the last one.
const replay=[];
if(tail){
  const first=545,last=562;
  assert(sequence.slice(first-1,last).every(kind=>kind==='large'));
  assert(!observe.some(n=>n>=first&&n<last));
  let index=sequence.slice(0,first-1).filter(k=>k==='large').length;
  const checkpoint=observe.findIndex(n=>n>=last);
  for(let i=first-1;i<last;i++){
    const final=!sequence.slice(i+1,observe[checkpoint]).includes('large');
    replay.push(final?checkpoint:index%pictures.large.length);index++;
  }
  sequence.splice(0,sequence.length,...Array(replay.length*7).fill('large'));
  observe.splice(0,observe.length,...Array.from({length:7},(_,k)=>(k+1)*replay.length));
}
async function run(tuned,candidate=false){
  const env={SystemRoot:process.env.SystemRoot,PASSPORT_LAB_STAGES:'1',PASSPORT_LAB_PIPELINE:'1',
    PASSPORT_LAB_CREDITS:'1',PASSPORT_LAB_TUNED:tuned?'1':'0',PASSPORT_LAB_LEAN:tuned?'1':'0',
    PASSPORT_LAB_SHAPES:tuned?'1':'0',PASSPORT_LAB_GROUP:tuned&&!compare?'1':'0',
    PASSPORT_LAB_PACKED:candidate?'1':'0',PASSPORT_LAB_SPARSE:candidate?'1':'0'};
  const p=spawn(exe,[],{env,windowsHide:true,stdio:'pipe'});
  const close=once(p,'close'),timeout=setTimeout(()=>p.kill(),120000);
  const counts={small:0,large:0,partial:0},times=[],images=[];
  const starts=[],ends=[],wall=[];
  let shapes=0,invalid=0;
  p.stdin.on('error',()=>{});
  createInterface({input:p.stderr}).on('line',line=>{
    const [tag,id,...values]=line.split(' ');
    if(tag==='submit'){
      if(Number(id)!==times.length+1)invalid++;
      times.push(Number(values[4]));
      starts.push(Number(values[0]));ends.push(Number(values[3]));
    }else if(tag==='shapes'){
      const [a,b,c,d,e,g]=values.map(Number);
      if(Number(id)!==++shapes||a+c!==1||d+e+g!==0||
        sequence[shapes-1]!== (c?'partial':b?'small':'large'))invalid++;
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
    let start=performance.now();
    for(const [i,kind] of sequence.entries()){
      const options=pictures[kind];
      // A separate texture per observed interval keeps every checkpoint
      // distinguishable even when two intervals end on a complete update.
      const index=counts[kind]++;
      const checkpoint=kind==='large'&&!sequence.slice(i+1,observe[images.length]).includes('large');
      await write(options[tail?replay[i%replay.length]:checkpoint?images.length:index%options.length]);
      if(!observe.includes(i+1))continue;
      await write(words(0x80000001));
      const hdr=await read(28);
      const [magic,serial,width,height,n,size,flags]=Array.from({length:7},(_,j)=>hdr.readUInt32LE(4*j));
      assert.deepEqual([magic,serial,width,height],[tag,i+1,w/2,h/2]);
      assert(n<=512&&size<=canvas.length&&!(flags>>>8));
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
      wall.push(Math.round((performance.now()-start)*1000));
      images.push(createHash('sha256').update(canvas).digest('hex'));
      start=performance.now();
    }
    p.stdin.end();
    assert.deepEqual(await close,[0,null]);
    assert.equal(times.length,sequence.length);assert.equal(invalid,0);
    assert.equal(shapes,tuned?sequence.length:0);
    assert(times.every(t=>Number.isSafeInteger(t)&&t>=0));
    assert.equal(images.length,observe.length);
    assert.equal(new Set(images).size,tail?1:images.length);
    const spans=[];
    if(compare){
      for(let i=0;i<times.length;i++){
        assert(starts[i]+times[i]<=ends[i]&&(!i||ends[i-1]<=starts[i]));
        if(sequence[i]!=='large')continue;
        let j=i+1;
        if(sequence[j]==='large'){
          if(i&&sequence[i-1]==='large')continue;
          while(sequence[j]==='large')j++;
        }else{
          while(sequence[j]==='partial')j++;
          if(j-i!==10&&j-i!==11)continue;
        }
        if(!observe.some(n=>n>i&&n<j))spans.push([i+1,j,ends[j-1]-starts[i]]);
      }
    }
    return {images,times,wall,spans};
  }finally{
    clearTimeout(timeout);
    if(p.exitCode===null&&p.signalCode===null){p.kill();await close;}
  }
}
if(tail){
  let reference;
  for(const candidate of [true,false,false,true]){
    const {images,times,wall}=await run(true,candidate);
    reference??=images;
    assert.deepEqual(images,reference);
    console.log('tail='+JSON.stringify({candidate,matched:images.length,times,wall}));
  }
}else if(compare){
  let reference;
  for(const candidate of [false,true,true,false]){
    const {images,...data}=await run(true,candidate);
    reference??=images;
    assert.deepEqual(images,reference);
    console.log('compare='+JSON.stringify({candidate,matched:images.length,...data}));
  }
}else{
  const plain=await run(false),fast=await run(true);
  assert.deepEqual(fast.images,plain.images);
  console.log('sequence='+JSON.stringify({observe,matched:fast.images.length,plain:plain.times,fast:fast.times}));
}
