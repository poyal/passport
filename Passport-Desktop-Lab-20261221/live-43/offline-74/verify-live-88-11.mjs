// Recheck four view-only sessions without an endpoint or a password.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {phase,sum,median,pct95} from '../offline-61/replay.mjs';
import {shapeSummary} from './app/load-stats.mjs';
import {validate,deliveries} from './verify-live-88-4.mjs';
const runs=JSON.parse(await readFile(new URL('./live-88-11.json',import.meta.url),'utf8'));
const round=v=>Number(v.toFixed(3));
const motion=d=>d.rows.filter(r=>phase(r.id)==='sustained');
const stats=values=>[median(values),pct95(values),Math.max(...values)].map(round);
function shapes(d){
  assert.equal(d.shapeRows.length,d.history.last);
  const rows=d.shapeRows.map(row=>{
    assert.equal(row.length,7);
    const [fullRects,smallRects,partialRects,quantRects,rawRects,groupState,mvsUs]=row;
    assert.equal(fullRects+partialRects+quantRects+rawRects,1);
    assert.equal(groupState,0);
    return {fullRects,smallRects,partialRects,quantRects,rawRects,groupState,mvsUs};
  });
  assert.deepEqual(shapeSummary(rows,false),d.shapeSummary);
  assert.equal(d.history.all.mvsUs,d.shapeSummary.mvsUs);
  const {out,marked}=deliveries(d);
  assert.equal(marked.length,d.rows.length);
  assert.equal(d.creditSummary.grants,0);
  for(const {id,count,mvs,peak} of out){
    const times=rows.slice(id-count,id).map(r=>r.mvsUs);
    assert.equal(sum(times),mvs);assert.equal(Math.max(...times),peak);
  }
  return rows.length-out.at(-1).id;
}
const delay=rows=>{
  const times=rows.map(r=>r.ms);
  return [rows.length,rows.filter(r=>r.ms<=150).length,...stats(times)];
};
function describe(list){
  const rows=list.flatMap(d=>d.rows);
  const m=list.flatMap(motion),p=m.filter(r=>r.priorSplit);
  const input=list.flatMap(d=>d.shapeRows);
  function decode(t){
    const values=t.map(r=>r[6]/1000);
    return {n:t.length,ms:stats(values),sum:round(sum(values))};
  }
  const prior=p.map(r=>r.priorSplit.mvsMinUs/1000);
  const pct=k=>round(sum(p.map(r=>r.priorSplit[k]))/(10*sum(p.map(r=>r.ms))));
  const select=t=>delay(rows.filter(r=>phase(r.id)===t));
  return {all:delay(rows),motion:delay(m),still:select('still'),start:select('onset'),after:select('transition'),
    last:delay(m.filter(r=>r.id%16===12)),prev:[p.length,...stats(prior)],
    overlap:[pct('mvsMinUs'),pct('mvsMaxUs')],submitted:input.length,bytes:sum(list.map(d=>d.traffic.body)),
    stops:list.map(d=>d.discardedAtDeadline),missedPrior:rows.filter(r=>!r.priorSplit).map(r=>[r.id,round(r.timing.toHeader-r.batch.beginSpan)]),
    partial:decode(input.filter(v=>v[2])),large:decode(input.filter(v=>v[0]&&!v[1])),
    motionBody:sum(m.map(r=>r.pressure.mvsBytes)),batchMs:stats(m.map(r=>r.stages.submit.mvsUs/1000)),
    toCanvas:stats(m.map(r=>r.joined.toCanvas)),
    unreadable:sum(list.map(d=>d.quality.unreadable)),checks:sum(list.map(d=>d.quality.checks)),
    numbers:m.map(r=>r.ms)};
}
function check(d,i){
  assert.equal(d.chroma,[false,true,true,false][i]);
  assert([0,1].includes(d.discardedAtDeadline));
  validate(d,true,{allowEarlierBatch:true});
  const unshown=shapes(d);
  assert.equal(motion(d).length,12);
  console.log('run'+(i+1)+'='+JSON.stringify({...describe([d]),unshown}));
  for(const change of [a=>a.shapeRows.pop(),a=>a.shapeRows[1][6]++,a=>a.chroma=!a.chroma,
      a=>a.rows[0].priorSplit=null,a=>a.coverage.prior--,a=>a.rows[0].glyph.diff++]){
    const bad=structuredClone(d);change(bad);
    assert.throws(()=>{
      assert.equal(bad.chroma,d.chroma);
      validate(bad,true,{allowEarlierBatch:true});
      shapes(bad);
    });
  }
}
assert.equal(runs.length,4);
runs.forEach(check);
function pair(a,b){
  const x=motion(a),y=motion(b);
  assert(!a.chroma&&b.chroma);
  assert.deepEqual(x.map(r=>r.id),y.map(r=>r.id));
  const diff=x.map((r,i)=>round(y[i].ms-r.ms));
  const prev=x.flatMap((r,i)=>r.priorSplit&&y[i].priorSplit?
    [round((y[i].priorSplit.mvsMinUs-r.priorSplit.mvsMinUs)/1000)]:[]);
  return {diff,faster:diff.filter(n=>n<0).length,delta:round(median(diff)),
    prevCount:prev.length,prevDelta:round(median(prev))};
}
for(const [a,b] of [[0,1],[3,2]])console.log('pair='+JSON.stringify(pair(runs[a],runs[b])));
for(const chroma of [false,true]){
  const list=runs.filter(d=>d.chroma===chroma);
  console.log((chroma?'candidate':'base')+'='+JSON.stringify(describe(list)));
}
const detail=JSON.parse(await readFile(new URL('./detail-88-11.json',import.meta.url),'utf8'));
const [source]=JSON.parse(await readFile(new URL('./live-88-9.json',import.meta.url),'utf8'));
assert.equal(detail.length,2);
for(const [i,d] of detail.entries()){
  assert.equal(d.seed,8810+i);
  assert.equal(d.counts,source.shapeSummary.inputs);
  for(const a of [d.large,d.partial]){
    assert.equal(a.length,14);assert(a.every(x=>Number.isSafeInteger(x)&&x>=0));
    const [kind,n,total,copies,finish,flushes,inline,space,join,symbols,hits,ends,shortBits,longBits]=a;
    assert.equal(kind,a===d.large?0:2);
    assert.equal(n,kind?source.shapeSummary.partial:source.shapeSummary.full-source.shapeSummary.small);
    // Finish-before-copy can include inline rendering or waiting. Never add them.
    assert(total>0&&finish<=total&&inline+space+join<=total&&(!inline||flushes));
    if(!kind){
      assert.equal(symbols+hits+ends+shortBits+longBits,0);
      if(i)assert(copies>0&&finish>0&&flushes>0);
      else assert.equal(copies+finish,0);
    }else{
      assert.equal(copies+finish,0);
      assert.equal(ends,2*source.pathSummary.partial.refined);
      assert(ends<=hits&&hits<=symbols&&shortBits<=8*hits&&shortBits>=3*hits);
      assert.equal(longBits,10*(symbols-hits));
      assert.equal(i===0,hits===symbols);
    }
    console.log('detail='+JSON.stringify({seed:d.seed,kind,finishPct:round(100*finish/total),
      inlineMs:round(inline/1e6),joinMs:round(join/1e6),hitPct:symbols?round(100*hits/symbols):null,
      meanBits:symbols?round((shortBits+longBits)/symbols):null}));
  }
}
console.log('verified runs=4 markers=192 inputs='+sum(runs.map(d=>d.history.last))+
  ' prior='+sum(runs.map(d=>d.coverage.prior))+' mutations=24');
