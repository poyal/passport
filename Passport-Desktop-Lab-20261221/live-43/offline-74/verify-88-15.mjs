// Offline verification only. Compare the same 1,621 synthetic partial
// updates per arm, using the 88-13 marker boundaries in the real trace.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {live,patches} from './replay-88-15.mjs';
const data=JSON.parse(await readFile(new URL('./partial-88-15.json',import.meta.url),'utf8'));
const old=JSON.parse(await readFile(new URL('./partial-88-14.json',import.meta.url),'utf8'));
assert.deepEqual(data.offsets,old.changedPixels);
assert.deepEqual(data.edge,[64,49,55,1029,10,4]);
const values=patches.map(p=>p.counts);
const totals=values[0].map((_,i)=>sum(values.map(a=>a[i])));
assert.deepEqual(totals,[11991130,5698584,4042940,38065,1326172,51136105,14156253,14116861]);
const ids=live.creditRows.map(r=>r[0]);
const groups=live.rows.filter(r=>r.id%16===12).map(r=>{
  const i=ids.indexOf(r.credit[0]);
  assert(i>=4&&ids[i]-ids[i-1]===r.batch.count);
  const before=ids[i-4],end=ids[i-1];
  return patches.flatMap((p,j)=>p.id>before&&p.id<=end?[j]:[]);
});
assert.deepEqual(groups.map(g=>g.length),[24,22,22,25]);
assert.equal(new Set(groups.flat()).size,93);
assert.equal(sum(groups.flat().map(i=>live.shapeRows[patches[i].id-1][6])),279794);
const round=n=>Number(n.toFixed(3));
const ms=n=>round(n/1e6);
const stats=a=>[median(a),pct95(a),Math.max(...a)].map(ms);
function describe(runs){
  const totals=runs.map(a=>sum(a));
  const windows=runs.map(a=>groups.map(g=>sum(g.map(i=>a[i]))));
  const work=windows.map(sum);
  return {all:ms(sum(totals)/totals.length),inputs:stats(runs.flat()),runs:totals.map(ms),
    before:ms(sum(work)/work.length),perRun:work.map(ms),
    beforeInputs:stats(runs.flatMap(a=>groups.flat().map(i=>a[i]))),
    window:stats(windows.flat()),windowMeans:groups.map((_,j)=>ms(sum(windows.map(w=>w[j]))/runs.length))};
}
const pct=(a,b)=>round(100*(b/a-1));
function compare(runs,mode){
  const collect=k=>describe(runs.filter(a=>a[0]===k).map(a=>a.slice(1)));
  const base=collect(0),test=collect(mode);
  const pctChange=[pct(base.all,test.all),pct(base.inputs[1],test.inputs[1]),
    pct(base.before,test.before),pct(base.beforeInputs[1],test.beforeInputs[1]),pct(base.window[1],test.window[1])];
  return {base,test,pctChange};
}
// Enumerate possible source pixels independently from the region test.
// Later tiles can touch the right of this tile or rows below this band.
function geometry(){
  let all=0,disjoint=0,ordered=0,self=0;
  for(let h=1;h<=8;h++)for(let w=1;w<=8;w++)
    for(let dy=-15;dy<=15;dy++)for(let dx=-15;dx<=15;dx++){
      const allow=dy+h<=0||(dy<=0&&dx<=0);
      const strict=dy+h<=0||(dy<=0&&dx+w<=0);
      let future=false,own=false;
      for(let y=dy;y<dy+h;y++)for(let x=dx;x<dx+w;x++){
        if(y>=h||(y>=0&&x>=w))future=true;
        if(x>=0&&x<w&&y>=0&&y<h)own=true;
      }
      assert.equal(allow,!future);
      assert.equal(strict,!future&&!own);
      all++;ordered+=allow;disjoint+=strict;self+=allow&&own;
    }
  return {all,disjoint,ordered,self};
}
assert.deepEqual(geometry(),{all:61504,disjoint:26128,ordered:27424,self:1296});
function check(record,index,diag=false){
  const {name,fixture,counts,checked,run}=record;
  const start=diag?3:6,ordered=index>=start;
  const n=ordered?4:3,i=ordered?index-start:index,mode=ordered?32:16;
  const dir=i<n?i:2*n-1-i,reverse=i<n?i%2:1-dir%2;
  assert.equal(name,(ordered?'q':'p')+dir+(reverse?'b':'a'));
  assert.deepEqual(fixture,[[dir,3,reverse]]);
  if(diag){
    const base=[3796671,38065,0,0];
    const path=dir===3?base:dir===2&&!ordered?[2017238,38040,1780206,97]:[1669,307,3796671,4096];
    assert.deepEqual(counts,[[0,1621,51136105,4042940,...base],[1,1621,51136105,4042940,...path]]);
    return;
  }
  assert.deepEqual(checked,[[1621,13]]);
  assert.deepEqual(run.map(a=>a[0]),reverse?[mode,0,0,mode]:[0,mode,mode,0]);
  for(const a of run)assert(a.length===1622&&a.slice(1).every(n=>Number.isSafeInteger(n)&&n>0));
}
assert.equal(data.count.length,7);assert.equal(data.runs.length,14);
data.count.forEach((r,i)=>{
  check(r,i,true);
  const wrong=structuredClone(r);wrong.counts[1][6]++;assert.throws(()=>check(wrong,i,true));
});
data.runs.forEach((r,i)=>{
  check(r,i);
  for(const mutate of [b=>b.name='bad',b=>b.checked[0][0]--,b=>b.run[1].pop(),b=>b.run[0][0]=4,
    b=>b.run[0][1]=-1,b=>b.run.pop()]){
    const wrong=structuredClone(r);mutate(wrong);assert.throws(()=>check(wrong,i));
  }
});
for(const [start,n,mode] of [[0,3,16],[6,4,32]])for(let i=0;i<n;i++){
  const first=data.runs[start+i].run,second=data.runs[start+2*n-1-i].run;
  const passes=[first,second].map(a=>compare(a,mode).pctChange);
  const combined=compare([...first,...second],mode);
  const improves=([,,total,p95,tail])=>total<0&&p95<0&&tail<0;
  const stable=passes.every(improves)&&improves(combined.pctChange);
  console.log(JSON.stringify({mode,pattern:i,passes,...combined,stable}));
}
console.log('verified comparisons=7 runs=56 differential=22694 publishedPairs=182 windows=4 beforeInputs=93 offsets=64 geometry=61504 malformedRejected=91');
