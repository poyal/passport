// Reuse 89-13 numeric ledgers only. Times are microseconds on the helper clock.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {verify} from './verify-89-7.mjs';
import {schedule} from './tab-89-13.mjs';

const read=name=>JSON.parse(readFileSync(new URL('./'+name+'-89-13.json',import.meta.url)));
const stress=read('stress'),timed=read('timed'),limit=150000;
const ms=t=>Number((t/1000).toFixed(2));
const overlap=(a,b,c,d)=>Math.max(0,Math.min(b,d)-Math.max(a,c));

// Both streams are internally serial but the two streams can overlap.
// Partition [last scheduled time, last helper start) exactly once.
function backlog(prior,due,start){
  const writes=prior.map(({row:r})=>[Math.max(due,r[2]),Math.min(start,r[3])])
    .filter(([a,b])=>b>a);
  const written=sum(writes.map(([a,b])=>b-a));
  let busy=0,shared=0;
  const work={0:0,1:0,5:0};
  for(const {row:r,kind} of prior){
    const spent=overlap(due,start,r[7],r[8]);
    const joint=sum(writes.map(([a,b])=>overlap(a,b,r[7],r[8])));
    const extra=r[8]-r[7]-r[9];
    assert(joint<=spent&&extra>=0&&Object.hasOwn(work,kind));
    // MVS duration has no start stamp. Charge all non-MVS time first.
    work[kind]+=Math.max(0,spent-extra);
    busy+=spent;
    shared+=joint;
  }
  const parts=[shared,busy-shared,written-shared,start-due-(busy+written-shared)];
  assert(parts.every(x=>x>=0)&&sum(parts)===start-due);
  return {parts,work,pending:prior.filter(({row:r})=>r[8]>due).length};
}

// Sensitivity only. Keep the measured tail from last native completion to ack.
// With keepGaps, retain observed slack after both the due time and prior finish.
function replay(items,scale=1,keepGaps=true,kind=null){
  let finish=0,previous=0;
  for(const {row:r,due,kind:k} of items){
    const rest=r[8]-Math.max(previous,due)-r[9];
    assert(rest>=0);
    finish=Math.max(finish,due)+(keepGaps?rest:0)+r[9]*(kind===null||k===kind?scale:1);
    previous=r[8];
  }
  const {row:r,due}=items.at(-1);
  return finish-due+r[11]-r[8];
}

function analyze(batch,burst,orders){
  const selected=batch.filter(t=>t.arm==='both');
  assert.deepEqual(selected.map(t=>t.order),orders);
  return selected.flatMap(data=>{
    assert.equal(data.burst??false,burst);
    const plan=schedule(data.order,burst);
    const ref=stress.find(t=>t.order===data.order&&t.arm==='base');
    const results=verify(data,ref,plan);
    return plan.runs.map(({begin,end},k)=>{
      const items=data.rows.slice(begin,end).map((row,i)=>{
        const [kind,due]=plan.events[begin+i];
        return {row,kind,due};
      });
      assert.equal(items.length,75);
      const {row:last,due}=items.at(-1);
      const lag=last[11]-due;
      assert.equal(lag,results[k].lag);
      assert.equal(replay(items),lag);
      const split=backlog(items.slice(0,-1),due,last[0]);
      return {...split,lag,skipLastHandoff:lag-(last[7]-last[0]),
        noGaps:replay(items,1,false),halfFull:replay(items,.5,true,0),
        halfPartial:replay(items,.5,true,5),halfAll:replay(items,.5),
        halfNoGaps:replay(items,.5,false)};
    });
  });
}
function describe(group){
  const mean=fn=>ms(sum(group.map(fn))/group.length);
  return {count:group.length,pendingMedian:median(group.map(g=>g.pending)),
    startLag:mean(g=>sum(g.parts)),parts:[0,1,2,3].map(i=>mean(g=>g.parts[i])),
    minimumWork:mean(g=>sum(Object.values(g.work))),byKind:[0,1,5].map(k=>mean(g=>g.work[k]))};
}
function stats(group){
  const result={};
  for(const key of ['lag','skipLastHandoff','noGaps','halfFull','halfPartial','halfAll','halfNoGaps']){
    const values=group.map(g=>g[key]);
    result[key]=[values.filter(x=>x<=limit).length,ms(median(values)),ms(pct95(values))];
  }
  return result;
}
const bursts=analyze(stress,true,[1,2,3,4]),recorded=analyze(timed,false,[1,4]);
const late=bursts.filter(g=>g.lag>limit);
assert.equal(late.length,22);
assert.deepEqual(stats(bursts).lag,[26,140.18,270.59]);
assert.deepEqual(stats(recorded).lag,[24,38.46,57.92]);
// Equal endpoints must not count as overlapping. A partial native interval
// only guarantees the portion left after subtracting its non-MVS time.
const fixture=[{row:[0,0,2,8,0,0,0,4,10,4],kind:5},
  {row:[0,0,8,14,0,0,0,13,17,4],kind:0}];
assert.deepEqual(backlog(fixture,6,13),{parts:[4,0,3,0],work:{0:0,1:0,5:2},pending:2});
assert.deepEqual(backlog(fixture,17,17),{parts:[0,0,0,0],work:{0:0,1:0,5:0},pending:0});
assert.equal(late.filter(g=>g.skipLastHandoff<=limit).length,1);
console.log('overdue',JSON.stringify(describe(late)));
console.log('on time',JSON.stringify(describe(bursts.filter(g=>g.lag<=limit))));
console.log('stress',JSON.stringify(stats(bursts)));
console.log('recorded',JSON.stringify(stats(recorded)));
