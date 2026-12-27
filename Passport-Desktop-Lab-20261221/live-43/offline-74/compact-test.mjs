// Same complete updates, same presentation credits, compare every displayed
// byte with the unmodified local protocol. Nothing is written to disk.
import {Baselines} from './app/compact.ts';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {make} from '../offline-63/patterns.mjs';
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
const regions=process.argv.includes('--regions');
const group=process.argv.includes('--group');
if(group)assert(regions&&process.argv.includes('--lean')&&process.argv.includes('--tuned'));
const stable=process.argv.includes('--stable');
assert(!stable||regions);
let bypassed=0;
const sizes=regions?[0,0,0,0,0]:[0,0,0];
function start(compact){
  const binary=!compact&&process.argv[4]&&!process.argv[4].startsWith('--')?resolve(process.argv[4]):exe;
  const p=spawn(binary,[],{windowsHide:true,stdio:'pipe',env:{SystemRoot:process.env.SystemRoot,
    PASSPORT_LAB_TUNED:String(+(compact&&process.argv.includes('--tuned'))),
    PASSPORT_LAB_LEAN:String(+(compact&&process.argv.includes('--lean'))),
    PASSPORT_LAB_PRIORITY:String(+(compact&&process.argv.includes('--priority'))),
    PASSPORT_LAB_GROUP:String(+(compact&&group)),
    PASSPORT_LAB_PACKED:String(+(compact&&process.argv.includes('--packed'))),
    PASSPORT_LAB_SPARSE:String(+(compact&&process.argv.includes('--sparse'))),
    PASSPORT_LAB_COMPACT:String(+compact),PASSPORT_LAB_REGIONS:String(+(compact&&regions)),
    PASSPORT_LAB_PIPELINE:String(+(compact&&regions)),PASSPORT_LAB_STABLE:String(+(compact&&stable))}});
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
    assert((compact||!kind)&&kind<sizes.length&&size<=bytes&&count<=512);
    if(compact)sizes[kind]++;
    if(compact&&stable&&!kind&&size)bypassed++;
    const table=await read(count*16);
    const boxes=Array.from({length:count},(_,i)=>{
      const [x,y,w,h]=Array.from({length:4},(_,j)=>table.readUInt32LE(i*16+j*4));
      return {x,y,w,h};
    });
    const decoded=cache.expand('A',kind,await read(size),bytes,boxes,width);
    assert(size<=decoded.byteLength);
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
  if(group){
    // The reference process uses independent decode and plain pixel output.
    // Exercise the real message boundary, dirty shadow and final RGBA canvas.
    for(const side of [2,4,8]){
      const rw=3456/side,rh=2560/side;
      for(const kind of ['mixed','repeat','partial','overlap','unaligned','mixed']){
        const b=make(['overlap','unaligned'].includes(kind)?'mixed':kind,rw,rh,746);
        const parts=[words(side*side+1)];
        for(let i=0;i<side*side;i++){
          const col=kind==='overlap'&&i===1?0:i%side;
          const x=512+rw*col+Number(kind==='unaligned'),y=128+rh*Math.floor(i/side);
          parts.push(words(x,y,rw,rh,1011,b.length),b);
        }
        serial++;
        parts.push(patch(serial).subarray(4));
        await update(Buffer.concat(parts));
      }
    }
  }
  for(let i=0;i<36;i++){
    serial++;await update(full[i%3]);
    if(i%4===0){serial++;await update(patch(i+1));}
    if(i%6===0){serial++;await update(full[i%3]);}
  }
  if(regions){
    // Toggle one 4x4 square per source cell. The second region moves across
    // its old boundary and forces a mixture of novel and reference pixels.
    function box(x,y,bg,ink){
      const n=768,body=Buffer.alloc(n*n*4,bg);
      for(let j=0;j<n;j+=32)for(let i=0;i<n;i+=32)for(let r=0;r<4;r++){
        const p=4*((j+r)*n+i);body.fill(ink,p,p+16);
      }
      return Buffer.concat([words(x,y,n,n,0,body.length),body]);
    }
    for(const [dx,bg,ink] of [[0,18,18],[0,18,45],[0,18,45],[32,18,67],[64,210,45],[0,210,95],[0,210,18]]){
      serial++;await update(Buffer.concat([words(2),box(32,64,bg,ink),box(1920+dx,1536,bg,ink)]));
    }
    if(stable){
      // A raw bypass must leave both references frozen. Restore from the
      // earlier reference after a shift and then switch back to a full frame.
      for(const [x,bg,ink] of [[32,210,23],[64,6,99],[32,210,18],[32,210,122]]){
        serial++;await update(Buffer.concat([words(1),box(x,64,bg,ink)]));
      }
    }
    serial++;await update(patch(99));
    serial++;await update(full[0]);
  }
  for(let j=0;j<38;j++){
    serial++;await update(j%3===0?full[j%3]:patch(j),j===37);
  }
  for(const r of [a,b])r.p.stdin.end();
  for(const r of [a,b])assert.deepEqual(await r.close,[0,null]);
}finally{for(const r of [a,b])if(r.p.exitCode===null)r.p.kill();}
assert(sizes.every(n=>n>0));
if(stable)assert(bypassed>=2);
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
if(regions){
  const rect=[{x:32,y:32,w:128,h:64}],n=128*64*4;
  const part=(id,kind,p,boxes=rect)=>set.expand(id,kind,p,bytes,boxes,width);
  part('a',3,Buffer.alloc(n,199));
  assert.equal(part('a',4,Buffer.alloc(n/128))[0],199);
  assert.equal(part('b',4,Buffer.alloc(n/128))[0],17);
  assert.throws(()=>part('x',3,Buffer.alloc(n)));
  assert.throws(()=>part('a',3,Buffer.alloc(n-1)));
  assert.throws(()=>part('a',4,Buffer.alloc(n/128),[{...rect[0],x:width}]));
  assert.throws(()=>part('a',4,Buffer.alloc(n/128),[]));
  assert.throws(()=>part('a',4,Buffer.alloc(n/128,255)));
  assert.throws(()=>part('a',4,Buffer.alloc(n/128+16)));
  assert.equal(part('a',4,Buffer.alloc(n/128))[0],199);
}
set.forget('a');assert.throws(()=>set.expand('a',2,empty,bytes));
set.clear();assert.throws(()=>set.expand('b',2,empty,bytes));
console.log(JSON.stringify({updates:serial,draws,bytesPerDraw:bytes,compared:draws*bytes,sizes,bypassed,rejected:regions?12:6}));
