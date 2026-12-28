// Recheck four view-only sessions without an endpoint or a password.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {phase,sum,median,pct95} from '../offline-61/replay.mjs';
import {shapeSummary} from './app/load-stats.mjs';
import {validate,deliveries} from './verify-live-88-4.mjs';
import {chartOutcome,report} from './app/observe.mjs';
const attempts=JSON.parse(await readFile(new URL('./live-88-17.json',import.meta.url),'utf8'));
assert.deepEqual(attempts.map(d=>d.complete),[true,true,true,false,true]);
const runs=attempts.filter(d=>d.complete);
const round=v=>Number(v.toFixed(3));
const motion=d=>d.rows.filter(r=>phase(r.id)==='sustained');
const stats=values=>[median(values),pct95(values),Math.max(...values)].map(round);
// Process CPU deltas are divided by elapsed time, so 100% is one
// logical CPU. Includes the test Electron process tree, not the driver.
function usage(d){
  const rows=d.resources;
  assert.equal(d.monitorExit,0);
  assert(rows.length>=30&&rows.length<=80);
  const first=rows[0],last=rows.at(-1);
  for(const [i,row] of rows.entries()){
    assert(row.length===7&&row.every(n=>Number.isSafeInteger(n)&&n>=0));
    for(const j of [1,3,5]){
      assert(row[j+1]>0);
      if(i>0)assert(row[j]>=rows[i-1][j]);
    }
    if(i>0)assert(row[0]>rows[i-1][0]);
  }
  const elapsed=last[0]-first[0];
  assert(elapsed>30000&&elapsed<=d.traffic.ms+1000);
  const cpuMs=[1,3,5].map(j=>last[j]-first[j]);
  const cpuPct=[...cpuMs,sum(cpuMs)].map(x=>round(100*x/elapsed));
  const peakMiB=[2,4,6,0].map(j=>round(Math.max(...rows.map(a=>j?a[j]:a[2]+a[4]+a[6]))/1024));
  const gaps=rows.slice(1).map((r,i)=>r[0]-rows[i][0]);
  return {samples:rows.length,elapsed,intervalMs:stats(gaps),cpuMs,cpuPct,peakMiB,
    wireMiB:round(d.traffic.wire/1048576),mbps:round(0.008*d.traffic.wire/d.traffic.ms)};
}
function grouped(list){
  const rows=list.map(usage);
  const cpuPct=[0,1,2,3].map(i=>round(100*sum(rows.map(r=>i<3?r.cpuMs[i]:sum(r.cpuMs)))/sum(rows.map(r=>r.elapsed))));
  const peakMiB=[0,1,2,3].map(i=>Math.max(...rows.map(r=>r.peakMiB[i])));
  const total=sum(list.map(d=>d.traffic.wire));
  return {cpuPct,peakMiB,wireMiB:round(total/1048576),mbps:round(.008*total/sum(list.map(d=>d.traffic.ms)))};
}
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
  assert.equal(marked.length,d.summary.all.shown);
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
    const cost=a=>({inputs:a.length,totalMs:round(ms(a)),p95Ms:a.length?round(pct95(a.map(v=>v[6]))/1000):null,meanMs:a.length?round(ms(a)/a.length):null});
    return {windows:groups.length,n:rows.length,ms:round(ms(rows)),groupMs:stats(groups.map(g=>ms(g[k]))),
      large:cost(large),partial:cost(partial),partialPct:round(100*ms(partial)/ms(rows))};
  }
  return {motion:aggregate(motionParts,'current'),prior:aggregate(motionParts,'previous'),
    last:aggregate(stopParts,'current'),beforeLast:aggregate(stopParts,'previous')};
}
function check(d,i){
  assert.equal(d.batchCopies,false);
  const resources=usage(d);
  assert.equal(d.partialCopies,[false,true,true,false][i]);
  assert([0,1].includes(d.discardedAtDeadline));
  validate(d,true,{allowEarlierBatch:true});
  const unshown=shapes(d);
  assert.equal(d.summary.all.shown,48);
  assert.equal(d.quality.backwards,0);
  assert.equal(motion(d).length,12);
  const report=describe([d]);
  console.log('run'+(attempts.indexOf(d)+1)+'='+JSON.stringify({...report,resources,unshown,
    output:d.preview.delivered,trafficMs:d.traffic.ms,compared:windows([d]),submittedMs:d.history.all.mvsUs/1000}));
  for(const change of [a=>a.shapeRows.pop(),a=>a.shapeRows[1][6]++,a=>a.partialCopies=!a.partialCopies,
      a=>a.rows[0].ms++,a=>a.coverage.prior--,a=>a.rows[0].glyph.diff++,a=>a.creditRows[2][9]++,a=>a.preview.alive++,
      a=>a.resources[1][1]=-1,a=>a.resources[2][0]=0,a=>a.monitorExit=1,a=>a.batchCopies=true]){
    const bad=structuredClone(d);change(bad);
    assert.throws(()=>{
      assert.equal(bad.partialCopies,d.partialCopies);
      assert.equal(bad.batchCopies,false);usage(bad);
      validate(bad,true,{allowEarlierBatch:true});
      shapes(bad);
    });
  }
}
function checkIncomplete(d){
  assert(!d.complete&&!d.batchCopies&&!d.partialCopies&&d.valid);
  assert.equal(chartOutcome(d,d.preview.delivered),'incomplete');
  assert.deepEqual(report(d.rows),d.summary);
  assert.equal(d.summary.all.confirmed,48);
  assert.deepEqual(d.rows.filter(r=>r.ms===null).map(r=>r.id),[57,58,59,60]);
  assert(d.rows.slice(0,44).every(r=>Number.isFinite(r.ms)&&r.ms>=0&&r.source&&r.glyph.diff===0&&!r.glyph.inkLost));
  assert.equal(d.preview.alive+d.preview.helpers+d.history.all.missing+d.history.invalid+d.quality.backwards,0);
  assert.equal(d.preview.ended,1);
  assert.equal(d.quality.finalId,56);
  assert.equal(d.watch.tailMs,21938);
  assert.equal(d.watch.longestMs,d.watch.tailMs);
  assert.equal(d.watch.deltas+1,d.history.last);
  assert.equal(d.aligned.inputs,d.history.last);
  assert.equal(d.aligned.outputs,d.preview.delivered);
  assert.equal(d.reader.bytes,d.traffic.wire);
  assert.equal(d.reader.buffered+d.discardedAtDeadline+d.aligned.missing,0);
  assert.equal(shapes(d),0);
  assert.equal(d.history.all.submitted,d.history.all.serials);
  assert.equal(d.creditRows.at(-1)[0],d.history.last);
  console.log('incomplete='+JSON.stringify({shown:d.summary.all.shown,tailMs:d.watch.tailMs,
    finalId:d.quality.finalId,inputs:d.history.last,outputs:d.preview.delivered,resources:usage(d)}));
}
checkIncomplete(attempts[3]);
assert.equal(runs.length,4);
runs.forEach(check);
function pair(a,b){
  const x=motion(a),y=motion(b);
  assert(!a.partialCopies&&b.partialCopies);
  assert.deepEqual(x.map(r=>r.id),y.map(r=>r.id));
  const diff=x.map((r,i)=>round(y[i].ms-r.ms));
  const prev=x.flatMap((r,i)=>r.priorSplit&&y[i].priorSplit?
    [round((y[i].priorSplit.mvsMinUs-r.priorSplit.mvsMinUs)/1000)]:[]);
  return {diff,last:x.flatMap((r,i)=>r.id%16===12?[diff[i]]:[]),faster:diff.filter(n=>n<0).length,delta:round(median(diff)),
    prevCount:prev.length,prevDelta:round(median(prev))};
}
for(const [a,b] of [[0,1],[3,2]])console.log('pair='+JSON.stringify(pair(runs[a],runs[b])));
for(const partialCopies of [false,true]){
  const list=runs.filter(d=>d.partialCopies===partialCopies);
  console.log((partialCopies?'candidate':'base')+'='+JSON.stringify({...describe(list),resources:grouped(list),compared:windows(list),presented:sum(list.map(d=>d.preview.delivered))}));
}

// Compare inside the originally planned four attempts too. Keep this
// separate from the completed-session measurements. No imputation.
const original=attempts.slice(0,4);
const shared=motion(original[0]).map(r=>r.id).filter(id=>original.every(d=>d.rows.some(r=>r.id===id&&r.ms!==null)));
assert.equal(shared.length,9);
const same=original.map(d=>delay(motion(d).filter(r=>shared.includes(r.id))));
const pooled=[false,true].map(on=>delay(original.filter(d=>d.partialCopies===on)
  .flatMap(d=>motion(d).filter(r=>shared.includes(r.id)))));
console.log('same='+JSON.stringify({ids:shared,same,pooled}));
console.log('verified runs='+runs.length+' markers='+sum(runs.map(d=>d.rows.length))+
  ' inputs='+sum(runs.map(d=>d.history.last))+' deliveries='+sum(runs.map(d=>d.preview.delivered))+
  ' malformedRejected='+runs.length*12);
