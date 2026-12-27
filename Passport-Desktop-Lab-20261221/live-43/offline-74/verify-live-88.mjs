// Purely numeric replay. Real runs never require credentials to recheck.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {report,joinedTiming,chartOutcome} from './app/observe.mjs';
import {idAt,phase,median,sum,pct95} from '../offline-61/replay.mjs';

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


function validate(d,enhanced){
  verify(d,true);
  assert.equal(chartOutcome(d,d.preview.delivered),'complete');
  const {reader:r,watch:w,traffic:t,history:h,pressure:p,aligned:a}=d;
  counts(p);
  assert.equal(r.bytes,t.wire);assert.equal(r.buffered,0);
  assert.equal(r.peak,128*1024);assert(r.pauses>0);
  assert.equal(r.retryMs,-1);assert.equal(r.retryBytes,-1);
  assert.equal(w.enables,1);assert.equal(w.tickles,0);
  assert(w.firstMs>=0&&w.firstMs<2350&&w.longestMs>=w.tailMs&&w.longestMs<=t.ms);
  assert.equal(w.deltas,h.all.submitted-1);assert(w.reads>=w.deltas&&w.deltas>0);
  assert.equal(t.mvs,w.deltas);assert.equal(t.raw+t.zlib,0);
  assert.equal(a.inputs,h.last);assert.equal(a.outputs,d.preview.delivered);
  assert.equal(a.missing+a.alignedBack,0);assert.equal(a.minAlignedMs,0);
  assert(a.skewMs<50&&a.rawBack<=a.inputs&&a.minRawMs<=0);
  assert.equal(p.pauses,r.pauses);assert.equal(p.mvsBytes,t.body);
  assert(p.longestUs<=p.blockedUs&&p.blockedUs+p.resumeUs<=t.ms*1000);
  assert(p.savedBytes<=p.mvsBytes&&p.savedBytes>=0);
  if(!enhanced)assert.equal(p.savedBytes,0);
  for(const row of d.rows){
    const v=row.pressure;
    counts(v);
    assert(v.pauses<=p.pauses&&v.blockedUs<=p.blockedUs&&v.resumeUs<=p.resumeUs);
    assert(v.savedBytes<=v.mvsBytes&&v.savedBytes<=p.savedBytes&&v.mvsBytes<=p.mvsBytes);
    assert(row.timing.toMain>=0&&row.timing.toApp>=0&&row.timing.toWorker>=0);
  }
}
function digest(runs){
  const rows=runs.flatMap(d=>d.rows);
  const m=rows.filter(r=>phase(r.id)==='sustained');
  const sequence=[10,11,12].map(n=>stats(m.filter(r=>r.id%16===n).map(r=>r.ms)));
  const all=f=>sum(runs.map(f)),med=f=>round(median(m.map(f)));
  return {...split(rows),sequence,all:stats(rows.map(r=>r.ms)),count:all(d=>d.history.last),
    reversals:[all(d=>d.aligned.rawBack),all(d=>d.aligned.alignedBack)],
    traffic:all(d=>d.traffic.body),saved:all(d=>d.pressure.savedBytes),
    pressure:[all(d=>d.pressure.pauses),all(d=>d.pressure.blockedUs),all(d=>d.pressure.resumeUs)],
    previous:med(r=>r.priorSplit.mvsMinUs/1000),queued:med(r=>r.joined.toDecoder),
    batchBlock:med(r=>r.pressure.blockedUs/1000),batchInterval:med(r=>r.pressure.intervalUs/1000)};
}
const runs=JSON.parse(await readFile(new URL('./live-88.json',import.meta.url),'utf8'));
assert.equal(runs.length,4);
for(const [i,d] of runs.entries()){
  const enhanced=i===1||i===2;
  validate(d,enhanced);
  console.log('run',i+1,enhanced?'candidate':'baseline',JSON.stringify(digest([d])));
}
for(const bad of [r=>r.pressure.mvsBytes++,r=>r.reader.pauses++,r=>r.history.all.mvsUs++,
  r=>r.rows[8].delivery.drawMs=-1,r=>r.rows[20].priorSplit.lockUs++,r=>r.rows[17].ms++,
  r=>r.aligned.alignedBack++,r=>r.rows[0].pressure.savedBytes=1e9,r=>r.rows.pop()]){
  const copy=structuredClone(runs[1]);bad(copy);assert.throws(()=>validate(copy,true));
}
const group=(a,b)=>{
  const ds=[runs[a],runs[b]],summary=digest(ds);
  const total=f=>sum(ds.map(f));
  const updates=total(d=>d.traffic.mvs),work=total(d=>d.history.all.mvsUs);
  return {...summary,updates,work,usPerUpdate:round(work/updates),
    priorSeconds:round(sum(ds.flatMap(d=>d.rows.filter(r=>phase(r.id)==='sustained').map(r=>r.priorSplit.mvsMinUs)))/1e6),
    blockedPct:round(100*summary.pressure[1]/(total(d=>d.traffic.ms)*1000)),
    savedPct:round(100*summary.saved/summary.traffic)};
};
const a=group(0,3),b=group(1,2);
const peak=runs.slice(1,3).flatMap(d=>d.rows).filter(r=>phase(r.id)==='sustained')
  .reduce((x,y)=>x.ms>y.ms?x:y);
console.log('candidatePeak='+JSON.stringify({id:peak.id,ms:peak.ms,batch:peak.batch.count,
  priorMvs:peak.priorSplit.mvsMinUs/1000,batchMvs:peak.stages.submit.mvsUs/1000,
  spaceWait:peak.pressure.blockedUs/1000,canvas:peak.joined.toCanvas,draw:peak.delivery.drawMs}));
console.log('checks='+JSON.stringify({planned:runs.length*48,shown:runs.reduce((s,d)=>s+d.coverage.shown,0),
  backwards:sum(runs.map(d=>d.quality.backwards)),unreadable:sum(runs.map(d=>d.quality.unreadable)),
  extraSamples:sum(runs.map(d=>d.quality.checks)),inputs:a.count+b.count,
  badWall:a.reversals[0]+b.reversals[0],badAligned:a.reversals[1]+b.reversals[1]}));
console.log('baseline='+JSON.stringify(a));
console.log('candidate='+JSON.stringify(b));
console.log('medianChangePct='+round(100*(b.sustained[2]/a.sustained[2]-1)));
console.log('p95ChangePct='+round(100*(b.sustained[3]/a.sustained[3]-1)));
console.log('timingGate='+(b.sustained[1]>=23&&b.sustained[3]<=150));
