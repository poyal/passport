// Only counters, marker timings and frame sizes. Offline replay needs no Mac.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {phase,sum,median,pct95} from '../offline-61/replay.mjs';
import {pathSummary,shapeSummary,markerCheckpoint} from './app/load-stats.mjs';
import {TrialHistory} from './app/history.ts';
import {validate,deliveries,digest} from './verify-live-88-4.mjs';

const runs=JSON.parse(await readFile(new URL('./live-88-9.json',import.meta.url),'utf8'));
const round=v=>Number(v.toFixed(3));
const pct=(a,b)=>b?round(a*100/b):null;
const total=(rows,k)=>sum(rows.map(r=>r[k]));
const keys=['fullTiles','parsed','dcReads','unitHits','acBlocks','partialTiles',
  'skipped','refined','narrow','spaceUs','joinUs','bytes'];
function checkRows(d){
  const t={};
  assert.equal(d.shapeRows.length,d.pathRows.length);
  for(const [i,a] of d.pathRows.entries()){
    const b=d.shapeRows[i];
    assert.equal(a.length,keys.length);assert.equal(b.length,7);
    assert([...a,...b].every(x=>Number.isSafeInteger(x)&&x>=0));
    const [fullRects,smallRects,partialRects,quantRects,rawRects,groupState,mvsUs]=b;
    assert.equal(fullRects+partialRects+quantRects+rawRects,1);
    const [full,parsed,dc,units,blocks,part,skip,refine,narrow,space,join,bytes]=a;
    assert(units<=dc&&dc<=parsed&&parsed<=full&&blocks<=15*parsed);
    assert(skip%4===0&&skip+refine<=part&&narrow<=refine&&space+join<=mvsUs);
    assert.equal(!!full,!!fullRects);assert.equal(!!part,!!partialRects);
    assert.equal(!!bytes,!rawRects);
    t[i+1]={fullRects,smallRects,partialRects,quantRects,rawRects,groupState,mvsUs,
      ...Object.fromEntries(keys.map((k,j)=>[k,a[j]]))};
  }
  assert.deepEqual(shapeSummary(t,false),d.shapeSummary);
  assert.deepEqual(pathSummary(t,d.rows),d.pathSummary);
  const all=Object.values(t),moving=[];
  let prev=0;
  for(const r of d.rows){
    const id=r.credit[0],begin=id-r.batch.count;
    assert(begin>=prev&&id<=all.length&&begin<id);
    const group=all.slice(begin,id);
    assert.equal(total(group,'mvsUs'),r.stages.submit.mvsUs);
    assert.equal(total(group,'bytes'),r.pressure.mvsBytes);
    if(phase(r.id)==='sustained')moving.push(...group);
    prev=id;
  }
  assert.equal(moving.length,d.pathSummary.moving.inputs);
  return {all,moving};
}
function group(rows){
  const all=k=>total(rows,k);
  const dist=k=>{const v=rows.map(r=>r[k]);return [median(v),pct95(v),Math.max(...v)]};
  const waits=all('joinUs')+all('spaceUs');
  return {inputs:rows.length,bytes:all('bytes'),mvsUs:all('mvsUs'),
    tiles:dist('tiles'),sizes:dist('bytes'),timeUs:dist('mvsUs'),
    bytesPerTile:round(all('bytes')/all('tiles')),freshPct:pct(all('parsed'),all('fullTiles')),
    dcAttemptPct:pct(all('dcReads'),all('parsed')),hitPct:pct(all('unitHits'),all('dcReads')),
    blocksPer100:pct(all('acBlocks'),all('parsed')),skipPct:pct(all('skipped'),all('partialTiles')),
    refinePct:pct(all('refined'),all('partialTiles')),narrowPct:pct(all('narrow'),all('refined')),
    waits,waitPct:pct(waits,all('mvsUs')),waitMax:Math.max(...rows.map(r=>r.joinUs+r.spaceUs))};
}
function describe(rows){
  const res={};
  for(const r of rows){
    if(!r.fullTiles&&!r.partialTiles)continue;
    const kind=r.partialTiles?'partial':r.smallRects?'small':'large';
    (res[kind]??=[]).push({...r,tiles:r.fullTiles+r.partialTiles});
  }
  return Object.fromEntries(Object.entries(res).map(([k,a])=>[k,group(a)]));
}
assert.equal(runs.length,1);
const [d]=runs;
validate(d,true);
assert.equal(d.discardedAtDeadline,0);
assert.equal(d.creditSummary.grants,0);
const {all,moving}=checkRows(d);
assert.equal(all.length,d.history.last);
assert.equal(d.pathSummary.all.mvsUs,d.history.all.mvsUs);
assert.equal(total(all,'bytes'),d.traffic.body);
assert.equal(total(all.filter(r=>r.bytes>262144),'bytes'),d.pressure.savedBytes);
let cumulative=0;
const original=Object.fromEntries(all.map((r,i)=>[i+1,{...r,mvsBytes:(cumulative+=r.bytes)}]));
const prefix=markerCheckpoint(original,d.rows);
const end=d.rows.at(-1).credit[0];
assert.deepEqual(prefix.pathRows,d.pathRows.slice(0,end));
assert.deepEqual(prefix.shapeRows,d.shapeRows.slice(0,end));
assert.deepEqual(prefix.pathSummary.moving,d.pathSummary.moving);
assert.throws(()=>markerCheckpoint({...original,1:undefined},d.rows));
assert.throws(()=>markerCheckpoint(original,[]));
assert.throws(()=>markerCheckpoint(original,[{credit:[all.length+1]}]));
const {out,marked}=deliveries(d);
assert.equal(marked.length,48);
for(const {id,count,mvs,peak} of out){
  const times=all.slice(id-count,id).map(r=>r.mvsUs);
  assert.equal(sum(times),mvs);assert.equal(Math.max(...times),peak);
}
console.log('timing='+JSON.stringify(digest([d])));
console.log('all='+JSON.stringify(describe(all)));
console.log('moving='+JSON.stringify(describe(moving)));
for(const mutate of [a=>a.pop(),a=>a[1][3]=a[1][2]+1,a=>a[1][6]=1,
    a=>a[1][9]=1e9,a=>a[1][11]=-1,a=>a.reverse(),a=>a[d.rows[0].credit[0]-1][11]++]){
  const bad=structuredClone(d.pathRows);mutate(bad);
  assert.throws(()=>checkRows({...d,pathRows:bad}));
}
const h=new TrialHistory(true);
h.line('discardedAtDeadline 1','worker');
assert.equal(h.discardedAtDeadline,0);
h.line('discardedAtDeadline 1','helper');
assert.equal(h.discardedAtDeadline,1);
h.line('discardedAtDeadline 1','helper');
h.line('discardedAtDeadline 9','helper');
assert.equal(h.summary().invalid,2);
// First attempt has marker results only. Never pool it with the completed run.
const first=JSON.parse(await readFile(new URL('./incomplete-88-9.json',import.meta.url),'utf8'));
assert(first.valid&&first.coverage.shown===48&&first.markers.length===48);
let last=0;
for(const [i,[id,ms,serial,diff,lost]] of first.markers.entries()){
  assert.equal(id,d.rows[i].id);assert(Number.isFinite(ms)&&ms>=0&&serial>last);
  assert.equal(diff+lost,0);last=serial;
}
const times=first.markers.filter(([id])=>phase(id)==='sustained').map(r=>r[1]);
assert.equal(times.length,12);
assert.equal(Number(median(times).toFixed(1)),first.summary.sustained.p50);
assert.equal(pct95(times),first.summary.sustained.p95);
console.log('verified inputs='+all.length+' moving='+moving.length+' groups='+out.length+' markers=48 incomplete=1');
