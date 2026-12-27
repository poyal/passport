// Replay the same parser as Electron. No application, host or system clock is needed.
import assert from 'node:assert/strict';
import {TrialHistory} from './app/history.ts';
import {batchWindow,priorActivity,priorSplit,stageBreakdown,chartOutcome} from './app/observe.mjs';
const live={valid:true,summary:{all:{total:48,confirmed:48,shown:48}},quality:{backwards:0,finalId:60}};
assert.equal(chartOutcome(live,49),'complete');
assert.equal(chartOutcome({...live,valid:false},49),'clock');
assert.equal(chartOutcome({...live,quality:{...live.quality,backwards:1}},49),'incomplete');
live.summary.all.shown=0;
assert.equal(chartOutcome(live,1),'initial-only');
assert.equal(chartOutcome(live,10),'incomplete');
live.summary.all.confirmed=47;
assert.equal(chartOutcome(live,1),'source');
const watch=new TrialHistory(true);
watch.line('reader 2350 50 5000 100 250 2','helper');
assert.deepEqual(watch.reader,{retryMs:2350,retryBytes:50,bytes:5000,buffered:100,peak:250,pauses:2});
for(const line of ['reader 2350 50 20 0 0 0','reader 1 0 0 0 0 0','reader -1 -1 10 2 1 0',
  'reader -1 -1 262144 0 131073 1','reader -1 0 10 0 0 0']){
  const t=new TrialHistory(true);
  t.line(line,'helper');assert.equal(t.reader,null);assert.equal(t.summary().invalid,1);
}
watch.line('watch 2 0 2 1 -1 60005 60005','helper');
assert.deepEqual(watch.watch,{reads:2,deltas:0,enables:2,tickles:1,firstMs:-1,longestMs:60005,tailMs:60005});
for(const line of ['watch 0 1 0 0 12 14 2','watch 0 0 0 0 0 10 5','watch 2 1 1 1 -1 8 2','watch 1 1 0 1 0 0 3']){
  const x=new TrialHistory(true);
  x.line(line,'helper');assert.equal(x.watch,null);assert.equal(x.summary().invalid,1);
}
const us=1_800_000_000_000_000;
const ms=us/1000;
function stage(sourceDelay,mvsDelay,displayDelay,lock=0,gate=0){
  const t=new TrialHistory(true);
  const add=(source,line)=>t.line(line,source);
  // Prior work starts at the synthetic marker issue time. Its end is
  // followed by an optional idle interval before the current header.
  const start=us+lock+gate+mvsDelay+sourceDelay*1000;
  const begin=start/1000;
  add('worker','submit 1 '+[us,us+lock,us+lock+gate,us+lock+gate+mvsDelay,mvsDelay,0].join(' '));
  t.record(1,{input:ms,output:ms,prior:0});
  add('helper','receive 1 '+[ms,ms,-1].join(' '));
  t.record(2,{input:begin,output:begin+displayDelay/1000+10,prior:1});
  add('helper','receive 2 '+[begin,begin,0].join(' '));
  // stdout and stderr notifications can overtake one another.
  add('worker','present 2 '+[0,100,300,400,400+displayDelay,450+displayDelay,500+displayDelay].map(v=>v+start+3000).join(' '));
  add('worker','submit 2 '+[start,start+100,start+300,start+3000,2000,500].join(' '));
  return Object.fromEntries(t.rows);
}
const profiles=[];
for(const [cause,params] of [['sender',[80,0,0]],['decode',[0,80000,0]],['display',[0,0,80000]],
    ['lock',[0,0,0,80000]],['gate',[0,0,0,0,80000]]]){
  const t=stage(...params),a=priorSplit(t,2,ms),b=stageBreakdown(t,2);
  const split={sender:a.outsideSubmitUs,decode:a.mvsMinUs,display:b.display.scaleUs,lock:a.lockUs,gate:a.gateUs};
  assert.deepEqual(b.submit,{lockUs:100,gateUs:200,mvsUs:2000,rawUs:500,otherUs:200});
  for(const [key,value] of Object.entries(split))assert.equal(value,key===cause?80000:0);
  assert.equal(a.mvsMinUs,a.mvsMaxUs);
  assert.equal(a.intervalUs,a.lockUs+a.gateUs+a.workUs+a.outsideSubmitUs);
  profiles.push([cause,split[cause]]);
}
const clipped=stage(0,80000,0);
clipped[1].mvsUs=60000;clipped[1].rawUs=20000;
const half=priorSplit(clipped,2,ms+40);
assert.deepEqual([half.workUs,half.mvsMinUs,half.mvsMaxUs],[40000,20000,40000]);
assert.equal(priorSplit(clipped,2,ms+81),null);
assert.equal(priorSplit({2:clipped[2]},2,ms),null);
assert.equal(priorSplit({...clipped,1:{...clipped[1],doneUs:us-1}},2,ms),null);
assert.equal(stageBreakdown({...clipped,2:{...clipped[2],scaledUs:1}},2),null);
assert.equal(batchWindow({...clipped,2:{...clipped[2],prior:0,done:ms}},2),null);
assert.equal(priorActivity({2:clipped[2]},2,ms),null);
const broken=new TrialHistory(true);
broken.line('submit 1 1 2 3 4 2 0','worker'); // impossible duration
broken.line('present 1 1 2 3 4 5 7 6','worker');
broken.line('receive 1 9 8 -1','helper');
broken.line('submit 1 1 2 3 4 0','worker'); // truncated
broken.line('receive 2 7 7 -1','helper');
broken.line('receive 2 8 8 -1','helper');
broken.record(3,{output:8,prior:0});
assert.equal(broken.summary().invalid,5);
assert.equal(broken.summary().all.missing,1);
assert.equal(broken.summary().all.incomplete,2);
assert.equal(broken.summary().all.incompletePresent,1);
assert.equal(broken.rows.get(2).begin,7);
const t=new TrialHistory(true);
for(let id=1;id<=16384;id++){
  if(id===2000)continue;
  const n=ms+id,a=n*1000;
  t.record(id,{input:n});
  t.line('receive '+[id,n,n,-1].join(' '),'helper');
  t.line('submit '+[id,a,a+5,a+10,a+200,100,60].join(' '),'worker');
  if(id%16===0)t.record(id,{prior:id-16,output:n+1});
  assert(t.rows.size<=4096);
}
t.record(1,{output:ms,prior:0});
const full=t.summary(),last=Object.fromEntries(t.rows);
assert.equal(full.late,1);assert.equal(full.evicted,12288);assert.equal(full.first,12289);
assert.equal(full.all.submitted,16383);assert.equal(full.all.missing,1);
assert.equal(full.all.mvsUs,1638300);assert.equal(full.windows.length,8);
assert.equal(batchWindow(last,16384).count,16);
assert.equal(batchWindow({...last,16384:{...last[16384],prior:12287}},16384),null);
assert.equal(priorSplit(last,12304,ms+12287),null);
assert.equal(priorSplit(last,16384,ms+16367).mvsMinUs,200);
assert.deepEqual(full,t.summary());
const jump=new TrialHistory(false);
jump.record(0xffffffff,{input:1});
assert.equal(jump.summary().all.missing,0xfffffffe);
console.log(JSON.stringify({profiles,testSerials:full.last,retained:full.retained,missing:full.all.missing,
  late:full.late,invalid:broken.summary().invalid,clip:[half.mvsMinUs,half.mvsMaxUs]}));
