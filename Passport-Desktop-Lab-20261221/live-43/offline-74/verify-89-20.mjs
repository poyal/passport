// Recompute 89-20 from timing/count records. No credentials, image or network access.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sum,median,pct95} from '../offline-61/replay.mjs';
import {schedule,verifyDecoder} from './tab-89-13.mjs';
import {measure} from './verify-89-16.mjs';
const read=name=>JSON.parse(readFileSync(new URL('./'+name+'-89-20.json',import.meta.url)));
const ms=n=>+(n/1000).toFixed(2),q=v=>[median(v),pct95(v),Math.max(...v)].map(ms);
function compare(name,rows,a,b){
  const x=sum(rows.map(v=>v[a])),y=sum(rows.map(v=>v[b]));
  console.log(name,JSON.stringify({n:rows.length,ms:[x,y].map(n=>+(n/1e6).toFixed(2)),
    gain:+(100-100*y/x).toFixed(2),faster:rows.filter(v=>v[a]>v[b]).length}));
}
const first=JSON.parse(readFileSync(new URL('./pilot-89-19.json',import.meta.url)));
function summarize(data){
  const a=[],waits=[],partial=[],large=[],overlaps=[],ahead=[],held=[];
  for(const t of data){
    const {runs,events,items}=schedule(t.order,!!t.burst,true);
    const ref=first.find(x=>x.order===t.order&&x.arm==='counted');
    const checked=measure(t,ref);
    for(const [j,[id,tick]] of t.grants.entries()){
      const r=t.rows[id-1],prev=t.rows[r[12]-1];
      if(!prev)continue;
      assert.equal(t.relay[j][0],id);
      const arrival=t.relay[j][1];
      assert(tick>=prev[10]&&arrival>=tick&&r[10]>=prev[11]);
      ahead.push(Math.max(0,prev[11]-tick));
      held.push(Math.max(0,prev[11]-arrival));
    }
    for(const [k,{begin,end}] of runs.entries()){
      let prev=-1;
      for(let i=begin;i<end;i++){
        (events[i][0]===5?partial:large).push(t.rows[i][9]);
        if(!t.rows[i][11])continue;
        if(prev>=0)waits.push(t.rows[i][11]-Math.max(t.rows[prev][11],events[prev+1][1]));
        prev=i;
      }
      assert.equal(prev,end-1);
      const row=t.rows[prev];
      overlaps.push(Math.max(0,t.rows[row[12]-1][11]-row[8]));
      a.push({...checked[k],id:items[k*75].marker});
    }
  }
  assert(waits.every(n=>n>=0));
  const mean=key=>ms(sum(a.map(x=>x[key]))/a.length);
  return {n:a.length,within120:a.filter(g=>g.lag<=120000).length,pass:a.filter(g=>g.lag<=150000).length,
    lag:q(a.map(g=>g.lag)),gap:q(a.flatMap(g=>g.gaps)),adjusted:q(waits),tiny:q(a.map(g=>g.small)),
    early:ahead.filter(Boolean).length,held:held.filter(Boolean).length,prior:q(overlaps),shown:sum(a.map(g=>g.shown)),partial:ms(sum(partial)),full:ms(sum(large)),
    mean:['active','admit','queue','tail'].map(mean),
    focus:a.filter(g=>g.id===44||g.lag>150000).map(g=>[g.order,g.id,...[g.lag,g.active,g.admit,g.queue,g.tail].map(ms)])};
}
function check(name,data,x,y,burst=true){
  assert.deepEqual(data.map(t=>t.order+t.arm).sort(),['1'+x,'1'+y,'2'+x,'2'+y].sort());
  assert(data.every(t=>!!t.burst===burst));
  for(const arm of [x,y])console.log(name,arm,JSON.stringify(summarize(data.filter(t=>t.arm===arm))));
}
check('ahead',read('ahead'),'vector','overlap');
for(const name of ['wide','split','dense']){
  const pair=read(name);
  assert.equal(pair.length,2);
  for(const [index,data] of pair.entries())verifyDecoder(index+1,data,true);
  for(const kind of [0,2]){
    const part=pair.flat().filter(r=>r[1]===kind);
    compare(name+' kind '+kind,part,3,4);
  }
}
check('receipt',read('receipt'),'band','paint');
const one=read('receipt'),two=read('back');
check('back',two,'band','paint');
assert.deepEqual(two.map(t=>t.order+t.arm),one.map(t=>t.order+t.arm).reverse());
function latency(data){
  const cuts=[],grants=[],stalls=[],hold=[];
  for(const t of data){
    const {runs}=schedule(t.order,!!t.burst,true);
    for(const [i,[id,tick]] of t.grants.entries()){
      const r=t.rows[id-1],prev=t.rows[r[12]-1];
      if(!prev)continue;
      assert(tick>=prev[10]&&r[10]>=prev[11]);
      if(t.arm==='paint')assert(tick>=t.transport[i-1][7]);
      const p=t.phases[id-1],end=prev[11];
      // Grant may precede the next decode. Preparation and prior display
      // overlap only while both are actually in progress.
      grants.push(Math.max(0,end-tick));
      const parallel=Math.max(0,Math.min(end,p[7])-p[2]);
      if(parallel)assert(tick<end);
      hold.push(Math.max(0,end-t.relay[i][1]));
      if(runs.some(run=>run.end===id)){
        const done=r[8],unpaid=Math.max(0,Math.min(end,tick)-done);
        // Count elapsed wait only until the credit, excluding subsequent
        // preparation and the reserved slot's private copy.
        cuts.push([unpaid,parallel,Math.max(0,end-done),r[11]-done]);
        if(runs[8].end===id)stalls.push([t.order,...cuts.at(-1).map(ms)]);
      }
    }
  }
  assert.equal(cuts.length,data.length*12);
  const mean=a=>ms(sum(a)/a.length);
  return {early:grants.filter(Boolean).length,held:hold.filter(Boolean).length,
    means:[0,1,2,3].map(j=>mean(cuts.map(a=>a[j]))),p95:[0,1,2,3].map(j=>ms(pct95(cuts.map(a=>a[j])))),stalls};
}
for(const arm of ['overlap','vector','paint','band']){
  const data=[...one,...two,...read('ahead')].filter(t=>t.arm===arm);
  console.log('stage',arm,JSON.stringify(latency(data)));
}
for(const arm of ['band','paint']){
  const stats=summarize([...one,...two].filter(t=>t.arm===arm));
  assert.equal(stats.n,48);
  console.log('both',arm,JSON.stringify(stats));
}
check('interval',read('interval'),'band','paint',false);
for(const arm of ['band','paint']){
  const rows=read('interval').filter(t=>t.arm===arm);
  console.log('interval stage',arm,JSON.stringify(latency(rows)));
}
// End of the direct comparison.
const gate=read('adaptive');
assert.deepEqual(gate.map(t=>t.order),[1,2,2,1]);
for(const t of gate){
  assert(t.burst&&t.arm==='adaptive'&&t.grants.length===t.receipts.length);
}
function auditGate(data){
  let fast=0,late=0,early=0;
  for(const t of data){
    assert.equal(t.receipts.length,t.grants.length);
    for(const [i,[id,received]] of t.receipts.entries()){
      const r=t.rows[id-1];
      assert.equal(id,t.grants[i][0]);
      assert(Number.isSafeInteger(received)&&received>=t.transport[i][7]&&received<=r[11]);
      if(i+1===t.grants.length)continue;
      const grant=t.grants[i+1][1];
      assert(grant>=received);
      if(received-r[5]<=16666){fast++;early+=Number(grant<r[11]);}
      else{late++;assert(grant>=r[11]);}
    }
  }
  assert(early>0&&late>0&&early<=fast);
  console.log('adaptive grants',JSON.stringify({fast,late,early}));
}
auditGate(gate);
console.log('adaptive stage',JSON.stringify(latency(gate)));
for(const [key,rows] of [['first',gate.slice(0,2)],['second',gate.slice(2)],['both',gate]]){
  console.log('adaptive',key,JSON.stringify(summarize(rows)));
}

// End of adaptive burst.
const regular=read('regular');
assert.deepEqual(regular.map(t=>t.order),[2,1]);
for(const t of regular)assert(!t.burst&&t.arm==='adaptive');
auditGate(regular);
console.log('regular stage',JSON.stringify(latency(regular)));
console.log('regular',JSON.stringify(summarize(regular)));
const groups=read('tabs');
assert.equal(groups.length,2);
for(const tabs of groups){
assert.equal(tabs.rejected,0);
assert.equal(tabs.peak,4);
assert.deepEqual(tabs.snapshots.at(-1),[5,5,0,0,0]);
assert.deepEqual(tabs.checks.map(a=>a[0]),[4,1,3,2,5,2,1,4,5]);
const reference=first.find(t=>t.order===1&&t.arm==='counted');
for(const [,n,hash] of tabs.checks){
  assert(n%76<=1&&n>=76&&n<=913);
  assert.equal(hash,reference.hashes[(Math.floor(n/76)-1)*2+n%76]);
}
console.log('tabs',tabs.checks.length);
}
for(const change of [
  t=>{t.grants[1][1]=t.rows[0][10]-1;},
  t=>{t.rows[t.grants[1][0]-1][10]=t.rows[0][11]-1;},
  t=>{t.rows[t.grants[1][0]-1][12]=0;},
  t=>{t.relay[0][2]=0;},
  t=>{t.hashes[1]='f'.repeat(64);},
  t=>{t.bodies[0]='f'.repeat(64);},
  t=>{t.ended=0;},
  t=>{t.maps=1;},
]){
  const bad=structuredClone(one.find(t=>t.arm==='paint'));change(bad);
  assert.throws(()=>summarize([bad]),assert.AssertionError);
}
console.log('negative checks',8);
const windowRows=read('window');
assert.deepEqual(windowRows.map(w=>w.mode),[2,3,3,1]);
const old=JSON.parse(readFileSync(new URL('./window-89-19.json',import.meta.url)));
for(const [i,t] of windowRows.entries()){
  assert.equal(t.frames,72);assert.equal(t.draws,72);
  assert.deepEqual(t.summary,{live:false,delivered:72,ended:1,helpers:0,alive:0});
  assert.deepEqual(t.tiles,[[0,0],...Array(71).fill([1,0])]);
  assert.match(t.hash,/^[0-9a-f]{64}$/);
  assert.equal(t.hash,i===3?old[2].hash:windowRows[0].hash);
  if(i<3)assert.deepEqual(t.groups,[0,...Array(71).fill(1)]);
  if(t.mode===3){
    assert.deepEqual(t.bands,[[2,1],...Array(71).fill([0,0])]);
    assert.equal(t.receipts,i===2?72:0);
  }
}
console.log('window checks',windowRows.length);
