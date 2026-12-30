// Deterministic synthetic times only, with nanoseconds above integer precision.
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {chartSightings,markerSplit,readMarkerStages} from './app/observe.mjs';
import {TrialHistory} from './app/history.ts';

const ts=10000000000001234n;
const ns=us=>String(ts+BigInt(us)*1000n);
const seen=['seen','20','19',ns(161005),ns(162211),'20',ns(611526),ns(613843)];
const parse=(data=seen)=>chartSightings('20',ns(0),ns(805),data);
assert.deepEqual(parse(),[805,19,161005,1206,20,611526,2317]);
for(const n of [-5,-4,-3,-2,-1,0,20,82]){
  const data=seen.with(2,String(n));
  assert.equal(parse(data)[1],n);
  assert.equal(parse(data)[4],20);
}
for(const input of [seen.slice(0,7),seen.with(0,'stamp'),seen.with(1,'21'),seen.with(2,'-6'),
  seen.with(2,'83'),seen.with(3,ns(804)),seen.with(4,'bad'),seen.with(6,ns(100000)),seen.with(7,ns(611520))]){
  assert.throws(()=>parse(input),assert.AssertionError);
}

const h=new TrialHistory(true);
h.offsetUs=1000000;
const data={beginTick:1000000,endTick:1001000,writingTick:1001500,flushedTick:1042500,
  inputTick:1041000,start:2046,done:2057,packed:2062,outputTick:1064000,buffered:8192,queued:37};
h.record(1,data);
const {flushedTick,...partial}=data;
h.record(2,partial);
h.record(3,{...data,queued:-1,buffered:0,flushedTick:1040000});
const read=runInNewContext('('+readMarkerStages.toString()+')',{desktopLabTrace:h,setTimeout});
const stages=structuredClone(await read({},[1,2,3,4]));
assert.deepEqual(stages[1].pipe,[37,8192,500,41000,-1500]);
assert.equal(stages[2].pipe,null);
assert.deepEqual(stages[3].pipe,[-1,0,500,38500,1000]);
assert.equal(stages[4],undefined);
for(const serial of [1,2,3]){
  const hit={serial,posted:2064,received:2074,drawn:2079,when:2079.1};
  assert.deepEqual(markerSplit(stages,hit,1917.8),[82.2,1,40,5,11,5,2,15.1,10,5]);
  const pipe=stages[serial].pipe;
  if(pipe)assert.equal(pipe[2]+pipe[3]+pipe[4],data.inputTick-data.endTick);
}
console.log('source sample identity, two observations, clock ordering and signed pipe times passed');
