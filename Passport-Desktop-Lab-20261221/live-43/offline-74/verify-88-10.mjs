// Recompute all workload totals and timings from the retained numeric records.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,sum,phase} from '../offline-61/replay.mjs';
import {plan,live} from './replay-88-10.mjs';
const data=JSON.parse(await readFile(new URL('./replay-88-10.json',import.meta.url),'utf8'));
const round=x=>Number(x.toFixed(3));
const us=x=>round(x/1e6);
const kinds=plan.map(r=>r[0]);
const ids=live.creditRows.map(r=>r[0]);
const moving=live.rows.filter(r=>phase(r.id)==='sustained').map(r=>{
  const index=ids.indexOf(r.credit[0]);
  assert(index>=6&&ids[index]-ids[index-1]===r.batch.count);
  return index;
});
assert.equal(moving.length,12);
assert.equal(sum(moving.map(i=>ids[i]-ids[i-1])),82);
assert.deepEqual([0,1,2,3,4].map(k=>kinds.filter(v=>v===k).length),[337,155,1647,1,1]);
assert.equal(sum(plan.map(r=>r.at(-1))),126266770);
for(const [i,k] of ['fullTiles','parsed','dcReads','unitHits','acBlocks','partialTiles','skipped','refined','narrow'].entries()){
  assert.equal(sum(plan.map(r=>r[1+i])),live.pathSummary.all[k]);
  assert.equal(sum(moving.map(j=>sum(plan.slice(ids[j-1],ids[j]).map(r=>r[i+1])))),live.pathSummary.moving[k]);
}
const times=v=>[median(v),pct95(v),Math.max(...v)].map(us);
function breakdown(a){
  // The raw setup and quantizer are not part of the MVS decode comparison.
  assert.equal(a.length,plan.length);
  assert(a.every(n=>Number.isSafeInteger(n)&&n>=0));
  const pick=k=>a.filter((v,i)=>kinds[i]===k);
  const large=pick(0),partial=pick(2);
  // Actual input order and display boundaries. No synthetic arrival timestamps.
  const prev=n=>moving.map(i=>sum(a.slice(ids[i-1-n],ids[i-1])));
  const shown=moving.map(i=>sum(a.slice(ids[i-1],ids[i])));
  return {total:sum(a.slice(2)),large,partial,shown,before:prev(3),one:prev(1),five:prev(5)};
}
function describe(runs){
  const rows=runs.map(breakdown),totals=rows.map(v=>us(v.total));
  const flat=k=>rows.flatMap(r=>r[k]);
  const avg=k=>us(sum(flat(k))/rows.length);
  return {totals,mean:us(sum(rows.map(r=>r.total))/rows.length),large:times(flat('large')),
    partial:times(flat('partial')),largeSum:avg('large'),partialSum:avg('partial'),
    before:times(flat('before')),shown:times(flat('shown')),one:times(flat('one')),five:times(flat('five'))};
}
const early=live.shapeRows.map(r=>1000*r[6]);
console.log('live='+JSON.stringify(describe([early])));
const orders=['0123443210','4301221034'];
function check(record,index){
  const {seed,runs,threads,counters,checked,arms,symbols,rejected}=record;
  assert.equal(seed,8810+index);assert.equal(threads,3);
  assert.equal(counters,2141);assert.equal(checked,2141);assert.equal(arms,5);
  assert.equal(symbols,196608);assert.equal(rejected,115181);
  assert.equal(runs.length,10);
  assert.equal(runs.map(r=>r[0]).join(''),orders[index]);
  const report=[];
  for(let k=0;k<=4;k++){
    const a=runs.filter(r=>r[0]===k).map(r=>r.slice(1));
    assert.equal(a.length,2);
    report.push(describe(a));
  }
  return report;
}
const change=(base,v)=>round(100*(v/base-1));
assert.equal(data.length,2);
for(const [i,record] of data.entries()){
  const report=check(record,i);
  const base=report[0];
  for(const [mode,v] of report.entries()){
    const pct=[change(base.mean,v.mean),change(base.largeSum,v.largeSum),
      change(base.partialSum,v.partialSum),change(base.before[0],v.before[0])];
    console.log(record.seed,mode,JSON.stringify({...v,pct}));
  }
  for(const mutate of [a=>a.runs.pop(),a=>a.runs[1].pop(),a=>a.runs[1][3]=-1,
    a=>a.runs[1][0]=9,a=>a.checked--,a=>a.counters--]){
    const bad=structuredClone(record);mutate(bad);
    assert.throws(()=>check(bad,i));
  }
}
const extra=JSON.parse(await readFile(new URL('./confirm-88-10.json',import.meta.url),'utf8'));
assert.equal(extra.length,2);
for(const [i,{seed,runs}] of extra.entries()){
  assert.equal(seed,data[i].seed);assert.equal(runs.length,4);
  assert.equal(runs.map(a=>a[0]).join(''),['4004','0440'][i]);
  for(const [series,arrays] of [['confirm',runs],['combined',[...data[i].runs,...runs]]]){
    const [a,b]=[0,4].map(mode=>describe(arrays.filter(r=>r[0]===mode).map(r=>r.slice(1))));
    const pct=[change(a.mean,b.mean),change(a.largeSum,b.largeSum),change(a.partialSum,b.partialSum),
      change(a.before[0],b.before[0]),change(a.before[1],b.before[1])];
    console.log(series,seed,JSON.stringify({a,b,pct}));
  }
}
console.log('verified updates=4282 comparisons=21410 timingRuns=28 motionGroups=12');
