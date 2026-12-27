// Same complete updates, same presentation credits, compare every displayed
// byte with the unmodified local protocol. Nothing is written to disk.
import {Baselines} from './app/compact.ts';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const exe=resolve(process.argv[2]),src=await readFile(process.argv[3]);
const w=5120,h=2880,width=w/2,height=h/2,bytes=width*height*4;
assert.equal(src.readUInt32LE(),w);assert.equal(src.readUInt32LE(4),h);
const words=(...values)=>{const b=Buffer.alloc(4*values.length);values.forEach((x,i)=>b.writeUInt32LE(x,4*i));return b;};
let pos=8;
const full=Array.from({length:3},()=>{
  const n=src.readUInt32LE(pos);pos+=4;
  const b=src.subarray(pos,pos+n);pos+=n;
  return Buffer.concat([words(1,0,0,w,h,1011,n),b]);
});
assert.equal(pos,src.length);
function patch(i){
  const b=Buffer.alloc(16,i);
  return Buffer.concat([words(1,w-2,h-2,2,2,0,b.length),b]);
}
const sizes=[0,0,0];
function start(compact){
  const binary=!compact&&process.argv[4]?resolve(process.argv[4]):exe;
  const p=spawn(binary,[],{windowsHide:true,stdio:'pipe',env:{SystemRoot:process.env.SystemRoot,PASSPORT_LAB_COMPACT:String(+compact)}});
  const close=once(p,'close');
  p.stderr.resume();p.stdin.on('error',()=>{});
  const timeout=setTimeout(()=>p.kill(),40000);
  p.once('close',()=>clearTimeout(timeout));
  const write=data=>new Promise((yes,no)=>p.stdin.write(data,e=>e?no(e):yes()));
  const it=p.stdout[Symbol.asyncIterator]();
  let pending=Buffer.alloc(0);
  const read=async n=>{
    const b=Buffer.allocUnsafeSlow(n);
    for(let i=0;i<n;){
      if(!pending.length){const r=await it.next();assert(!r.done);pending=r.value;}
      const len=pending.copy(b,i);pending=pending.subarray(len);i+=len;
    }
    return b;
  };
  const canvas=Buffer.alloc(bytes),cache=new Baselines();
  return {write,p,close,async draw(serial){
    await write(words(0x80000001));
    const head=await read(28);
    const [tag,seq,x,y,count,size,flags]=Array.from({length:7},(_,k)=>head.readUInt32LE(k*4));
    assert.deepEqual([tag,seq,x,y],[0x34375250,serial,width,height]);
    const kind=flags>>>8;
    assert((compact||!kind)&&kind<=2&&size<=bytes&&count<=512);
    if(compact)sizes[kind]++;
    const table=await read(count*16);
    const decoded=cache.expand('A',kind,await read(size),bytes);
    const data=Buffer.from(decoded.buffer,decoded.byteOffset,decoded.byteLength);
    let off=0;
    for(let i=0;i<count;i++){
      const [l,t,rw,rh]=Array.from({length:4},(_,j)=>table.readUInt32LE(i*16+j*4));
      assert(l+rw<=width&&t+rh<=height);
      for(let row=t;row<t+rh;row++){
        assert.equal(data.copy(canvas,(row*width+l)*4,off,off+rw*4),rw*4);off+=rw*4;
      }
    }
    assert.equal(off,data.length);
    return canvas;
  }};
}
const a=start(false),b=start(true);
let serial=0,draws=0;
const update=async(data,show=true)=>{
  await Promise.all([a.write(data),b.write(data)]);
  if(!show)return;
  const [one,two]=await Promise.all([a.draw(serial),b.draw(serial)]);
  assert(one.equals(two),'pixel mismatch at '+serial);draws++;
};
try{
  await update(words(0x34375250,w,h,1),false);
  for(let i=0;i<36;i++){
    serial++;await update(full[i%3]);
    if(i%4===0){serial++;await update(patch(i+1));}
    if(i%6===0){serial++;await update(full[i%3]);}
  }
  for(let j=0;j<38;j++){
    serial++;await update(j%3===0?full[j%3]:patch(j),j===37);
  }
  for(const r of [a,b])r.p.stdin.end();
  for(const r of [a,b])assert.deepEqual(await r.close,[0,null]);
}finally{for(const r of [a,b])if(r.p.exitCode===null)r.p.kill();}
assert(sizes.every(n=>n>0));
const set=new Baselines();
const base=Buffer.alloc(bytes),empty=Buffer.alloc(bytes/128);
set.expand('a',1,base,bytes);set.expand('b',1,Buffer.alloc(bytes,17),bytes);
assert.equal(set.expand('a',2,empty,bytes)[0],0);
assert.equal(set.expand('b',2,empty,bytes)[0],17);
assert.throws(()=>set.expand('c',2,empty,bytes));
assert.throws(()=>set.expand('a',2,Buffer.alloc(empty.length+16),bytes));
const bad=Buffer.from(empty);bad[0]=1;
assert.throws(()=>set.expand('a',2,bad,bytes));
assert.throws(()=>set.expand('a',2,empty.subarray(1),bytes));
set.forget('a');assert.throws(()=>set.expand('a',2,empty,bytes));
set.clear();assert.throws(()=>set.expand('b',2,empty,bytes));
console.log(JSON.stringify({updates:serial,draws,bytesPerDraw:bytes,compared:draws*bytes,sizes,rejected:6}));
