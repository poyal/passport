// Purely numeric replay. Real runs never require credentials to recheck.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {report,joinedTiming,chartOutcome} from './app/observe.mjs';
import {idAt,phase,median,sum,pct95} from '../offline-61/replay.mjs';
const data=JSON.parse(await readFile(new URL('./live-86-2.json',import.meta.url),'utf8'));
const round=v=>Math.round(v*10)/10;
const counts=o=>assert(Object.values(o).every(n=>Number.isSafeInteger(n)&&n>=0));
const numeric=o=>{
  if(o===null||typeof o==='boolean'||Number.isFinite(o))return;
  assert(typeof o==='object');
  Object.values(o).forEach(numeric);
};
function verify(d,index){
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
    if(index===0)assert.equal(delivery,null);
    else counts(delivery);
  }
  assert.deepEqual(c,{shown:48,timed:48,stages:48,prior:48,delivery:index?48:0});
}
const initial=d=>{
  numeric(d);
  const {history:h,summary:a,preview:p,quality:q,rows,coverage:c,traffic:w}=d;
  assert(d.valid&&p.live&&p.ended===1&&!p.alive&&!p.helpers);
  assert.equal(rows.length,48);
  assert.deepEqual(report(rows),a);
  assert.equal(chartOutcome(d,p.delivered),'initial-only');
  assert.equal(p.delivered,1);
  assert.equal(h.all.serials,1);
  assert.equal(h.all.presented,1);
  assert.equal(h.all.mvsUs,0);
  assert.equal(h.all.missing+h.all.incomplete+h.invalid+h.late,0);
  assert.equal(w.mvs+w.body+w.raw+w.zlib,0);
  assert(w.ms>=60000&&w.wire>0);
  assert.equal(q.finalId,0);
  for(const [i,r] of rows.entries())assert(r.id===idAt(i)&&r.source&&r.ms===null&&r.glyph===null);
  assert(Object.values(c).every(v=>v===0));
};
const complete=[];
for(const [i,d] of data.entries()){
  const outcome=chartOutcome(d,d.preview.delivered);
  if(outcome==='complete'){
    verify(d,i);
    complete.push(d);
  }else initial(d);
  if(d.watch){
    const w=d.watch;
    assert.equal(w.deltas,d.history.all.serials-1);
    assert(w.reads>=w.deltas&&w.enables>=1&&w.tickles<=w.reads);
    assert(w.longestMs>=w.tailMs);
    assert(w.deltas>0?w.firstMs>=0&&w.firstMs<=w.longestMs:w.firstMs===-1);
  }
  console.log('trial',i+1,outcome,d.coverage.shown,d.traffic.wire,d.history.last);
}
assert.equal(data.length,2);
assert.equal(complete.length,1);
assert.equal(data[1].traffic.wire,50);
for(const change of [x=>x.rows[0].priorSplit.gateUs++,x=>x.history.all.serials++,x=>x.rows[3].glyph.diff++,x=>x.rows[5].ms++]){
  const copy=structuredClone(data[0]);change(copy);assert.throws(()=>verify(copy,0));
}
const altered=structuredClone(data[1]);altered.traffic.mvs++;assert.throws(()=>initial(altered));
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
for(const run of complete)console.log('run='+JSON.stringify(split(run.rows)));
console.log('pooled='+JSON.stringify(split(complete.flatMap(d=>d.rows))));
for(const name of ['all','sustained']){
  const list=data.flatMap(d=>d.rows).filter(r=>name==='all'||phase(r.id)===name);
  const ok=list.filter(r=>r.source&&r.ms!==null);
  console.log(name,'planned',list.length,'shown',ok.length,'within150',ok.filter(r=>r.ms<=150).length);
}
