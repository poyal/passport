// This verifier reads numeric ledgers and synthetic canvas hashes only.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {verify} from './verify-89-7.mjs';
import {schedule,verifyDecoder} from './tab-89-13.mjs';
const read=name=>JSON.parse(readFileSync(new URL('./'+name+'-89-13.json',import.meta.url)));
const round=n=>Number(n.toFixed(2)),ms=us=>round(us/1000);
const q=v=>[median(v),pct95(v),Math.max(...v)].map(ms);
const native=read('native');
assert.equal(native.length,4);
for(const [i,data] of native.entries())verifyDecoder(i+1,data);
const patches=native.flat().filter(r=>r[1]===2);
const ns=i=>sum(patches.map(a=>a[i]));
console.log('partial only',JSON.stringify({inputs:patches.length,ms:[3,4].map(i=>round(ns(i)/1e6)),
  gain:round((1-ns(4)/ns(3))*100),faster:patches.filter(r=>r[4]<r[3]).length,
  timing:[3,4].map(i=>q(patches.map(r=>r[i]/1000)))}));

const stress=read('stress');
const sequence=[[1,'base'],[1,'spans'],[1,'both'],[2,'both'],[2,'spans'],[2,'base'],
  [3,'spans'],[3,'both'],[3,'base'],[4,'base'],[4,'both'],[4,'spans']];
function analyze(batch,expected,burst){
  assert.deepEqual(batch.map(r=>[r.order,r.arm]),expected);
  const byArm={};
  for(const data of batch){
    const {order,arm,rows}=data;
    assert.equal(data.burst??false,burst);
    assert.equal(data.mode,'observe');
    const reference=stress.find(t=>t.order===order&&t.arm==='base');
    const target=schedule(order,burst);
    const cases=verify(data,reference,target);
    assert.equal(cases.length,12);
    for(const [k,g] of cases.entries()){
      const {begin,end,idle}=target.runs[k];
      assert.equal(end-begin,75);
      const times=rows[end-1],due=target.events[end-1][1];
      const [start,,,,,,,enter,done,,out,ack]=times;
      const segments=[start-due,enter-start,done-enter,out-done,ack-out];
      assert(segments.every(n=>n>=0));
      assert.equal(sum(segments),g.lag);
      assert(ack<target.events[idle-1][1]);
      const run=rows.slice(begin,end);
      const shown=run.filter(x=>x[11]).map(x=>x[11]);
      const gaps=shown.slice(1).map((t,i)=>t-shown[i]);
      assert.equal(shown.at(-1),ack);
      const work=kind=>sum(run.map((t,i)=>target.events[begin+i][0]===kind?t[9]:0));
      const matches=native[order-1].slice(75*k,75*(k+1));
      assert.deepEqual(matches.map(t=>t[2]),target.sizes.slice(begin,end));
      (byArm[arm]??=[]).push({...g,order,k,segments,full:work(0),partial:work(5),
        span:due-target.events[begin][1],decode:sum(run.map(t=>t[9])),gaps,
        idle:rows[idle-1][11]-target.events[idle-1][1]});
    }
  }
  const stats=a=>{
    const late=a.filter(g=>g.lag>150000);
    const mean=r=>r.length?[0,1,2,3,4].map(i=>ms(sum(r.map(g=>g.segments[i]))/r.length)):[];
    const window=r=>r.length?['span','decode'].map(key=>ms(sum(r.map(g=>g[key]))/r.length)):[];
    return {n:a.length,within:a.length-late.length,ms:q(a.map(g=>g.lag)),
      idle:q(a.map(g=>g.idle)),stages:mean(a),late:mean(late),
      lateWindow:window(late),onTimeWindow:window(a.filter(g=>g.lag<=150000)),
      gaps:q(a.flatMap(g=>g.gaps)),
      lateAtStart:late.filter(g=>g.segments[0]>150000).length,
      lateAtEntry:late.filter(g=>g.segments[0]+g.segments[1]>150000).length,
      outputs:sum(a.map(g=>g.outputs)),full:ms(sum(a.map(g=>g.full))),partial:ms(sum(a.map(g=>g.partial)))};
  };
  const title=burst?'stress':'recorded';
  for(const [name,a] of Object.entries(byArm)){
    a.sort((x,y)=>x.order-y.order||x.k-y.k);
    console.log(title,name,JSON.stringify(stats(a)));
  }
  for(const [before,after] of [['base','both'],['base','spans'],['spans','both']]){
    const a=byArm[before],b=byArm[after];
    if(!a||!b)continue;
    assert.deepEqual(a.map(g=>[g.order,g.k]),b.map(g=>[g.order,g.k]));
    const delta=a.map((g,i)=>b[i].lag-g.lag);
    const diff=v=>[v.filter(x=>x<0).length,ms(median(v))];
    console.log(title,before,after,JSON.stringify({fasterDelta:diff(delta),
      gained:a.filter((g,i)=>g.lag>150000&&b[i].lag<=150000).length,
      lost:a.filter((g,i)=>g.lag<=150000&&b[i].lag>150000).length,
      bySession:a.filter(g=>!g.k).map(g=>diff(delta.filter((_,i)=>a[i].order===g.order)))}));
  }
}
analyze(stress,sequence,true);
const stressOnly=process.argv[2]==='--stress-only';
assert.deepEqual(process.argv.slice(2),stressOnly?['--stress-only']:[]);
const timed=stressOnly?[]:read('timed');
if(!stressOnly)analyze(timed,[[1,'base'],[1,'both'],[4,'both'],[4,'base']],false);
const sweeps=read('boundaries');
assert.equal(sweeps.length,8);
for(const test of sweeps){
  assert.deepEqual([test.checks,test.states,test.writes],[113,7,401870]);
  assert.equal(test.ns.length,5);
  assert(test.ns.every(t=>t.length===2&&t.every(n=>Number.isSafeInteger(n)&&n>0)));
}
for(let i=0;i<5;i++){
  const a=sweeps.map(t=>t.ns[i]);
  const t0=sum(a.map(p=>p[0])),t1=sum(a.map(p=>p[1]));
  console.log('residual', [0,2,10,50,100][i], 'faster',a.filter(([x,y])=>y<x).length,
    'gain %',round(100*(1-t1/t0)),'ms',round(t0/1e6),round(t1/1e6));
}
for(const edit of [x=>x.rows.pop(),x=>x.rows[800][7]=0,x=>x.sizes[23]++,x=>x.edits.pop(),
  x=>x.hashes[3]=x.hashes[2],x=>x.bodies.pop(),x=>x.maps++,x=>x.ended--,
  x=>x.rows[75][11]=0,x=>x.transport.pop(),x=>x.report.us.wait++]){
  const bad=structuredClone(stress[2]);edit(bad);
  assert.throws(()=>verify(bad,stress[0],schedule(1,true)),assert.AssertionError);
}
for(const edit of [x=>x.pop(),x=>x[7][2]++,x=>x[7][3]=0,x=>x[7][0]=0]){
  const bad=structuredClone(native[0]);edit(bad);
  assert.throws(()=>verifyDecoder(1,bad),assert.AssertionError);
}
const all=stress.concat(timed);
console.log('sessions',all.length,'updates',sum(all.map(r=>r.rows.length)),'hashes',sum(all.map(r=>r.hashes.length)));
