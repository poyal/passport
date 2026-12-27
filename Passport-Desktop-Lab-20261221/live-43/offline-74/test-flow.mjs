// Replay shuffled, missing and reversed messages. No Electron or host is needed.
import assert from 'node:assert/strict';
import {TrialHistory} from './app/history.ts';
import {clockCheck,batchPressure,finalPressure} from './app/flow.mjs';
const h=new TrialHistory(true);
assert.throws(()=>h.aligned());
const epoch=1800000000000000,tick=931000000000;
for(let i=1;i<=4;i++){
  const a=epoch+10000*i,b=tick+10000*i;
  h.line('pressure '+i+' '+[i,400*i,20*i,400,300].join(' '),'helper');
  h.line('counter '+i+' '+b+' '+(b+500),'helper');
  h.line('copies '+i+' '+(1000*i)+' '+(700*i),'helper');
  h.line('receive '+i+' '+a/1000+' '+a/1000+' 0','helper');
  h.record(i,{input:a/1000-8,inputTick:b+1500});
  h.line('submit '+i+' '+[a+2000,a+2000,a+2000,a+4000,2000,0].join(' '),'worker');
  if(i%2===0){
    h.line('present '+i+' '+[4,5,5,6,6,7,8].map(x=>a+x*1000).join(' '),'worker');
    h.record(i,{output:a/1000-1,outputTick:b+8040,prior:i-2});
  }
}
h.line('anchor '+epoch+' '+tick+' 1','worker');
const t=h.aligned();
assert(h.lean);assert.equal(h.summary().invalid,0);
assert.equal(h.rows.get(2).input,t[2].wallInput);
assert.deepEqual(clockCheck(t),{inputs:4,outputs:2,missing:0,rawBack:4,alignedBack:0,minRawMs:-8,minAlignedMs:0,skewMs:9});
assert.deepEqual(batchPressure(t,4),{intervalUs:20000,pauses:2,blockedUs:800,resumeUs:40,mvsBytes:2000,savedBytes:1400});
assert.equal(batchPressure(t,2),null);
assert.deepEqual(finalPressure(t,3),{pauses:3,blockedUs:1200,resumeUs:60,longestUs:400,mvsBytes:3000,savedBytes:2100});
assert.throws(()=>finalPressure(t,5));
assert.throws(()=>finalPressure({3:{...t[3],savedBytes:3001}},3));
assert.throws(()=>finalPressure({3:{...t[3],blockedUs:300}},3));
assert.throws(()=>finalPressure({3:{...t[3],resumeUs:undefined}},3));
assert.equal(batchPressure({...t,2:undefined},4),null);
assert.equal(batchPressure({...t,4:{...t[4],blockedUs:300}},4),null);
t[1].input-=10;
assert.equal(clockCheck(t).alignedBack,1);
delete t[2].output;
assert.equal(clockCheck(t).missing,1);
for(const bad of ['pressure 5 0 2 1 3 4','pressure 5 1 2 0 1 131073','counter 5 102 101',
  'copies 5 100 101','counter 5 12','pressure 5 1 -1 0 0 1'])h.line(bad,'helper');
h.line('anchor '+epoch+' '+tick+' 1','worker');
assert.equal(h.summary().invalid,7);
console.log('clock=ok pressure=ok malformed=7');
