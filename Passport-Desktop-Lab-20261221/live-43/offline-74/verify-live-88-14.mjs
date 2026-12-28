// Recheck four view-only sessions without an endpoint or a password.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {phase,sum,median,pct95} from '../offline-61/replay.mjs';
import {shapeSummary} from './app/load-stats.mjs';
import {validate,deliveries} from './verify-live-88-4.mjs';
const runs=JSON.parse(await readFile(new URL('./live-88-14.json',import.meta.url),'utf8'));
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
// Durations here are from the browser's motion markers. In the chart
// summary "timely" uses 850 ms. Use the raw times for the 150 ms goal.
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
  assert(p.length>0);
  const prior=p.map(r=>r.priorSplit.mvsMinUs/1000);
  const pct=k=>round(sum(p.map(r=>r.priorSplit[k]))/(10*sum(p.map(r=>r.ms))));
  const select=t=>delay(rows.filter(r=>phase(r.id)===t));
  const seq=[10,11,12].map(id=>delay(m.filter(r=>r.id%16===id)));
  const avg=k=>round(sum(list.map(d=>d.history.all[k]))/list.length/1000);
  const through={lock:avg('lockUs'),gate:avg('gateUs'),mvs:avg('mvsUs'),write:avg('writeUs')};
  const byStage={priorUsable:p.length,intervalMs:stats(p.map(r=>r.priorSplit.intervalUs/1000)),
    toDecoder:stats(m.map(r=>r.joined.toDecoder)),ready:stats(m.map(r=>r.timing.ready)),
    arrivalSpan:stats(m.map(r=>r.batch.beginSpan)),queueMax:stats(m.map(r=>r.queue.maximum))};
  return {seq,through,byStage,all:delay(rows),motion:delay(m),still:select('still'),start:select('onset'),after:select('transition'),
    last:delay(m.filter(r=>r.id%16===12)),prev:[p.length,...stats(prior)],
    overlap:[pct('mvsMinUs'),pct('mvsMaxUs')],submitted:input.length,bytes:sum(list.map(d=>d.traffic.body)),
    stops:list.map(d=>d.discardedAtDeadline),missedPrior:rows.filter(r=>!r.priorSplit).map(r=>[r.id,round(r.timing.toHeader-r.batch.beginSpan)]),
    partial:decode(input.filter(v=>v[2])),large:decode(input.filter(v=>v[0]&&!v[1])),
    motionBody:sum(m.map(r=>r.pressure.mvsBytes)),batchMs:stats(m.map(r=>r.stages.submit.mvsUs/1000)),
    toCanvas:stats(m.map(r=>r.joined.toCanvas)),
    unreadable:sum(list.map(d=>d.quality.unreadable)),checks:sum(list.map(d=>d.quality.checks)),
    numbers:m.map(r=>r.ms)};
}

// For a fixed three prior output groups, keep both summed work and work
// per input. The number of inputs per group changes with the receiver.
// This window is independent of the timestamp-clipped priorSplit interval.
function windows(list){
  const motionParts=[],stopParts=[];
  for(const d of list){
    const ids=d.creditRows.map(a=>a[0]);
    const seen=new Set();
    for(const row of motion(d)){
      const j=ids.indexOf(row.credit[0]);
      assert(j>=4);
      assert.equal(ids[j]-ids[j-1],row.batch.count);
      for(let k=j-3;k<=j;k++){assert(!seen.has(k));seen.add(k);}
      const item={previous:d.shapeRows.slice(ids[j-4],ids[j-1]),current:d.shapeRows.slice(ids[j-1],ids[j])};
      motionParts.push(item);
      if(row.id%16===12)stopParts.push(item);
    }
  }
  function aggregate(groups,k){
    const rows=groups.flatMap(g=>g[k]);
    const ms=a=>sum(a.map(r=>r[6]))/1000;
    const large=rows.filter(r=>r[0]&&!r[1]),partial=rows.filter(r=>r[2]);
    const cost=a=>({inputs:a.length,totalMs:round(ms(a)),meanMs:a.length?round(ms(a)/a.length):null});
    return {windows:groups.length,n:rows.length,ms:round(ms(rows)),groupMs:stats(groups.map(g=>ms(g[k]))),
      large:cost(large),partial:cost(partial),partialPct:round(100*ms(partial)/ms(rows))};
  }
  return {motion:aggregate(motionParts,'current'),prior:aggregate(motionParts,'previous'),
    last:aggregate(stopParts,'current'),beforeLast:aggregate(stopParts,'previous')};
}
function check(d,i){
  assert.equal(d.batchCopies,[false,true,true,false][i]);
  assert([0,1].includes(d.discardedAtDeadline));
  validate(d,true,{allowEarlierBatch:true});
  const unshown=shapes(d);
  assert.equal(d.summary.all.shown,48);
  assert.equal(d.quality.backwards,0);
  assert.equal(motion(d).length,12);
  const report=describe([d]);
  console.log('run'+(i+1)+'='+JSON.stringify({...report,unshown,
    output:d.preview.delivered,trafficMs:d.traffic.ms,compared:windows([d]),submittedMs:d.history.all.mvsUs/1000}));
  for(const change of [a=>a.shapeRows.pop(),a=>a.shapeRows[1][6]++,a=>a.batchCopies=!a.batchCopies,
      a=>a.rows[0].ms++,a=>a.coverage.prior--,a=>a.rows[0].glyph.diff++,a=>a.creditRows[2][9]++,a=>a.preview.alive++]){
    const bad=structuredClone(d);change(bad);
    assert.throws(()=>{
      assert.equal(bad.batchCopies,d.batchCopies);
      validate(bad,true,{allowEarlierBatch:true});
      shapes(bad);
    });
  }
}
assert.equal(runs.length,4);
runs.forEach(check);
function pair(a,b){
  const x=motion(a),y=motion(b);
  assert(!a.batchCopies&&b.batchCopies);
  assert.deepEqual(x.map(r=>r.id),y.map(r=>r.id));
  const diff=x.map((r,i)=>round(y[i].ms-r.ms));
  const prev=x.flatMap((r,i)=>r.priorSplit&&y[i].priorSplit?
    [round((y[i].priorSplit.mvsMinUs-r.priorSplit.mvsMinUs)/1000)]:[]);
  return {diff,last:x.flatMap((r,i)=>r.id%16===12?[diff[i]]:[]),faster:diff.filter(n=>n<0).length,delta:round(median(diff)),
    prevCount:prev.length,prevDelta:round(median(prev))};
}
for(const [a,b] of [[0,1],[3,2]])console.log('pair='+JSON.stringify(pair(runs[a],runs[b])));
for(const batchCopies of [false,true]){
  const list=runs.filter(d=>d.batchCopies===batchCopies);
  console.log((batchCopies?'candidate':'base')+'='+JSON.stringify({...describe(list),compared:windows(list),presented:sum(list.map(d=>d.preview.delivered))}));
}

// Paired sensitivity check only. Output batches may carry different amounts
// of data even for the same chart marker. Keep all observations in the primary result.
const pairs=[[0,1],[3,2]].flatMap(([i,j])=>motion(runs[i]).map((a,k)=>{
  const b=motion(runs[j])[k];assert.equal(a.id,b.id);
  return {a,b,segment:i*4+Math.floor(k/3)};
}));
const delta=rows=>round(median(rows.map(r=>r.b.ms))-median(rows.map(r=>r.a.ms)));
function spread(sets){
  const diffs=sets.map(delta);
  return {sets:sets.length,min:Math.min(...diffs),max:Math.max(...diffs),positive:diffs.filter(v=>v>0).length};
}
const omit=i=>pairs.filter((_,j)=>j!==i);
const twice=pairs.flatMap((_,i)=>pairs.slice(i+1).map(other=>omit(i).filter(p=>p!==other)));
const segments=[...new Set(pairs.map(r=>r.segment))];
assert.equal(segments.length,8);
const whole=segments.map(n=>pairs.filter(p=>p.segment!==n));
const byBytes=pairs.toSorted((x,y)=>Math.max(y.a.pressure.mvsBytes,y.b.pressure.mvsBytes)-
  Math.max(x.a.pressure.mvsBytes,x.b.pressure.mvsBytes));
const deltaRows=set=>({base:delay(set.map(p=>p.a)),candidate:delay(set.map(p=>p.b)),delta:delta(set)});
const bytes=x=>sum(x.map(r=>r.pressure.mvsBytes));
const means=pairs.map(({a,b})=>round(b.ms-a.ms));
console.log('sensitivity='+JSON.stringify({n:pairs.length,difference:delta(pairs),faster:means.filter(v=>v<0).length,
  tied:means.filter(v=>v===0).length,pairedMedian:median(means),
  motionBytes:[bytes(pairs.map(p=>p.a)),bytes(pairs.map(p=>p.b))],
  maxBytes:byBytes.slice(0,2).map(({a,b})=>[a.id,a.pressure.mvsBytes,b.pressure.mvsBytes,a.ms,b.ms]),
  excludeLargest:deltaRows(byBytes.slice(1)),excludeTwo:deltaRows(byBytes.slice(2)),
  omitOne:spread(pairs.map((_,i)=>omit(i))),omitTwo:spread(twice),omitSegment:spread(whole)}));
// Independent reverse walk from the destination. A copied row can be
// read again by a later row before the 8x8 copy completes.
const probe=JSON.parse(await readFile(new URL('./partial-88-14.json',import.meta.url),'utf8'));
assert.equal(probe.orderedMatches,64);
assert.equal(probe.changedPixels.length,8);
for(let dy=0;dy<8;dy++){
  assert.equal(probe.changedPixels[dy].length,8);
  for(let dx=0;dx<8;dx++){
    let diff=0;
    for(let x=0;x<8;x++)for(let y=0;y<8;y++){
      const stepsToTop=Math.floor(y/(8-dy));
      if(x+stepsToTop*dx>=8)diff++;
    }
    assert.equal(probe.changedPixels[dy][dx],diff);
  }
}
const pixels=probe.changedPixels.flat();
console.log('partialSources='+JSON.stringify({ordered:probe.orderedMatches,unsafe:pixels.filter(x=>x>0).length,
  maxPixels:Math.max(...pixels),totalPixels:sum(pixels)}));
console.log('verified runs='+runs.length+' markers='+sum(runs.map(d=>d.rows.length))+
  ' inputs='+sum(runs.map(d=>d.history.last))+' deliveries='+sum(runs.map(d=>d.preview.delivered))+
  ' malformedRejected='+runs.length*8);
