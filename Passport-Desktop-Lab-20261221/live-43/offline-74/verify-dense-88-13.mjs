// Verify the two copy directions independently of any live latency.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {dense} from './dense-88-13.mjs';
const data=JSON.parse(await readFile(new URL('./dense-88-13.json',import.meta.url),'utf8'));
assert.equal(data.length,2);
const fields=[0,1,2,3].map(j=>sum(dense.map(a=>a[j])));
assert.deepEqual(fields,[23391761,11406527,8036002,78634]);
const round=x=>Number(x.toFixed(3));
function review(d,i){
  const {vertical,counts,checked,runs}=d;
  assert.equal(vertical,i);assert.equal(checked,dense.length);
  const [, ,copies,flushes]=fields;
  assert.deepEqual(counts[0],[0,copies,copies,flushes,0,0]);
  assert.deepEqual(counts[1],i?[8,copies,2139,261,copies,4096]:[8,copies,24294,11572,8012270,4096]);
  assert.equal(counts.length,2);
  const order=i?[8,0,0,8]:[0,8,8,0];
  assert.deepEqual(runs.map(a=>a[0]),order.concat(order));
  function stats(mode){
    const times=runs.filter(r=>r[0]===mode).map(r=>r.slice(1));
    for(const a of times)assert(a.length===checked&&a.every(n=>Number.isSafeInteger(n)&&n>0));
    const ms=times.flat().map(n=>n/1e6),totals=times.map(a=>sum(a)/1e6);
    return {totals:totals.map(round),mean:round(sum(totals)/times.length),
      input:[median(ms),pct95(ms),Math.max(...ms)].map(round)};
  }
  const base=stats(0),candidate=stats(8);
  return {vertical,base,candidate,changePct:round(100*(candidate.mean/base.mean-1))};
}
for(const [i,d] of data.entries()){
  console.log(JSON.stringify(review(d,i)));
  for(const change of [v=>v.checked--,v=>v.runs.pop(),v=>v.runs[0].pop(),
    v=>v.runs[2][10]=-1,v=>v.counts[1][3]++,v=>v.counts[0][1]--]){
    const bad=structuredClone(d);change(bad);assert.throws(()=>review(bad,i));
  }
}
console.log('verified directions=2 timed=16 differential=1720 publishedPairs=28 corruptRejected=12');
