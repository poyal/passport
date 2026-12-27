// Purely numeric replay. Real runs never require credentials to recheck.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {report,joinedTiming,chartOutcome} from './app/observe.mjs';
import {idAt,phase,median,sum,pct95} from '../offline-61/replay.mjs';
const baseline=JSON.parse(await readFile(new URL('./live-86-2.json',import.meta.url),'utf8'));
const round=v=>Math.round(v*10)/10;
const counts=o=>assert(Object.values(o).every(n=>Number.isSafeInteger(n)&&n>=0));
const numeric=o=>{
  if(o===null||typeof o==='boolean'||Number.isFinite(o))return;
  assert(typeof o==='object');
  Object.values(o).forEach(numeric);
};
function verify(d,detail){
  numeric(d);
  const {clock,rows,quality:q,history:h,preview:p,coverage:c,transfer:t,traffic}=d;
  assert(d.valid&&clock.startRtt>0&&clock.endRtt>0&&Math.max(clock.startRtt,clock.endRtt)<25&&Math.abs(clock.skew)<15);
  assert(p.live&&p.ended===1&&!p.helpers&&!p.alive);
  assert.equal(rows.length,48);
  assert.deepEqual(report(rows),d.summary);
  assert.equal(p.delivered,t.full+t.sparse+t.empty);
  assert.equal(t.regionRaw+t.regionDeltas+t.regionSkip,t.sparse);
  assert(t.pipeBytes<=t.rawBytes&&t.deltas===t.regionDeltas&&traffic.wire>=traffic.body);
  assert.equal(q.finalId,60);assert.equal(q.backwards,0);
  assert.equal(q.checks,q.unreadable+q.repeats+47);
  assert.deepEqual(q.finalGlyph,rows.at(-1).glyph);
  assert.equal(h.evicted+h.late+h.invalid+h.all.missing+h.all.incomplete+h.all.incompletePresent,0);
  assert.equal(h.first,1);assert.equal(h.last,h.retained);
  assert.equal(h.last,h.all.submitted);assert.equal(h.all.serials,h.all.submitted);
  assert.equal(h.all.presented,p.delivered);
  counts(h.all);
  let next=1;
  for(const part of h.windows){
    counts(part);
    assert.equal(part.first,next);assert.equal(part.last-part.first+1,part.serials);
    assert(part.serials>0&&part.serials<=512);next=part.last+1;
  }
  for(const k of Object.keys(h.all))assert.equal(sum(h.windows.map(a=>a[k])),h.all[k]);
  assert.equal(next,h.last+1);
  for(const [i,r] of rows.entries()){
    const {ms,source,glyph:g,timing:t,batch:b,queue:a,joined:j,priorSplit:w,stages:s,delivery}=r;
    assert.equal(r.id,idAt(i));
    assert(source&&Number.isFinite(ms)&&ms>=0&&g.diff===0&&g.inkLost===0&&g.error===4512);
    assert.equal(t.merged+1,b.count);
    assert.equal(a.known,b.count);
    assert(a.firstLowerMs>=0&&a.firstLowerMs<=a.maximum&&t.queueLowerMs<=a.maximum);
    assert(a.priorDecodeOverlapMs>=0&&b.decodeSpan>=b.decodeWork-1);
    assert.deepEqual(j,joinedTiming(t));
    assert(Math.abs(ms-t.toHeader-t.assembly-j.toDecoder-t.decode-t.ready-j.toCanvas)<.11);
    counts(w);counts(s.submit);counts(s.display);
    assert.equal(w.intervalUs,w.lockUs+w.gateUs+w.workUs+w.outsideSubmitUs);
    assert(w.mvsMinUs<=w.mvsMaxUs&&w.mvsMaxUs<=w.workUs);
    assert(Math.abs(t.toHeader-b.beginSpan-w.intervalUs/1000)<.051);
    assert(Math.abs(b.decodeWork-sum(Object.values(s.submit))/1000)<=b.count);
    if(!detail)assert.equal(delivery,null);
    else counts(delivery);
  }
  assert.deepEqual(c,{shown:48,timed:48,stages:48,prior:48,delivery:detail?48:0});
}
const stats=arr=>[arr.length,arr.filter(v=>v<=150).length,round(median(arr)),round(pct95(arr)),round(Math.max(...arr))];
const split=rows=>{
  const m=rows.filter(r=>phase(r.id)==='sustained');
  const med=f=>round(median(m.map(f))),total=f=>sum(m.map(f));
  const prior=k=>total(r=>r.priorSplit[k]);
  const a=prior('intervalUs'),b=total(r=>r.ms)*1000;
  const pct=(key,den=a)=>Math.round(prior(key)/den*10000)/100;
  const share=Object.fromEntries(['lockUs','gateUs','workUs','mvsMinUs','mvsMaxUs','outsideSubmitUs'].map(k=>[k,pct(k)]));
  const detail=m.filter(r=>r.delivery);
  return {still:stats(rows.filter(r=>phase(r.id)==='still').map(r=>r.ms)),
    onset:stats(rows.filter(r=>phase(r.id)==='onset').map(r=>r.ms)),
    sustained:stats(m.map(r=>r.ms)),after:stats(rows.filter(r=>phase(r.id)==='transition').map(r=>r.ms)),
    before:stats(m.map(r=>r.priorSplit.intervalUs/1000)),beforePct:round(a*100/b),
    share,mvsPct:[pct('mvsMinUs',b),pct('mvsMaxUs',b)],
    batchMvs:med(r=>r.stages.submit.mvsUs/1000),batchWait:med(r=>(r.stages.submit.lockUs+r.stages.submit.gateUs)/1000),
    toCanvas:med(r=>r.joined.toCanvas),split:detail.length?[detail.length,median(detail.map(r=>r.delivery.ipcMs)),median(detail.map(r=>r.delivery.drawMs))]:null,
    residual:stats(m.map(r=>r.ms-r.priorSplit.mvsMinUs/1000))};
};

const run=JSON.parse(await readFile(new URL('./live-87.json',import.meta.url),'utf8'));
function checkTrial(d){
  verify(d,true);
  assert.equal(chartOutcome(d,d.preview.delivered),'complete');
  const {reader:r,watch:w,traffic:t,history:h}=d;
  assert.equal(r.bytes,t.wire);assert.equal(r.buffered,0);
  assert.equal(r.peak,128*1024);assert(r.pauses>0);
  assert.equal(r.retryMs,-1);assert.equal(r.retryBytes,-1);
  assert.equal(w.enables,1);assert.equal(w.tickles,0);
  assert(w.firstMs>=0&&w.firstMs<2350&&w.longestMs>=w.tailMs&&w.longestMs<=t.ms);
  assert.equal(w.deltas,h.all.submitted-1);
  assert(w.reads>=w.deltas&&w.deltas>0);
  assert.equal(t.mvs,w.deltas);
  assert.equal(t.raw+t.zlib,0);
  for(const r of d.rows){
    assert(r.joined.toDecoder>=0&&r.joined.toCanvas>=0);
    assert.equal(r.joined.splitReversed,[r.timing.toMain,r.timing.toWorker,r.timing.toApp,r.timing.paint].some(n=>n<0));
  }
}
verify(baseline[0],false);
assert.equal(chartOutcome(baseline[1],baseline[1].preview.delivered),'initial-only');
checkTrial(run);
for(const bad of [r=>r.reader.retryMs=2350,r=>r.watch.deltas--,r=>r.history.all.mvsUs++,
  r=>r.rows[8].delivery.drawMs=-1,r=>r.rows[20].priorSplit.lockUs++,r=>r.rows[17].ms++,r=>r.rows.pop()]){
  const copy=structuredClone(run);bad(copy);assert.throws(()=>checkTrial(copy));
}
function digest(d){
  const {rows}=d,m=rows.filter(r=>phase(r.id)==='sustained');
  const groups=[10,11,12].map(pos=>m.filter(r=>r.id%16===pos));
  const series=groups.map(g=>({n:g.length,within:g.filter(r=>r.ms<=150).length,
    ms:round(median(g.map(r=>r.ms))),prior:round(median(g.map(r=>r.priorSplit.intervalUs/1000))),
    priorMvs:round(median(g.map(r=>r.priorSplit.mvsMinUs/1000)))}));
  const peak=m.reduce((a,b)=>a.ms>b.ms?a:b);
  return {...split(rows),series,all:stats(rows.map(r=>r.ms)),
    worst:[peak.id,peak.ms,peak.batch.count,peak.stages.submit.mvsUs],
    reversed:rows.filter(r=>r.joined.splitReversed).length,
    queue:round(median(m.map(r=>r.joined.toDecoder))),
    assembly:round(median(m.map(r=>r.timing.assembly)))};
}
const a=digest(baseline[0]),b=digest(run);
console.log('prior='+JSON.stringify(a));
console.log('trial='+JSON.stringify(b));
console.log('differencePct='+round(100*(a.sustained[2]-b.sustained[2])/a.sustained[2]));
console.log('baselineMisses='+baseline[1].rows.filter(r=>r.ms===null).length+' kept separately');
