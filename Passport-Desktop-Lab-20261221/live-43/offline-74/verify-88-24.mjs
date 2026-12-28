// Numeric replay. No connection or user credentials required.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {phase,sum,median,pct95} from '../offline-61/replay.mjs';
import {shapeSummary} from './app/load-stats.mjs';
import {validate,deliveries} from './verify-live-88-4.mjs';
const round=v=>Number(v.toFixed(2));
export function verify(d,slot){
  assert.equal(d.complete,true);
  // The 88-4 checker accepts scalar stage totals. Check the 88-18
  // rectangle breakdown against those totals before projecting it out.
  const normalized=d.rows.map(r=>{
    if(!r.priorSplit)return r;
    const {shapes,...totals}=r.priorSplit;
    assert.deepEqual(Object.keys(shapes).sort(),['large','other','partial','small']);
    const pairs=Object.values(shapes);
    for(const a of pairs)assert(a.length===2&&a.every(Number.isSafeInteger)&&a[0]>=0&&a[0]<=a[1]);
    assert.equal(sum(pairs.map(a=>a[0])),totals.mvsMinUs);
    assert.equal(sum(pairs.map(a=>a[1])),totals.mvsMaxUs);
    return {...r,priorSplit:totals};
  });
  validate({...d,rows:normalized},true,{allowEarlierBatch:true});
  assert.equal(d.batchCopies,false);
  assert.equal(d.partialCopies,true);
  const {shapeRows:rows,history:h,progressRows:progress,canvasRows:canvas,transfer:t}=d;
  assert.equal(rows.length,h.last);
  assert.equal(d.discardedAtDeadline,0);
  assert.equal(d.monitorExit,0);
  assert.equal(d.creditSummary.grants,0);
  assert.deepEqual(d.renewals,[]);assert.deepEqual(d.renewRequests,[]);
  assert(validBytes(t.rawBytes)&&validBytes(t.pipeBytes));
  assert(slot?validBytes(t.mappedBytes)&&t.mappedBytes>0&&t.pipeBytes===0&&t.mappedBytes<=t.rawBytes:
    t.pipeBytes>0&&!Object.hasOwn(t,'mappedBytes'));
  const shapes=rows.map(a=>{
    assert.equal(a.length,7);
    const [fullRects,smallRects,partialRects,quantRects,rawRects,groupState,mvsUs]=a;
    assert.equal(fullRects+partialRects+quantRects+rawRects,1);
    assert.equal(groupState,0);
    return {fullRects,smallRects,partialRects,quantRects,rawRects,groupState,mvsUs};
  });
  assert.deepEqual(shapeSummary(shapes,false),d.shapeSummary);
  assert.equal(d.shapeSummary.mvsUs,h.all.mvsUs);
  const {out,marked}=deliveries(d);
  assert.equal(marked.length,48);
  for(const {id,count,mvs,peak} of out){
    const parts=rows.slice(id-count,id).map(a=>a[6]);
    assert.equal(sum(parts),mvs);assert.equal(Math.max(...parts),peak);
  }
  assert.equal(progress.length,h.last);
  const valid=v=>Number.isSafeInteger(v)&&v>=0;
  const outputs=[];
  for(const [j,a] of progress.entries()){
    assert(a.length===5&&a.every(valid));
    const [publish,end,flush,input,output]=a;
    // Flush completion and the other process's read may overlap.
    assert(publish<=end&&end<=flush&&end<=input&&(!output||input<=output));
    if(j)assert(input>=progress[j-1][3]);
    if(output)outputs.push(j+1);
  }
  assert.deepEqual(outputs,out.map(r=>r.id));
  assert.equal(d.finalRead[0],h.last);assert(d.finalRead[2]>=d.finalRead[1]);
  assert.equal(canvas.omitted,0);
  const indexes=new Set(outputs);
  assert(canvas.paints.length>0);
  for(const [j,[id,ms]] of canvas.paints.entries())
    assert(indexes.has(id)&&valid(ms)&&(!j||id>canvas.paints[j-1][0]));
  const m=d.rows.filter(r=>phase(r.id)==='sustained');
  assert.equal(m.length,12);
  const resources=d.resources;
  for(const [i,row] of resources.entries()){
    assert(row.length===7&&row.every(valid));
    if(i)assert(row[0]>resources[i-1][0]&&[1,3,5].every(j=>row[j]>=resources[i-1][j]));
  }
  const elapsed=resources.at(-1)[0]-resources[0][0];
  assert(elapsed>30000&&elapsed<=d.traffic.ms+1000);
  const q=a=>[median(a),pct95(a)].map(round);
  const delay=a=>[a.filter(r=>r.ms<=150).length,a.length,...q(a.map(r=>r.ms))];
  const split=m.filter(r=>r.priorSplit);
  const prior=key=>round(sum(split.map(r=>r.priorSplit[key]))/(10*sum(split.map(r=>r.ms))));
  const priorMs=Object.fromEntries(['large','partial','small','other'].map(k=>
    [k,[0,1].map(i=>round(sum(split.map(r=>r.priorSplit.shapes[k][i]))/1000))]));
  return {all:delay(d.rows),motion:delay(m),last:delay(m.filter(r=>r.id%16===12)),
    still:delay(d.rows.filter(r=>phase(r.id)==='still')),motionTimes:m.map(r=>r.ms),
    priorMvsPercent:[prior('mvsMinUs'),prior('mvsMaxUs')],priorCount:split.length,priorMs,
    writeMs:q(m.map(r=>r.stages.display.writeUs/1000)),toCanvas:q(m.map(r=>r.joined.toCanvas)),
    inputs:h.last,outputs:outputs.length,unshown:h.last-outputs.at(-1),wireMiB:round(d.traffic.wire/1048576),
    bodyMiB:round((t.mappedBytes??t.pipeBytes)/1048576),paintSamples:canvas.paints.length,
    cpu:round(100*sum([1,3,5].map(i=>resources.at(-1)[i]-resources[0][i]))/elapsed),
    peakMiB:round(Math.max(...resources.map(a=>a[2]+a[4]+a[6]))/1024),glyph:d.quality.finalGlyph};
}
const validBytes=n=>Number.isSafeInteger(n)&&n>=0;
if(import.meta.main)await replay();
async function replay(){
const read=async name=>JSON.parse(await readFile(new URL('./'+name+'-88-24.json',import.meta.url)));
const pipe=await read('pipe');
const {failed,fixture}=await read('status');
assert.deepEqual(failed,{waitMs:150000,request:true,firstCanvas:false,startedChart:false,complete:false,timeout:true,stagesLogged:false});
assert.equal(fixture.length,2);
for(const s of fixture)assert.deepEqual([s.live,s.delivered,s.ended,s.helpers,s.alive],[false,72,1,0,0]);
console.log('pipe',JSON.stringify(verify(pipe,false)));
for(const change of [d=>d.rows[1].ms++,d=>d.shapeRows.pop(),d=>d.progressRows[0][4]=0,d=>d.creditRows.pop(),
  d=>d.preview.alive++,d=>d.finalRead[0]++,d=>d.renewals.push(1),d=>d.canvasRows.paints[0][0]=0,
  d=>d.rows[0].priorSplit.shapes.large[0]++]){
  const c=structuredClone(pipe);change(c);assert.throws(()=>verify(c,false));
}
console.log('invalid=9');
const slot=await read('slot');
console.log('slot',JSON.stringify(verify(slot,true)));
for(const change of [d=>d.transfer.pipeBytes++,d=>d.transfer.mappedBytes=0,
  d=>d.transfer.mappedBytes=d.transfer.rawBytes+1,d=>d.transfer.mappedBytes=1.25,
  d=>d.rows[0].id++,d=>d.rows[0].glyph.inkLost++]){
  const c=structuredClone(slot);change(c);assert.throws(()=>verify(c,true),assert.AssertionError);
}
console.log('invalidSlot=6');

// Use the same marker numbers. Input serials need not match between runs.
const motion=d=>d.rows.filter(r=>phase(r.id)==='sustained');
function compare(base,test){
  const a=motion(base),b=motion(test);
  assert.equal(a.length,12);
  assert.deepEqual(a.map(r=>r.id),b.map(r=>r.id));
  const deltas=b.map((r,i)=>round(r.ms-a[i].ms));
  const med=x=>round(median(x.map(r=>r.ms)));
  return {baseline:med(a),candidate:med(b),faster:deltas.filter(n=>n<0).length,
    pairedMedianMs:round(median(deltas)),slower:b.filter((r,i)=>deltas[i]>0).map(r=>r.id),
    groups:[0,1,2,3].map(i=>[med(a.slice(i*3,i*3+3)),med(b.slice(i*3,i*3+3))])};
}
// MVS overlap is reported separately. It occurs within the earlier intervals.
function breakdown(rows){
  assert(rows.length>0);
  const mean=fn=>round(sum(rows.map(fn))/rows.length);
  const times={ms:mean(r=>r.ms),header:mean(r=>r.timing.toHeader),assembly:mean(r=>r.timing.assembly),
    toDecoder:mean(r=>r.joined.toDecoder),decode:mean(r=>r.timing.decode),
    ready:mean(r=>r.timing.ready),toCanvas:mean(r=>r.joined.toCanvas)};
  assert(Math.abs(sum(Object.values(times))-2*times.ms)<0.15);
  return {n:rows.length,...times,beforeBatch:mean(r=>r.priorSplit.intervalUs/1000),
    batchSpan:mean(r=>r.batch.beginSpan),priorMvsLower:mean(r=>r.priorSplit.mvsMinUs/1000),
    nativeWrite:mean(r=>r.stages.display.writeUs/1000)};
}
const late=motion(slot).filter(r=>r.ms>150);
const previous=JSON.parse(await readFile(new URL('./live-88-17.json',import.meta.url)));
const baseline=previous.filter(d=>d.complete&&d.partialCopies);
assert.equal(baseline.length,2);
console.log('paired',JSON.stringify(compare(pipe,slot)));
console.log('previousQ',JSON.stringify(baseline.map(d=>compare(d,slot))));
console.log('stages',JSON.stringify({pipe:breakdown(motion(pipe)),slot:breakdown(motion(slot)),
  late:breakdown(late),lateIds:late.map(r=>r.id),early:breakdown(motion(slot).filter(r=>r.ms<=150))}));
}
