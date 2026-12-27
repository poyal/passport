// Rebuild every grouping from the numeric per-input record. No network or screen.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,phase,sum} from '../offline-61/replay.mjs';
import {validate,deliveries,digest,overlap} from './verify-live-88-4.mjs';
import {shapeSummary} from './app/load-stats.mjs';
const read=async name=>JSON.parse(await readFile(new URL(name,import.meta.url),'utf8'));
const [d]=await read('live-88-6.json');
validate(d,true);
const {out,marked}=deliveries(d);
assert.equal(marked.length,48);
assert.equal(d.creditSummary.grants,0);
assert.equal(out.at(-1).id,d.history.last);
function verify(rows){
  assert.equal(rows.length,d.history.last);
  const records=rows.map(row=>{
    assert.equal(row.length,7);
    const [fullRects,smallRects,partialRects,quantRects,rawRects,groupState,mvsUs]=row;
    assert.equal(fullRects+partialRects+quantRects+rawRects,1);
    return {fullRects,smallRects,partialRects,quantRects,rawRects,groupState,mvsUs};
  });
  assert.deepEqual(shapeSummary(records,false),d.shapeSummary);
  assert.equal(d.shapeSummary.mvsUs,d.history.all.mvsUs);
  assert.equal(d.shapeSummary.eligible+d.shapeSummary.used,0);
  for(const {id,count,mvs,peak} of out){
    const jobs=rows.slice(id-count,id).map(r=>r[6]);
    assert.equal(sum(jobs),mvs);assert.equal(Math.max(...jobs),peak);
  }
  assert.deepEqual(rows[0].slice(0,6),[0,0,0,0,1,0]);
  assert.deepEqual(rows[1].slice(0,6),[0,0,0,1,0,0]);
}
const rows=d.shapeRows;
verify(rows);
for(const bad of [a=>a.pop(),a=>a[1][0]++,a=>a[3][1]=2,a=>a[2][5]=1,a=>a[3][6]++,a=>a.reverse()]){
  const copy=structuredClone(rows);bad(copy);assert.throws(()=>verify(copy));
}
const type=([a,b,c,q])=>a?b?'small':'large':c?'partial':q?'quant':'raw';
const split=items=>{
  const values={};
  for(const r of items)(values[type(r)]??=[]).push(r[6]);
  return Object.fromEntries(Object.entries(values).map(([key,xs])=>[key,
    {n:xs.length,us:sum(xs),median:median(xs),p95:pct95(xs),max:Math.max(...xs)}]));
};
const motion=marked.filter(r=>phase(r.marker)==='sustained');
const active=motion.flatMap(r=>rows.slice(r.id-r.count,r.id));
const runs={};
for(let i=2;i<rows.length;i++){
  if(type(rows[i])!=='large')continue;
  let j=i+1;
  while(j<rows.length&&type(rows[j])==='partial')j++;
  const n=j-i-1;
  runs[n]=(runs[n]??0)+1;
}
assert.equal(sum(Object.values(runs)),d.shapeSummary.full-d.shapeSummary.small);
assert.equal(sum(active.map(r=>r[6])),sum(motion.map(r=>r.mvs)));
console.log('shapes='+JSON.stringify({all:split(rows),active:split(active),runs}));
console.log('overlap='+JSON.stringify(overlap(d)));
console.log('result='+JSON.stringify(digest([d])));
const trials=await read('sequence-88-6.json');
assert.equal(trials.length,2);
for(const [index,trial] of trials.entries()){
  assert.deepEqual(trial.observe,[...motion.map(r=>r.id-2),rows.length-2]);
  assert.equal(trial.matched,trial.observe.length);
  for(const name of ['plain','fast']){
    const times=trial[name];
    assert.equal(times.length,rows.length-2);
    assert(times.every(t=>Number.isSafeInteger(t)&&t>=0));
    console.log((index?'mixed':'texture')+' '+name+'='+JSON.stringify(split(times.map((t,i)=>[...rows[i+2].slice(0,6),t]))));
  }
}
console.log('verified',rows.length,'inputs',out.length,'outputs',sum(trials.map(t=>t.matched)),'synthetic checks');
