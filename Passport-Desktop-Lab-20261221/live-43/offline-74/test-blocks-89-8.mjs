// Run from the isolated Windows build with the same receiver and slot as the tab.
// The child accepts only seeded BGRA data from this process over stdin.
import assert from 'node:assert/strict';
import {realpath} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {join} from 'node:path';
import {Baselines,expandBlocks} from './app/compact.ts';

const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const api=createRequire(import.meta.url)(join(root,'bin','slot.node'));
const word=(...words)=>Buffer.from(new Uint32Array(words).buffer);
const magic=0x34375250,width=1024,height=768,bytes=width*height*4;
const env={...process.env};
for(const k of Object.keys(env))if(k.startsWith('PASSPORT_LAB_'))delete env[k];
for(const k of ['SLOT','STAGES','CREDITS','SHAPES','TUNED','LEAN','COMPACT','REGIONS','STABLE',
                'PIPELINE','PARTIAL_COPIES','BLOCKS'])env['PASSPORT_LAB_'+k]='1';
const key=randomBytes(16).toString('hex');
assert.equal(api.count(),0);
const slot=api.create(key,bytes);
const base=new Baselines(),screen=Buffer.alloc(bytes);
const cases=[];
let packet;
async function feed(){
  const proc=spawn(join(root,'bin','receiver.exe'),[],{env,windowsHide:true,
    stdio:['pipe','pipe','ignore'],timeout:20000});
  const closed=once(proc,'close');
  const stream=proc.stdout[Symbol.asyncIterator]();
  let queue=Buffer.alloc(0);
  async function read(n){
    while(queue.length<n){
      const {done,value}=await stream.next();
      assert(!done,'early exit');
      queue=Buffer.concat([queue,value]);
    }
    const result=queue.subarray(0,n);
    queue=queue.subarray(n);
    return result;
  }
  const raw=Buffer.alloc(bytes),expected=Buffer.alloc(bytes);
  async function frame(name,index){
    for(let i=0;i<raw.length;i+=4){
      expected[i]=raw[i+2];expected[i+1]=raw[i+1];expected[i+2]=raw[i];expected[i+3]=255;
    }
    proc.stdin.write(Buffer.concat([word(1,0,0,width,height,0,bytes),raw,word(0x80000001)]));
    const hdr=await read(28);
    const [tag,id,w,h,count,length,flags]=Array.from({length:7},(_,i)=>hdr.readUInt32LE(i*4));
    assert.deepEqual([tag,id,w,h],[magic,cases.length+1,width,height]);
    assert(count<=512&&length<=bytes&&(flags&4096));
    const kind=(flags>>>8)&7,indexed=!!(flags&8192);
    if(index!==undefined)assert.equal(indexed,index,name);
    const rects=await read(count*16);
    const boxes=Array.from({length:count},(_,i)=>{
      const [x,y,w,h]=[0,4,8,12].map(k=>rects.readUInt32LE(16*i+k));
      return {x,y,w,h};
    });
    const data=new Uint8Array(api.read(slot,id,length));
    const plain=indexed?expandBlocks(data,bytes):data;
    if(indexed)packet??=data.slice();
    const rgba=base.expand('tab',kind,plain,bytes,boxes,width);
    let cursor=0;
    for(const b of boxes)for(let y=b.y;y<b.y+b.h;y++){
      screen.set(rgba.subarray(cursor,cursor+4*b.w),4*(y*width+b.x));
      cursor+=4*b.w;
    }
    assert.equal(cursor,rgba.length);
    assert(screen.equals(expected),name);
    cases.push([name,kind,+indexed,plain.length,length]);
  }
  try{
    proc.stdin.write(Buffer.concat([word(magic,width,height,0),Buffer.from(key,'ascii')]));
    raw.fill(Buffer.from([3,6,9,0]));
    await frame('solid',true);
    const pattern=(seed)=>{
      for(let i=0;i<bytes;i+=4){
        const px=i/4,x=px%width,y=Math.floor(px/width);
        raw[i]=(x%64)+seed;raw[i+1]=(y%8)+seed;raw[i+2]=seed;raw[i+3]=px%251;
      }
    };
    pattern(20);
    await frame('tiles',true);
    // Leave the even blocks alone so the regular density sample sees
    // unchanged pixels and actually exercises lossless delta encoding.
    for(let i=16;i<bytes;i+=32)raw[i]^=23;
    await frame('striped delta',true);
    raw[bytes-3]^=1;
    await frame('one pixel',false);
    let seed=4455;
    function noise(offset){
      for(let i=offset;i<bytes;i+=4){
        seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
        raw.writeUInt32LE(seed>>>0,i);
      }
    }
    noise(0);
    await frame('noise',false);
    pattern(7);
    noise(bytes/4);
    await frame('repeated header then noise',false);
    pattern(82);
    await frame('tiles after fallback',true);
    for(let i=0;i<bytes;i+=4)raw[i+3]^=99;
    await frame('unchanged RGB',false);
    proc.stdin.end();
    assert.deepEqual(await closed,[0,null]);
  }finally{
    if(proc.exitCode===null&&proc.signalCode===null)proc.kill();
    await closed;
  }
}
try{await feed();}finally{api.close(slot);base.clear();}
assert.equal(api.count(),0);
assert(cases.some(([,kind,enabled])=>kind===2&&enabled));
console.log('frames='+JSON.stringify(cases));
// Try all legal 4-byte remainders, both the first and last invalid index,
// and truncated, excessive or misaligned lengths without touching any base.
let rejected=0;
const bad=(data,max=bytes)=>{assert.throws(()=>expandBlocks(data,max),/Invalid block/);rejected++;};
for(let p=0;p<32;p+=4){
  const n=1048576+p;
  const wire=Buffer.alloc(8+p+131072+16);
  wire.writeUInt32LE(n,0);wire.writeUInt32LE(1,4);
  wire.fill(3,8,8+p);wire.fill(5,wire.length-16);
  const recovered=Buffer.from(expandBlocks(wire,n));
  assert(recovered.equals(Buffer.alloc(n,5).fill(3,0,p)));
  wire.writeUInt16LE(1,wire.length-18);
  bad(wire);
}
bad(packet,bytes-1);
bad(packet,5120*2880*4+1);
bad(packet.subarray(0,20));
bad(packet.subarray(1));
bad(packet.subarray(0,packet.length-4));
bad(Buffer.concat([packet,word(0)]));
for(const [p,value] of [[0,0],[0,bytes-1],[0,bytes+4],[4,0],[4,32769],[8,65535]]){
  const b=Buffer.from(packet);
  b.writeUInt32LE(value,p);
  bad(b);
}
console.log('validPrefixes=8 rejected='+rejected+' active='+api.count());
