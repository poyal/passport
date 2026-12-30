// Local numeric replay of four view-only trials. No credentials or image data.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {phase,sum,median,pct95} from '../offline-61/replay.mjs';
import {verify as verifySlot} from './verify-88-24.mjs';
import {collectHandoff} from './app/handoff-89.mjs';

const round=v=>Number(v.toFixed(2));
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const q=arr=>[median(arr),pct95(arr),Math.max(...arr)].map(round);
const stats=rows=>{
  const times=rows.map(r=>r.ms);
  return [times.filter(t=>t<=150).length,times.length,...q(times)];
};
const motion=d=>d.rows.filter(r=>phase(r.id)==='sustained');
export function verify(d,i){
  const indexed=i===2||i===3;
  assert.equal(d.round,i);
  assert.equal(d.mode,Number(indexed));
  return verifyDelivery(d,indexed);
}
export function verifyDelivery(d,indexed){
  const {inputSizes:sizes,handoffRows:deltas,history,progressRows:progress,blocks}=d;
  const summary=verifySlot(d,true);
  assert.equal(summary.unshown,0);
  assert.equal(sizes.length,history.last);
  assert.equal(sizes[0],5120*2880*4+28);
  assert.equal(deltas.length,history.last);
  assert.equal(sum(sizes.slice(1).map(n=>n-28)),d.traffic.body);
  assert(valid(d.readyObserved)&&d.readyObserved<=summary.outputs);
  const rows=deltas.map((parts,j)=>{
    assert(parts.length===6&&parts.every(valid));
    assert(valid(sizes[j])&&sizes[j]>28);
    const [report,flush,read,wait,send,worker]=parts;
    const [,end,flushed,input]=progress[j];
    const writing=end+report,assembled=writing+read;
    assert.equal(writing+flush,flushed);
    assert.equal(assembled+wait,input);
    return [j+1,end,writing,flushed,assembled,input,input+send,input+worker];
  });
  assert.deepEqual(collectHandoff().capture({summary:history,rows},true),d.handoffReport);
  if(indexed){
    assert(blocks&&Object.values(blocks).every(valid));
    assert.equal(blocks.frames,summary.outputs);
    assert(blocks.indexed<=blocks.frames);
    assert.equal(blocks.sent,d.transfer.mappedBytes);
    assert(blocks.sent<=blocks.original&&blocks.original<=d.transfer.rawBytes);
    assert.equal(blocks.sent<blocks.original,blocks.indexed>0);
  }else assert.equal(blocks,undefined);
  return summary;
}
function describe(group){
  const rows=group.flatMap(d=>d.rows),m=group.flatMap(motion);
  const take=fn=>sum(group.map(fn));
  const total=take(d=>d.blocks?.original??d.transfer.mappedBytes),sent=take(d=>d.transfer.mappedBytes);
  const paired=m.filter(r=>r.priorSplit);
  // Keep the observed input and queue schedule fixed. This is a bound
  // for removing only the last step, not a simulated transport change.
  const packed=m.map(r=>({ms:round(r.ms-r.joined.toCanvas)}));
  assert(packed.every(r=>r.ms>=0));
  assert.equal(paired.length,m.length);
  const interval=fn=>round(sum(m.map(fn))/m.length);
  const late=m.filter(r=>r.ms>150);
  return {all:stats(rows),motion:stats(m),last:stats(m.filter(r=>r.id%16===12)),
    still:stats(rows.filter(r=>phase(r.id)==='still')),onset:stats(rows.filter(r=>phase(r.id)==='onset')),
    transition:stats(rows.filter(r=>phase(r.id)==='transition')),
    inputs:take(d=>d.history.last),outputs:take(d=>d.preview.delivered),ready:take(d=>d.readyObserved),
    indexed:take(d=>d.blocks?.indexed??0),total,sent,savedPct:round(100*(total-sent)/total),
    wireMiB:round(take(d=>d.traffic.wire)/1048576),
    meanMs:[interval(r=>r.timing.toHeader),interval(r=>r.timing.assembly),interval(r=>r.joined.toDecoder),
      interval(r=>r.timing.decode),interval(r=>r.timing.ready),interval(r=>r.joined.toCanvas)],
    priorSamples:paired.length,priorOverlapPct:round(sum(paired.map(r=>r.priorSplit.mvsMinUs))/(10*sum(paired.map(r=>r.ms)))),
    packed:stats(packed),late:late.length,lateBeforeCanvas:late.filter(r=>r.ms-r.joined.toCanvas>150).length,
    lateBeforeFirstInput:late.filter(r=>r.priorSplit.intervalUs>150000).length,
    lateBeforeDecode:late.filter(r=>r.timing.toHeader+r.timing.assembly+r.joined.toDecoder>150).length};
}
// The final serial in a merged output need not carry the marker itself.
// Attribute times to output boundaries only. Do not infer network RTT.
function delays(group){
  const m=group.flatMap(d=>motion(d).map(r=>({r,parts:d.handoffRows[r.credit[0]-1]})));
  for(const {r,parts} of m){
    const [report,,read,wait,,worker]=parts;
    assert(Math.abs(r.joined.toDecoder-(report+read+wait+worker)/1000)<1.01);
  }
  for(const x of [m,m.filter(({r})=>r.ms>150)]){
    if(!x.length)continue;
    const mean=f=>round(sum(x.map(f))/x.length);
    console.log('output boundaries',x.length,JSON.stringify({
      total:mean(({r})=>r.ms),toHeader:mean(({r})=>r.timing.toHeader),
      headerToBody:mean(({r})=>r.timing.assembly),toWorker:mean(({r})=>r.joined.toDecoder),
      decode:mean(({r})=>r.timing.decode),ready:mean(({r})=>r.timing.ready),
      toCanvas:mean(({r})=>r.joined.toCanvas),
      alreadyReceivedWait:mean(({parts})=>parts[3]/1000),
      toFirst:mean(({r})=>r.priorSplit.intervalUs/1000),
      mergedSpan:mean(({r})=>r.batch.beginSpan),
      earlierDecode:mean(({r})=>r.priorSplit.mvsMinUs/1000),
      large:mean(({r})=>r.priorSplit.shapes.large[0]/1000),
      partial:mean(({r})=>r.priorSplit.shapes.partial[0]/1000)
    }));
  }
}
if(import.meta.main)await replay();
async function replay(){
const runs=[];
for(let i=1;i<=4;i++){
  const d=JSON.parse(await readFile(new URL('./live-89-9-'+i+'.json',import.meta.url)));
  const result=verify(d,i);
  runs.push(d);
  console.log('run',i,JSON.stringify(result));
}
for(const mode of [0,1]){
  const g=runs.filter(t=>t.mode===mode);
  const s=describe(g);
  console.log(mode?'blocks':'slot',JSON.stringify(s));
  delays(g);
  console.log('screening',s.motion[0]>=23&&s.motion[3]<=150);
}
for(const [a,b] of [[0,1],[3,2]]){
  const x=motion(runs[a]),y=motion(runs[b]);
  const diffs=y.map((r,i)=>r.ms-x[i].ms);
  console.log('pair',a+1,b+1,'faster',diffs.filter(n=>n<0).length,'median change',round(median(diffs)));
}
const mutations=[
  d=>d.progressRows.pop(),d=>d.rows[0].glyph.inkLost++,d=>d.history.invalid++,
  d=>d.handoffRows[2][3]++,d=>d.preview.alive++,d=>d.readyObserved=-1,
  d=>d.blocks.sent++,d=>d.blocks.indexed=99999,d=>d.blocks.original=0,d=>d.inputSizes[2]++,
  d=>d.handoffReport.us.wait++,d=>d.mode=0,d=>d.creditRows.pop()
];
for(const mutate of mutations){
  const bad=structuredClone(runs[1]);
  mutate(bad);
  assert.throws(()=>verify(bad,2),assert.AssertionError);
}
console.log('rejected',mutations.length);
}
