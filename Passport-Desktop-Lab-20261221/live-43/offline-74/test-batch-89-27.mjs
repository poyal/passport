// Test exactly the function serialized into Electron, with no live client.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {TrialHistory} from './app/history.ts';
import {verify} from './verify-89-22.mjs';
import {summarizeRecovery} from './verify-faults-89-27.mjs';
import {readMarkerStages} from './app/observe.mjs';
const h=new TrialHistory(true);
h.offsetUs=2345678;
const fn=runInNewContext('('+readMarkerStages.toString()+')',{desktopLabTrace:h,setTimeout});
const read=async serial=>structuredClone((await fn({},[serial]))[serial]?.batch);
function row(beginTick,prior,queued){
  return {beginTick,prior,queued,endTick:beginTick+100,inputTick:beginTick+200,outputTick:beginTick+1000,
    start:10000,done:10001,packed:10002,writingTick:beginTick+130,flushedTick:beginTick+250,buffered:64};
}
for(const [i,age] of [-1,13,3,0].entries())h.record(i+1,row(1e6+2017*i,0,age));
assert.deepEqual(await read(1),[1,0,0,-1,0,-1]);
assert.deepEqual(await read(4),[4,6,6051,-1,3,13]);
h.rows.get(4).prior=2;
assert.deepEqual(await read(4),[2,2,2017,3,2,3]);
for(const prior of [-1,4,1.1,undefined]){
  h.rows.get(4).prior=prior;assert.equal(await read(4),null);
}
h.rows.get(4).prior=0;
h.rows.get(3).beginTick+=10000;
assert.equal(await read(4),null);
h.rows.delete(3);
assert.equal(await read(4),null);
for(let i=5;i<=4100;i++)h.record(i,row(2e6+1000*i,4,0));
assert.deepEqual(await read(4100),[4096,4095,4095000,0,4096,0]);
h.record(4101,row(2e6+4101000,4,0));
assert.equal(await read(4101),null);
assert.equal(await read(1),undefined);

const observations=[];
for(const k of [1,2,3]){
  const a=JSON.parse(readFileSync(new URL('./live-89-21-'+k+'.json',import.meta.url)));
  for(const t of a.rows.filter(t=>t.id===60)){
    assert.equal(t.timing.merged+1,t.batch.count);
    const start=Number((t.timing.toHeader-t.batch.beginSpan).toFixed(1));
    assert.equal(start,t.activity.intervalMs);
    observations.push([a.arm,t.batch.count,t.timing.toHeader,t.batch.beginSpan,start]);
  }
}
assert.deepEqual(observations,[['band',10,53.6,16,37.6],['slim',11,78.5,28,50.5],['band',12,50.2,31,19.2]]);
console.log('last marker, header bounds in prior short trials',observations);
const [trace,fast]=JSON.parse(readFileSync(new URL('./batch-89-27.json',import.meta.url)));
verify(trace,'pulse15');
verify(fast,'fast120');
for(const t of [trace,fast])assert.equal(t.code+t.monitorExit+t.result.missingBatches,0);
assert.deepEqual(trace.result.lastBatch,[2,0,79,-1,0,-1]);
assert.equal(fast.result.inputs,38400);
const verdict=summarizeRecovery(trace);
assert.equal(verdict.result,'paint-resumed');
// Only two samples before the first resumed flush. Keep the ambiguity.
assert.equal(verdict.waiting,'unknown');
assert.equal(verdict.lastPainted,4800);
console.log('worker and merged input',verdict,trace.result.lastBatch);
