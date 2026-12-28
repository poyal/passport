// Accelerated counter replay only. No wall-time, latency, connection or pixel test.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {TrialHistory} from './app/history.ts';
import {checkpoints} from './app/checkpoint-89.mjs';
const empty={serials:0,submitted:0,presented:0,mvsUs:0,writeUs:0};
for(const name of ['pipe','slot']){
  const d=JSON.parse(await readFile(new URL('./'+name+'-88-24.json',import.meta.url)));
  const {all:t}=d.history;
  const expected=Object.fromEntries(Object.keys(empty).map(k=>[k,t[k]]));
  assert.deepEqual(checkpoints()(d.history,true),expected);
  const h=new TrialHistory(true),sample=checkpoints(),sum={...empty};
  assert.deepEqual(sample(h.summary()),empty);
  let id=0;
  // Repeat the observed output flags and MVS durations. Other event boundaries
  // are synthetic. Do not extrapolate FPS, CPU, jitter or memory from this loop.
  for(let cycle=1;cycle<=120;cycle++){
    for(const [i,row] of d.progressRows.entries()){
      const u=d.shapeRows[i][6],a=++id*1000000;
      h.record(id,{begin:0,input:0,enterUs:a,lockedUs:a,admittedUs:a,doneUs:a+u,mvsUs:u,rawUs:0});
      if(row[4])h.record(id,{snapshotUs:a,copyUs:a,copiedUs:a,scaleUs:a,scaledUs:a,packedUs:a,flushedUs:a,output:0});
    }
    const s=h.summary();
    assert.equal(s.retained,Math.min(id,4096));
    const part=sample(s,cycle===120);
    assert.deepEqual(part,{...expected,writeUs:0});
    for(const k of Object.keys(sum))sum[k]+=part[k];
    if(cycle===15||cycle===120){
      assert.equal(sum.serials,cycle*t.serials);
      assert.equal(sum.presented,cycle*t.presented);
      assert.equal(sum.mvsUs,cycle*t.mvsUs);
      console.log(name,cycle,JSON.stringify({inputs:id,outputs:sum.presented,retained:s.retained,evicted:s.evicted}));
    }
  }
  assert.throws(()=>sample(h.summary()),assert.AssertionError);
  assert.throws(()=>checkpoints()(h.summary(),true),/unobserved history/);
  const stalled=checkpoints();
  stalled(d.history);
  assert.deepEqual(stalled(d.history),empty);
  assert.throws(()=>stalled({...d.history,all:{...t,mvsUs:t.mvsUs-1}}),/counter decreased/);
  for(const key of ['late','invalid'])assert.throws(()=>checkpoints()({...d.history,[key]:1}),assert.AssertionError);
  for(const key of ['missing','incomplete','incompletePresent']){
    const s={...d.history,all:{...t,[key]:1}},drain=checkpoints();
    drain(s);
    assert.throws(()=>drain(s,true),assert.AssertionError);
    assert.deepEqual(drain(d.history,true),empty);
  }
}
console.log('checkpoints=ok');
