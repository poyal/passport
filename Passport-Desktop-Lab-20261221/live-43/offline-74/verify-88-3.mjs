// Numerical replay of every completed isolated application trial in order.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {digest,total,pattern,step} from './app/credit-stats.mjs';
const runs=JSON.parse(await readFile(new URL('credits-88-3.json',import.meta.url),'utf8'));
const discovery='base priority ahead combined held rescue reserve late late-held late-held late reserve rescue held combined ahead priority base'.split(' ');
const confirm='base guard guard base held guard-held guard-held held'.split(' ');
const joint='joint base base joint joint-held held held joint-held'.split(' ');
const order=[...discovery,...confirm,...joint];
const count=(a,f)=>a.reduce((s,x)=>s+f(x),0);
const nat=x=>Number.isSafeInteger(x)&&x>=0;
function verify(runs){
  assert.deepEqual(runs.map(r=>r.arm),order);
  for(const {arm,all,clock,windows,pregrants} of runs){
    assert.deepEqual(windows.map(w=>w.n),pattern);
    assert(Object.values(all).every(nat));
    assert.equal(all.missing+all.incomplete+all.incompletePresent,0);
    assert.equal(all.serials,total);assert.equal(all.submitted,total);
    assert.equal(clock.inputs,total);assert.equal(clock.outputs,all.presented);
    assert.equal(clock.missing+clock.alignedBack,0);
    assert.equal(clock.minAlignedMs,0);assert(clock.skewMs>=0&&clock.skewMs<50);
    assert(nat(clock.rawBack)&&clock.rawBack<=total);
    assert.equal(all.presented,17+count(windows,w=>w.draws.length));
    assert.equal(all.mvsUs,count(windows,w=>w.mvs));
    const controlled=['held','rescue','late-held','guard-held','joint-held'].includes(arm);
    if(controlled)assert.equal(pregrants,arm==='held'?0:8);
    if(pregrants!==undefined)assert(nat(pregrants)&&pregrants<=all.presented);
    let start=2;
    for(const [i,w] of windows.entries()){
      assert([w.mvs,w.maxMerge,w.first,w.rest,w.stop,w.done].every(nat));
      assert(w.mvs>0&&w.draws.length>0);
      if(arm==='held')assert.equal(w.draws.length,1);
      if(['rescue','late-held','guard-held','joint-held'].includes(arm))assert.equal(w.draws.length,2);
      if(w.restProcess!==undefined)assert([w.restProcess,w.stopProcess].every(Number.isSafeInteger));
      let prev=start,max=0;
      for(const row of w.draws){
        assert.equal(row.length,10);
        assert(row.every((x,i)=>i===5?Number.isSafeInteger(x):nat(x)));
        const [id,after]=row;
        assert(prev<id&&prev<=after&&after<=id);
        max=Math.max(max,id-prev);prev=id;
      }
      assert.equal(prev,start+w.n);assert.equal(max,w.maxMerge);
      const first=w.draws[0];
      assert.equal(w.first,first[9]+(first[0]-start-1)*step(i));
      assert(w.draws.at(-1)[9]>=w.done-2);
      start+=w.n+2;
    }
    assert.equal(start,total+1);
  }
}
verify(runs);
for(const bad of [a=>a[0].clock.alignedBack++,a=>a[1].windows.pop(),a=>a[2].windows[0].first++,
  a=>a[4].windows[0].draws[0][0]--,a=>a[5].pregrants++,a=>a[2].all.mvsUs++,
  a=>a[3].windows[1].draws[0][6]=-1,a=>a[4].windows[0].maxMerge--]){
  const copy=structuredClone(runs);bad(copy);assert.throws(()=>verify(copy));
}
const groups=[runs.slice(0,discovery.length),runs.slice(discovery.length,-joint.length),runs.slice(-joint.length)];
for(const [i,group] of groups.entries())for(const arm of new Set(group.map(r=>r.arm))){
  const sel=group.filter(r=>r.arm===arm);
  const both=digest(sel);
  console.log(['discovery','confirm','final'][i],arm,JSON.stringify(both));
  if(process.argv.includes('--detail')){
    for(const step of [0,3])console.log(arm,step,JSON.stringify(digest(sel,step)));
    for(const r of sel){
      const a=digest([r]);
      console.log('run',arm,a.shown,a.within,a.first[0],a.last[0],a.last[2],a.rest[0],a.stop[0],r.pregrants??'-');
    }
  }
}
console.log('totals',runs.length,count(runs,r=>r.clock.inputs),count(runs,r=>r.all.presented),
  count(runs,r=>r.clock.rawBack),count(runs,r=>r.clock.alignedBack));
const percentiles=a=>{
  const t=a.toSorted((a,b)=>a-b),n=t.length;
  const round=x=>Math.round(x*10)/10;
  return [round((t[(n-1)>>1]+t[n>>1])/2),round(t[Math.ceil(.95*n)-1]),round(t[n-1])];
};
for(const [i,group] of groups.entries())for(const arm of new Set(group.map(r=>r.arm))){
  const s=group.filter(r=>r.arm===arm);
  const windows=s.flatMap(r=>r.windows);
  const small=windows.filter(w=>w.restProcess!==undefined).flatMap(w=>[w.restProcess,w.stopProcess]);
  const first=windows.map(w=>w.draws[0]);
  const all=windows.flatMap(w=>w.draws);
  console.log(['split','repeatSplit','finalSplit'][i],arm,JSON.stringify({firstReadyToGrant:percentiles(first.map(x=>Math.max(0,-x[5])/1000)),
    activePipe:percentiles(all.map(x=>Math.max(0,x[3]-Math.max(0,x[5]))/1000)),
    smallN:small.length,small:percentiles(small),pregrants:s.map(r=>r.pregrants??null),
    byN:[27,61].map(n=>percentiles(windows.filter(w=>w.n===n).map(w=>w.first))),
    lastByN:[27,61].map(n=>percentiles(windows.filter(w=>w.n===n).map(w=>w.draws.at(-1)[9]))),
    lastTimely:windows.filter(w=>w.draws.at(-1)[9]<=150).length}));
}
