// Verify the isolated ordinary receiver over its local pipe. Synthetic only.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {pack} from '../offline-63/patterns.mjs';
import {TrialHistory} from './app/history.ts';
const w=1024,h=512,n=w*h/64,magic=0x34375250;
const word=(...xs)=>{const b=Buffer.alloc(xs.length*4);xs.forEach((v,i)=>b.writeUInt32LE(v,4*i));return b;};
const env={SystemRoot:process.env.SystemRoot};
for(const f of ['TUNED','LEAN','STAGES','CREDITS','SHAPES'])env['PASSPORT_LAB_'+f]='1';
const end='01101101';
function body(tags,bits){
  const header=pack('0'+tags+end),prefix=Buffer.from([0,64,64,0,0,0]);
  prefix.writeUIntBE(6+header.length,3,3);
  return Buffer.concat([prefix,header,pack(bits+end)]);
}
const alternating=body('10100010'.repeat(n/2),'01001000100100110010'.repeat(n/4));
const chain=body('1010'+'0010'.repeat(127)+'0100'.repeat(n-128),'0100110010');
const partial=Buffer.concat([Buffer.from([1,0,0]),pack('0100000000'+'10'.repeat(n-1)+'011011010111011001110011')]);
const vectors=[alternating,chain,partial];
const bin=process.argv[2];
async function run(batch){
  const child=spawn(bin,[],{windowsHide:true,env:{...env,PASSPORT_LAB_BATCH_COPIES:String(batch)},timeout:15000});
  const closed=once(child,'close');
  const iter=child.stdout[Symbol.asyncIterator]();
  let pending=Buffer.alloc(0),log='';
  child.stderr.on('data',b=>log+=b);
  async function take(size){
    while(pending.length<size){
      const {done,value}=await iter.next();assert(!done,'early exit');
      pending=Buffer.concat([pending,value]);
    }
    const bytes=pending.subarray(0,size);pending=pending.subarray(size);
    return bytes;
  }
  const frames=[];
  try{
    child.stdin.write(word(magic,w,h,1));
    for(const [i,b] of vectors.entries()){
      child.stdin.write(Buffer.concat([word(1,0,0,w,h,1011,b.length),b,word(0x80000001)]));
      const header=await take(28),[id,s,x,y,boxes,bytes,kind]=Array.from({length:7},(_,i)=>header.readUInt32LE(4*i));
      assert.deepEqual([id,s,x,y],[magic,i+1,w/2,h/2]);
      assert(boxes<=512&&bytes<=w*h&&kind<256);
      if(i===0)assert.equal(bytes,w*h);
      frames.push(Buffer.concat([header,await take(boxes*16+bytes)]));
    }
    child.stdin.end();
    assert((await iter.next()).done&&!pending.length);
    assert.equal((await closed)[0],0);
    const t=new TrialHistory(false);
    for(const line of log.trim().split(/\r?\n/))t.line(line,'worker');
    assert.equal(t.summary().invalid,0);assert.equal(t.batchCopies,Boolean(batch));
    assert.equal(t.rows.size,3);
    return frames;
  }finally{
    if(child.exitCode===null&&child.signalCode===null)child.kill();
    await closed;
  }
}
const baseline=await run(0),candidate=await run(1);
assert(!baseline[0].equals(baseline[1]));
for(const [i,b] of baseline.entries())assert(b.equals(candidate[i]),'different patch '+i);
for(const key of ['CHROMA','PACKED','SPARSE','PATHS','DETAIL','GROUP','PRIORITY','SHAPES']){
  const result=spawnSync(bin,[],{env:{...env,PASSPORT_LAB_BATCH_COPIES:'1',['PASSPORT_LAB_'+key]:key==='SHAPES'?'0':'1'},
    input:word(magic,w,h,1),timeout:10000,windowsHide:true});
  if(result.error)throw result.error;
  assert.equal(result.status,2);assert.equal(result.stdout.length,0);
}
console.log('identical=3 rejected=8');
