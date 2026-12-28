// Synthetic local stdin only. No display requests during the decoder timing.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {pack} from '../offline-63/patterns.mjs';
import {TrialHistory} from './app/history.ts';
const bin=process.argv[2];
const word=(...a)=>{const b=Buffer.alloc(a.length*4);a.forEach((v,i)=>b.writeUInt32LE(v,4*i));return b;};
const init=word(0x34375250,1032,520,1);
const env={SystemRoot:process.env.SystemRoot};
for(const k of ['TUNED','LEAN','STAGES','CREDITS','SHAPES','PIPELINE'])env['PASSPORT_LAB_'+k]='1';
function run(on,input,override={},code=0){
  const job=spawnSync(bin,[],{env:{...env,PASSPORT_LAB_PARTIAL_COPIES:String(on),...override},
    input,timeout:30000,windowsHide:true,maxBuffer:4*1024**2});
  if(job.error)throw job.error;
  assert.equal(job.status,code,job.stderr.toString().slice(-160));
  assert.equal(job.stdout.length,0);
  if(code)return;
  const t=new TrialHistory(false);
  const deferred=[];
  for(const s of job.stderr.toString().trim().split(/\r?\n/)){
    if(s.startsWith('deferred ')){
      const [,id,queued,peak]=s.split(' ').map(Number);
      assert.equal(id,deferred.length+1);
      deferred.push({queued,peak});
    }else t.line(s,'worker');
  }
  assert.equal(t.partialCopies,!!on);assert(!t.batchCopies);
  assert.equal(t.summary().invalid,0);
  return Array.from(t.rows.values(),(r,i)=>({...r,...deferred[i]}));
}
const keys=['CHROMA','PACKED','SPARSE','PATHS','DETAIL','GROUP','PRIORITY','BATCH_COPIES',
  'SHAPES','CREDITS','STAGES','TUNED','LEAN'];
const n=8192,end='01101101',tags=pack('0'+'10100010'.repeat(n/2)+end);
const prefix=Buffer.from([0,64,64,0,0,0]);prefix.writeUIntBE(6+tags.length,3,3);
const full=Buffer.concat([prefix,tags,pack('01001000100100110010'.repeat(n/4)+end)]);
const refine=Buffer.concat([Buffer.from([1,0,0]),pack('010000000010'.repeat(n/2)+end+'0111011001110011')]);
const packet=(b,x=0,y=0)=>Buffer.concat([word(1,x,y,1024,512,1011,b.length),b]);
const patch=packet(refine);
if(process.argv[3]==='--counts'){
  const counters=[];
  for(const on of [0,1])for(let id=0;id<4;id++){
    const input=Buffer.concat([init,packet(full,id&1?3:0,id&2?3:0),patch]);
    const [f,r]=run(on,input,{PASSPORT_LAB_COUNT_PARTIAL:'1',PASSPORT_LAB_PATHS:'1',PASSPORT_LAB_DETAIL:'1'});
    assert.equal(f.fullTiles,8192);
    const values=[r.partialTiles,r.refined,r.tileCopies,r.queued,r.peak,r.drains,r.directCount];
    const safe=on&&id<2;
    assert.deepEqual(values,[8192,4096,4096,...(safe?[4096,4096,1,0]:[0,0,4096,4096])]);
    counters.push([on,id,...values]);
  }
  console.log('counters='+JSON.stringify(counters));
}else{
for(const key of keys)run(1,init,{['PASSPORT_LAB_'+key]:env['PASSPORT_LAB_'+key]?'0':'1'},2);
for(const on of [0,1])run(on,Buffer.concat([init,packet(full),packet(refine.subarray(0,-1))]),{},2);
// 4096 DCT/copy pairs in every patch. Shifting x only permits self-overlap.
// Shifting y down makes every horizontal source reach the next row.
const series=[];
for(const on of [0,1,1,0,1,0,0,1]){
  const reverse=series.length%2;
  const cases=reverse?[3,2,1,0]:[0,1,2,3];
  const packets=[init];
  for(const id of cases)packets.push(packet(full,id&1?3:0,id&2?3:0),...Array(36).fill(patch));
  const data=run(on,Buffer.concat(packets));
  assert.equal(data.length,4*37);
  const samples=[];
  for(const [k,id] of cases.entries()){
    const first=k*37;
    assert.equal(data[first].fullRects,1);
    const part=data.slice(first+1,first+37);
    assert(part.every(s=>s.partialRects===1&&!s.fullRects&&s.mvsUs>0));
    samples[id]=part.slice(4).map(s=>s.mvsUs);
  }
  series.push({on,reverse,samples});
}
console.log('native='+JSON.stringify({rejected:keys.length,corrupt:2,series}));
}
