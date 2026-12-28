// Replay only counters. Reproduce late events, lost prefixes and overlapping writes.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {collectHandoff,handoffSnapshot} from './app/handoff-89.mjs';
import {TrialHistory} from './app/history.ts';

const data=JSON.parse(await readFile(new URL('./handoff-89-1.json',import.meta.url)));
assert.deepEqual(data.interrupted,{retained:767,last:768,complete:false});
const check=(r,n)=>{
  assert.equal(r.last,n);
  assert.equal(r.counts.serials,n);
  assert.equal(r.counts.submitted,n);
  assert(r.counts.presented>0&&r.counts.presented<=n);
  const {report,read,wait,toWorker,whole}=r.us;
  assert(Object.values(r.us).every(v=>Number.isSafeInteger(v)&&v>=0));
  assert.equal(whole,report+read+wait+toWorker);
};
assert.deepEqual(data.runs.map(r=>r.slot),[false,true]);
for(const {transfers,summaries,delivered,merged,ended,alive} of data.runs){
  assert.equal(alive,0);assert.equal(ended,3);
  assert.equal(delivered+merged,24600);
  assert.equal(summaries.length,3);assert.equal(transfers.length,3);
  assert.equal(delivered,transfers.reduce((s,r)=>s+r.counts.presented,0));
  for(const [i,r] of transfers.entries()){
    check(r,8200);assert(r.samples>=3);
    const s=summaries[i];
    assert.deepEqual([s.first,s.last,s.evicted,s.retained],[4105,8200,4104,4096]);
    assert.equal(s.invalid+s.late+s.all.incomplete+s.all.missing+s.all.incompletePresent,0);
    for(const k of Object.keys(r.counts))assert.equal(r.counts[k],s.all[k]);
  }
}
assert.equal(data.short.length,3);
for(const [i,{preview,report,transfer}] of data.short.entries()){
  assert.deepEqual(preview,{live:false,delivered:72,ended:1,helpers:0,alive:0});
  if(i===1)assert(transfer.pipeBytes>0&&!transfer.mappedBytes);
  else assert(transfer.mappedBytes>0&&transfer.pipeBytes===0);
  if(i<2)check(report,72);
  else assert.equal(report,undefined);
}
const history=new TrialHistory(true);
try{
  globalThis.desktopLabWorkers=new Map([[0,{child:{pid:1},history}]]);
  const read=(last,pid=1)=>handoffSnapshot(null,[{last,pid}])[0];
  history.line('anchor 100100 100 1','worker');
  history.line('writing 1 105','worker');
  history.line('counter 1 90 100','helper');
  history.line('receive 1 90 100 0','helper');
  history.line('flushed 1 80 130','helper');
  history.line('submit 1 100125 100125 100125 100126 1 0','worker');
  history.record(1,{input:100,inputTick:120,assembledTick:115,sentTick:140});
  const capture=collectHandoff();
  assert.equal(read(0).rows.length,0);
  capture.capture(read(0));
  history.line('writing 1 105','helper');
  const s=read(0);
  assert.equal(s.rows.length,1);
  assert.deepEqual(capture.capture(s,true).us,{report:5,read:10,wait:5,toWorker:5,whole:25,helperWrite:25,mainWrite:20});
  assert.throws(()=>read(0,2),/lost trial/);
  for(const [i,x] of [[0,2],[2,99],[3,100],[4,90],[5,114],[6,119],[7,119]]){
    const b=structuredClone(s);
    b.rows[0][i]=x;
    assert.throws(()=>collectHandoff().capture(b,true),assert.AssertionError);
  }
  history.line('writing 1 106','helper');
  assert.equal(history.summary().invalid,1);
}finally{delete globalThis.desktopLabWorkers;}
console.log('sessions=6 inputs=49200 short=3 malformed=7');
