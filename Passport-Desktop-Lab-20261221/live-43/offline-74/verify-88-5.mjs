// Offline verification only. No child processes, login or network.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {make} from '../offline-63/patterns.mjs';
import {TrialHistory} from './app/history.ts';
import {targets,total,plan,settings,shapeSummary} from './app/load-stats.mjs';
import {step} from './app/credit-stats.mjs';
const read=async name=>JSON.parse(await readFile(new URL(name,import.meta.url),'utf8'));
const {sweep,checks,canvas,runs,shapes}=await read('load-88-5.json');
const [source]=await read('live-88-4.json');
let prior=0;
const groups=source.creditRows.map(row=>{
  const [id]=row,n=id-prior;prior=id;
  return [id,n,row[9],row[10]];
});
assert.deepEqual(targets,groups.filter(v=>v[2]>=120000));
assert.equal(total,241);
const sum=a=>a.reduce((s,v)=>s+v,0);
const median=v=>{const a=v.toSorted((a,b)=>a-b);return (a[(a.length-1)>>1]+a[a.length>>1])/2;};
function stats(windows){
  const quant=v=>{
    const a=v.toSorted((a,b)=>a-b),n=a.length;
    return [n%2?a[n>>1]:(a[n/2-1]+a[n/2])/2,a[Math.ceil(n*.95)-1]].map(x=>Math.round(x*10)/10);
  };
  const q=f=>quant(windows.map(f));
  const shown=windows.flatMap(w=>w.inputs.filter(r=>r.length===5));
  const sum=a=>a.reduce((s,v)=>s+v,0);
  const reach=windows.map(w=>w.inputs.at(-1)[3]);
  return {n:windows.length,shown:shown.length,within:shown.filter(r=>r[3]<=150).length,
    individual:quant(shown.map(r=>r[3])),worker:quant(shown.map(r=>r[4]/1000)),
    first:q(w=>{const i=w.inputs.findIndex(r=>r.length===5);return w.inputs[i][3]+i*w.step;}),
    last:quant(reach),inTime:reach.filter(x=>x<=150).length,
    rest:q(w=>w.rest),stop:q(w=>w.stop),done:q(w=>w.inputs.at(-1)[2]),
    begin:q(w=>w.inputs.at(-1)[1]),
    mvs:q(w=>sum(w.inputs.map(r=>r[0]))/1000),peak:q(w=>Math.max(...w.inputs.map(r=>r[0]))/1000)};
}
assert.equal(sweep.length,32);
assert.deepEqual(checks,[2,4,8].map(side=>[side,8,1,3]));
for(const side of [1,2,4,8]){
  const sizes=[0,512,256,128];
  const bySide=sweep.filter(r=>r[0]===side);
  assert.deepEqual(bySide.map(r=>r[2]),sizes.concat(sizes.toReversed()));
  for(const size of sizes){
    const rows=bySide.filter(r=>r[2]===size);
    assert.deepEqual(rows.map(r=>r[1]),[0,1]);
    const times=rows.flatMap(r=>{
      assert.equal(r.length,30);
      assert(r.slice(3).every(t=>Number.isSafeInteger(t)&&t>0));
      return r.slice(3);
    });
    const med=[0,1,2].map(i=>median(times.filter((_,k)=>k%3===i)));
    if(!size&&(side===4||side===8))assert.equal(Math.round(med[0]/(side*side)),side===4?604:451);
    console.log('decodeUs',side*side,size,med);
  }
}
assert.equal(canvas.compared,canvas.draws*2560*1440*4);
assert.equal(canvas.rejected,12);
const history=new TrialHistory(true);
history.line('shapes 1 2 2 0 0 1 1','worker');
history.line('shapes 2 0 0 2 0 0 0','worker');
history.record(1,{mvsUs:730});history.record(2,{mvsUs:310});
const observed=Object.fromEntries(history.rows);
assert.equal(shapeSummary(observed,false).eligibleUs,730);
assert.throws(()=>shapeSummary(observed,true));
assert.equal(history.summary().invalid,0);
for(const bad of ['1 2 2 0 0 1 1','3 2 3 0 0 1 1','3 2 2 1 0 1 2','3 2 2 0 0 0 3',
  '3 1 0 0 0 0 2','3 65 0 0 0 0 1','3 512 0 0 0 1 0','3 0 0 0 0 0 0','3 1 0 0 0 0']){
  history.line('shapes '+bad,'worker');
}
assert.equal(history.summary().invalid,9);
assert.equal(history.rows.size,2);
assert.equal(canvas.updates,120);assert.equal(canvas.draws,83);
assert.deepEqual(shapes.map(s=>s.inputs),[72,241,241,241]);
for(const [i,s] of shapes.entries()){
  if(!i){assert.equal(s.used,0);continue;}
  assert.equal(s.full,sum(plan(i<3).flat()));
  assert.equal(s.small,i<3?s.full:0);assert.equal(s.smallOnly,i<3?224:0);
  assert.equal(s.partial+s.quant,0);assert.equal(s.raw,242);
  assert.equal(s.eligible,224);assert.equal(s.used,i===1?0:224);
  assert.equal(s.eligibleUs,s.mvsUs);
}
const order=['small-base','large-group','small-priority','large-both','large-base','small-group','large-priority','small-both'];
assert.deepEqual(runs.map(r=>r.arm),order.concat(order.toReversed()));
const bytesPerShape={};
for(const small of [true,false]){
  const tiles=plan(small);
  const lengths=[747,748,749].map(seed=>make('mixed',small?432:864,small?320:640,seed).length);
  assert(Math.max(...lengths)<262144);
  bytesPerShape[small?'small':'large']=sum(tiles.map((counts,i)=>{
    const [,n,us]=targets[i],cost=small?451:604;
    assert.equal(counts.length,n);
    assert(Math.abs(sum(counts)*cost-us)<=cost/2);
    return sum(counts.map((c,j)=>sum(Array.from({length:c},(_,k)=>lengths[(j+k)%3]))));
  }));
}
for(const {arm,clock,bytes,mvs,windows} of runs){
  const [shape,action]=arm.split('-');
  const env=settings(arm);
  assert.equal(env.PASSPORT_LAB_GROUP==='1',action==='group'||action==='both');
  assert.equal(env.PASSPORT_LAB_PRIORITY==='1',action==='priority'||action==='both');
  assert.equal(bytes,bytesPerShape[shape]);
  assert.equal(clock.inputs,total);
  assert.equal(clock.missing+clock.alignedBack,0);assert(clock.skewMs<50);
  assert.equal(windows.length,8);
  let shown=0,decode=0;
  for(const [i,w] of windows.entries()){
    assert.equal(w.inputs.length,targets[i][1]);
    assert.equal(w.inputs.at(-1).length,5);
    assert([w.rest,w.stop].every(v=>Number.isSafeInteger(v)&&v>=0));
    let last=-Infinity;
    for(const [j,row] of w.inputs.entries()){
      assert(row.length===3||row.length===5);
      assert(row.every(Number.isSafeInteger)&&row[0]>0&&row[2]>=row[1]);
      decode+=row[0];
      if(row.length===5){
        assert(row[3]>=0&&row[4]>=0&&row[3]+j*step(i)>=last);
        last=row[3]+j*step(i);shown++;
      }
    }
  }
  assert.equal(shown+17,clock.outputs);
  assert.equal(decode,mvs);
}
for(const arm of order.toSorted()){
  const windows=runs.filter(r=>r.arm===arm).flatMap(r=>r.windows.map((w,i)=>({...w,step:step(i)})));
  for(const rate of [undefined,0,3]){
    const selected=windows.filter(w=>rate===undefined||w.step===rate);
    console.log(arm,rate??'all',JSON.stringify(stats(selected)));
  }
}
console.log('passed',runs.length,'runs',total*runs.length,'updates',sum(runs.map(r=>r.clock.outputs)),'draws');
