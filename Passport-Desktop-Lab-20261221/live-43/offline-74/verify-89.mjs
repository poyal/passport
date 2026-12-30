// Accelerated counter replay only. No wall-time, latency, connection or pixel test.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {TrialHistory} from './app/history.ts';
import {checkpoints} from './app/checkpoint-89.mjs';
const empty={serials:0,submitted:0,presented:0,mvsUs:0,writeUs:0};
for(const file of ['pipe-88-24','slot-88-24','live-89-21-1','live-89-21-3']){
  const name=file.replace(/-88-24$/,'');
  const d=JSON.parse(await readFile(new URL('./'+file+'.json',import.meta.url)));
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
      if(d.canvasRows){
        // Storage stress only. Repeating a trace is not a timed connection.
        assert.equal(d.canvasRows.omitted,0);
        const paints=cycle*d.canvasRows.paints.length;
        console.log('canvas',name,cycle,JSON.stringify({paints,overLimit:Math.max(0,paints-8192)}));
      }
    }
  }
  assert.throws(()=>sample(h.summary()),assert.AssertionError);
  assert.throws(()=>checkpoints()(h.summary(),true),/unobserved history/);
  const stalled=checkpoints();
  stalled(d.history);
  assert.deepEqual(stalled(d.history),empty);
  assert.throws(()=>stalled({...d.history,all:{...t,mvsUs:t.mvsUs-1}}),/counter decreased/);
  for(const key of ['late','invalid'])assert.throws(()=>checkpoints()({...d.history,[key]:1}),assert.AssertionError);
  for(const key of ['incomplete','incompletePresent']){
    const s={...d.history,all:{...t,[key]:1}},drain=checkpoints();
    drain(s);
    assert.throws(()=>drain(s,true),assert.AssertionError);
    assert.deepEqual(drain(d.history,true),empty);
  }
}
const mutable=new TrialHistory(true),track=checkpoints();
function record(n){
  mutable.record(n,{begin:0,input:0,enterUs:1,lockedUs:1,admittedUs:1,doneUs:2,mvsUs:1,rawUs:0});
}
record(2);
const gap=mutable.summary();
assert.equal(gap.all.missing,1);
assert.equal(track(gap).submitted,1);
assert.throws(()=>track(gap,true),assert.AssertionError);
record(1);
assert.deepEqual(track(mutable.summary(),true),{...empty,submitted:1,mvsUs:1});
const lost=checkpoints(),hole=new TrialHistory(true);
hole.record(2,{input:0});
lost(hole.summary());
hole.record(4098,{input:0});
assert.throws(()=>lost(hole.summary()),/gap outside current history/);
console.log('checkpoints=ok');
