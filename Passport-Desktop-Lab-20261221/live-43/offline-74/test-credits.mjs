// Verify the two independently recorded halves of a display grant.
// No app, input fixture or host required.
import assert from 'node:assert/strict';
import {TrialHistory} from './app/history.ts';
import {creditRow,grantDetails} from './app/credit-stats.mjs';
const h=new TrialHistory(true);
h.line('credit 5 4 5000 5001 3000 5011 5020','worker');
h.record(2,{outputTick:2000});
h.record(5,{prior:2,grantAfter:4,grantTick:4100,outputTick:5300});
const t=Object.fromEntries(h.rows);
assert.deepEqual(creditRow(t,5),[5,4,2100,900,1,-1100,10,9,280]);
// Pre-existing request for an idle screen. No false worker wait.
const idle={...t[5],requestedAt:2,grantAfter:2,eligible:5009};
assert.deepEqual(creditRow({...t,5:idle},5),[5,2,2100,900,1,909,2,9,280]);
const late={...t[5],grantAfter:5,requestedAt:5};
assert.equal(creditRow({...t,5:late},5)[1],5);
assert.equal(h.summary().invalid,0);
for(const bad of [
  'credit 5 4 5000 5001 3000 5011 5020','credit 8 9 11 12 5 13 14',
  'credit 8 2 10 9 5 11 14','credit 8 2 10 10 5 12 11','credit 8 2 10 10 13 12 15',
  'credit 8 3 10 10 0 12 15','credit 8 3 10 10 8 12'
])h.line(bad,'worker');
assert.equal(h.summary().invalid,7);
for(const patch of [{grantAfter:3},{grantTick:5002},{outputTick:5010},{grantTick:1999},
  {prior:4},{eligible:5040},{requestRead:undefined},{accepted:4998},{copyTick:5001}])
  assert.throws(()=>creditRow({...t,5:{...t[5],...patch}},5));
h.line('credit 9 0 110 111 120 122 125','helper');
assert.equal(h.rows.has(9),false);
const gate=new TrialHistory(true);
assert(!gate.pendingLongEnough(9,15,10000000));
gate.record(10,{inputTick:10000000});
assert(!gate.pendingLongEnough(9,12,10023999));
assert(!gate.pendingLongEnough(9,11,10024000));
assert(gate.pendingLongEnough(9,12,10024000));
assert(!gate.pendingLongEnough(9,12,10024000,10000001));
assert(!gate.pendingLongEnough(9,15,10100000,10099999));
assert(gate.pendingLongEnough(9,15,10124000,10100000));
assert(!gate.pendingLongEnough(9,15,10023999,1));
assert(!gate.pendingLongEnough(10,13,10024000));
assert(!gate.pendingLongEnough(9,12,9999999));
gate.record(4110,{inputTick:20000000});
assert(!gate.pendingLongEnough(9,4110,20000000));
// Three unpresented inputs and 24 ms since both the oldest of them and
// the previous output. Only a new input can trigger a reserve.
const stream={
  1:{outputTick:1000},2:{inputTick:2000,mvsUs:200},3:{inputTick:4000,mvsUs:800},
  4:{inputTick:26000,mvsUs:1000},5:{inputTick:28000,mvsUs:600},
  6:{prior:1,grantAfter:5,requestedAt:5,grantTick:31000,requestRead:31100,accepted:31101,
    eligible:9000,takeTick:32500,copyTick:32570,outputTick:34800,inputTick:31200,mvsUs:900}
};
assert.deepEqual(grantDetails(stream,6).slice(9),[3500,1000,29000,2,5000]);
assert.deepEqual(grantDetails({...stream,1:{outputTick:3500}},6).slice(12),[1,3000]);
assert.deepEqual(grantDetails({...stream,1:{outputTick:4100}},6).slice(12),[0,0]);
assert.throws(()=>grantDetails({...stream,4:undefined},6));
assert.throws(()=>grantDetails({...stream,4:{inputTick:33000,mvsUs:1000}},6));
assert.throws(()=>grantDetails({...stream,3:{inputTick:4000,mvsUs:-1}},6));
assert.deepEqual(grantDetails({1:{...idle,prior:0,requestedAt:0,grantAfter:0,inputTick:4700,mvsUs:0}},1)
  .slice(9),[0,0,-600,0,0]);
console.log('queued=ok idle=ok final=ok malformed=16');
