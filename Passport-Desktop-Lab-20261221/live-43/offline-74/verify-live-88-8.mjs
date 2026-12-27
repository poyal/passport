// Offline replay and paired comparison, without an endpoint or credentials.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {phase,sum,median,pct95} from '../offline-61/replay.mjs';
import {shapeSummary} from './app/load-stats.mjs';
import {make} from '../offline-63/patterns.mjs';
import {validate,deliveries,digest,overlap} from './verify-live-88-4.mjs';

const runs=JSON.parse(await readFile(new URL('live-88-8.json',import.meta.url),'utf8'));
const round=v=>Number(v.toFixed(3));
function validateShapes(d,rows){
  assert.equal(rows.length,d.history.last);
  const records=rows.map(row=>{
    assert.equal(row.length,7);
    const [fullRects,smallRects,partialRects,quantRects,rawRects,groupState,mvsUs]=row;
    assert.equal(fullRects+partialRects+quantRects+rawRects,1);
    return {fullRects,smallRects,partialRects,quantRects,rawRects,groupState,mvsUs};
  });
  assert.deepEqual(shapeSummary(records,false),d.shapeSummary);
  assert.equal(d.shapeSummary.eligible+d.shapeSummary.used,0);
  assert.equal(d.history.all.mvsUs,d.shapeSummary.mvsUs);
  const {out,marked}=deliveries(d);
  assert.equal(marked.length,d.rows.length);
  assert.equal(d.creditSummary.grants,0);
  for(const {id,count,mvs,peak} of out){
    const times=rows.slice(id-count,id).map(r=>r[6]);
    assert.equal(sum(times),mvs);assert.equal(Math.max(...times),peak);
  }
  return {unshown:rows.length-out.at(-1).id,marked};
}
const describe=rows=>{
  const groups={};
  for(const [a,b,c,q,,,us] of rows){
    const k=a?b?'small':'large':c?'partial':q?'quant':'raw';
    (groups[k]??=[]).push(us);
  }
  return Object.fromEntries(Object.entries(groups).map(([k,t])=>[k,
    {n:t.length,ms:sum(t)/1000,medianUs:median(t),p95Us:pct95(t),maxUs:Math.max(...t)}]));
};
const motion=d=>d.rows.filter(r=>phase(r.id)==='sustained');
function detail(d){
  validate(d,true);
  const {unshown,marked}=validateShapes(d,d.shapeRows);
  const active=marked.filter(r=>phase(r.marker)==='sustained');
  const items=active.flatMap(r=>d.shapeRows.slice(r.id-r.count,r.id));
  assert.equal(sum(items.map(r=>r[6])),sum(active.map(r=>r.mvs)));
  const fields=motion(d).map(r=>[r.id,r.ms,r.batch.count,round(r.priorSplit.mvsMinUs/1000),
    round(r.stages.submit.mvsUs/1000),round(r.credit[6]/1000),r.delivery.drawMs]);
  const o=overlap(d);
  const last=motion(d).filter(r=>r.id%16===12).map(r=>r.ms);
  console.log('metrics='+JSON.stringify(digest([d])));
  console.log('shape='+JSON.stringify({unshown,all:describe(d.shapeRows),active:describe(items)}));
  console.log('markers='+JSON.stringify(fields));
  console.log('wait='+JSON.stringify({long:o.slow,overlapPct:o.pct,groups:o.inChart,afterFirstMax:o.afterFirstMax,
    last,finalMs:d.rows.at(-1).ms,worst:d.creditSummary.maxReadyWaitUs}));
  for(const mutate of [a=>a.pop(),a=>a[0][0]++,a=>a[2][5]=1,a=>a[3][6]++,a=>a.reverse()]){
    const bad=structuredClone(d.shapeRows);mutate(bad);assert.throws(()=>validateShapes(d,bad));
  }
}
for(const [i,d] of runs.entries()){
  console.log('run',i+1);
  detail(d);
}
function pair(base,next){
  const a=motion(base),b=motion(next);
  assert.deepEqual(a.map(r=>r.id),b.map(r=>r.id));
  const deltas=a.map((r,i)=>round(b[i].ms-r.ms));
  const best=d=>motion(d).filter(r=>r.ms<=150).length;
  const totals=d=>d.shapeSummary.mvsUs;
  const result={faster:deltas.filter(v=>v<0).length,medianDelta:round(median(deltas)),deltas,
    timely:[best(base),best(next)],mvsUs:[totals(base),totals(next)]};
  console.log('pair='+JSON.stringify(result));
}
assert.equal(runs.length,2);
pair(runs[0],runs[1]);
// Conservative lower bound for the same counts with 88-7's synthetic sources.
// Ignoring the other classes deliberately understates the synthetic byte load.
const minimum={};
for(const kind of ['mixed','texture']){
  const lengths=Array.from({length:13},(_,i)=>make(kind,5120,2880,886+i).length);
  minimum[kind]=Math.min(...lengths);
}
const tiles=5120*2880/64,changed=(tiles-5120/8*9)/9;
minimum.partial=3+Math.ceil((2*tiles+8*changed+24)/8);
console.log('minimum='+JSON.stringify(minimum));
for(const d of runs){
  const large=d.shapeSummary.full-d.shapeSummary.small;
  const partial=d.shapeSummary.partial;
  const wire=d.traffic.body;
  const m=motion(d);
  const counts=m.map(r=>d.shapeRows.slice(r.credit[0]-r.batch.count,r.credit[0]));
  const n=counts.flat().filter(([f,s])=>f&&!s).length;
  const p=counts.flat().filter(r=>r[2]).length;
  const bytes=sum(m.map(r=>r.pressure.mvsBytes));
  const ratio=(a,b,c)=>['mixed','texture'].map(k=>round((minimum[k]*a+minimum.partial*b)/c));
  console.log('load='+JSON.stringify({large,partial,wire,bytes,n,p,ratio:ratio(large,partial,wire),moving:ratio(n,p,bytes)}));
}
console.log('verified',sum(runs.map(d=>d.history.last)),'inputs',sum(runs.map(d=>d.preview.delivered)),'outputs',sum(runs.map(d=>d.rows.length)),'markers');
