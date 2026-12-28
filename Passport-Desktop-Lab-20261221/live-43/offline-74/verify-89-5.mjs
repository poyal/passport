// Reopen in the same app without forcing collection. Frame and packet counts
// are cumulative across connections. Timings and memory are per round.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const soak=process.argv[2]==='--soak';
assert.deepEqual(process.argv.slice(2),soak?['--soak']:[]);
const records=JSON.parse(await readFile(new URL(soak?'soak-89-7.json':'reopen-89-5.json',import.meta.url)));
const safe=x=>Number.isSafeInteger(x)&&x>=0;
const keys=['main','renderer','gpu','other'];
function verify(data){
  assert.equal(data.length,soak?10:6);
  const cycles=soak?12:2,scheduled=soak?[0,6,12]:[0,2];
  let delivered=0,merged=0;
  const after=[];
  for(const [i,r] of data.entries()){
    const n=(i+1)*2;
    assert.equal(r.round,i+1);
    assert.equal(r.cycles,cycles);
    assert(safe(r.elapsedMs)&&r.elapsedMs>=cycles*5000-150);
    const last=soak&&i===data.length-1;
    if(soak)assert(safe(r.totalMs)&&r.totalMs-(i?data[i-1].totalMs:0)>=r.elapsedMs+(last?59990:29990));
    assert.equal(r.ended,n);
    for(const v of [r.alive,r.rejected,r.helpers])assert.equal(v,0);
    assert.equal(r.checks.length,2*cycles);
    assert(r.checks.every(safe));
    assert.deepEqual(r.readings.map(x=>x.cycle),scheduled);
    for(const p of r.readings){
      assert(safe(p.electronKiB)&&p.electronKiB>0);
      assert.equal(p.native.length,2);
      assert(p.native.every(a=>a.length===2&&a.every(v=>safe(v)&&v>0)));
    }
    assert.deepEqual(r.stats,{started:n,ended:n,raw:(26*cycles+1)*n,zlib:(25*cycles+1)*n,
      mvs:(49*cycles+1)*n,fragmented:n,errors:0});
    assert(safe(r.delivered)&&r.delivered>delivered&&safe(r.merged)&&r.merged>=merged);
    assert.equal(r.delivered+r.merged,n*(50*cycles+1));
    delivered=r.delivered;merged=r.merged;
    assert.deepEqual(r.markers.map(m=>m.phase),[...(!i?['baseline']:[]),...scheduled.map(n=>'run-'+n),
      'closed-0','closed-10','closed-30',...(last?['closed-60']:[])]);
    for(const m of r.markers){
      for(const k of keys)assert(safe(m[k])&&m[k]>0);
      assert([m.heapUsed,m.external,m.arrayBuffers].every(safe));
      const active=m.phase.startsWith('run-')?2:0;
      assert.equal(m.workers,active);assert.equal(m.canvases,active);
      assert(Number.isSafeInteger(m.ms));
      if(m.phase==='baseline'){
        assert.equal(m.ms,0);assert(m.slots===null||m.slots===0);
      }else assert.equal(m.slots,active);
      if(m.phase==='run-0')assert(m.ms>=-2300&&m.ms<9850);
      if(active&&m.phase!=='run-0'){
        const cycle=Number(m.phase.slice(4));
        assert(m.ms>=cycle*5000-150&&m.ms<=r.elapsedMs);
      }
      if(m.phase.startsWith('closed-')){
        const due=Number(m.phase.slice(7))*1000;
        assert(m.ms>=due-10&&m.ms<due+1000);
      }
    }
    after.push(r.markers.find(m=>m.phase==='closed-30'));
  }
  return {after,delivered,merged};
}
const {after,delivered,merged}=verify(records);
for(const mutate of [r=>r.pop(),r=>r[2].markers.at(-1).slots++,r=>r[2].markers.at(-1).canvases++,
  r=>r[4].markers.at(-1).ms=0,r=>r[5].rejected++,r=>r[4].checks.pop(),r=>r[1].delivered--,
  r=>r[1].stats.raw++,r=>r[3].readings[1].native.pop(),r=>r[1].markers[0].gpu=0]){
  const copy=structuredClone(records);mutate(copy);
  assert.throws(()=>verify(copy),assert.AssertionError);
}
const mib=n=>(n/1024).toFixed(2);
const total=m=>keys.reduce((n,k)=>n+m[k],0);
const rows=[records[0].markers[0],...after];
for(const [i,m] of rows.entries())console.log(i,...keys.map(k=>mib(m[k])),mib(total(m)));
console.log('delivered',delivered,'merged',merged,'checks',records.flatMap(r=>r.checks).length,
  'handles',records.flatMap(r=>r.readings.map(x=>x.native[0][1]+x.native[1][1])).join(','));
console.log('last-first MiB',mib(total(after.at(-1))-total(after[0])),'GPU',mib(after.at(-1).gpu-after[0].gpu));
if(soak){
  const last=records.at(-1),end=last.markers.at(-1);
  const mean=(a,f)=>mib(a.reduce((n,m)=>n+f(m),0)/a.length);
  const native=records.flatMap(t=>t.readings.map(x=>x.native.reduce((n,p)=>n+p[0],0)/1024));
  console.log('totalMs',last.totalMs,'activeMs',records.reduce((a,r)=>a+r.elapsedMs,0),
    'native min max MiB',mib(Math.min(...native)),mib(Math.max(...native)));
  for(const a of [after.slice(0,5),after.slice(5)])
    console.log('half mean MiB',...keys.map(k=>mean(a,m=>m[k])),mean(a,total));
  console.log('closed 60s',...keys.map(k=>mib(end[k])),mib(total(end)));
  for(const mutate of [r=>{r[1].totalMs=0;},r=>r.at(-1).markers.pop()]){
    const copy=structuredClone(records);mutate(copy);
    assert.throws(()=>verify(copy),assert.AssertionError);
  }
}
