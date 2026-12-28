// Offline numeric checks only. No executable, host or screen required.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95} from '../offline-61/replay.mjs';
const data=JSON.parse(await readFile(new URL('./partial-88-16.json',import.meta.url),'utf8'));
const modes=['base','partial'];
const positive=n=>Number.isSafeInteger(n)&&n>0;
function check(d){
  assert.equal(d.preview.length,2);
  for(const r of d.preview)assert.deepEqual(r,{live:false,delivered:72,ended:1,helpers:0,alive:0});
  assert.deepEqual(d.draws,[72,72]);
  assert.equal(d.counters.length,8);
  d.counters.forEach((a,i)=>{
    const on=i>>2,id=i%4;
    assert.deepEqual(a,[on,id,8192,4096,4096,...(on&&id<2?[4096,4096,1,0]:[0,0,4096,4096])]);
  });
  assert.equal(d.measurements.length,4);
  for(const t of d.measurements){
    assert.equal(t.rejected,13);assert.equal(t.corrupt,2);
    assert.deepEqual(t.series.map(r=>r.on),[0,1,1,0,1,0,0,1]);
    t.series.forEach((r,i)=>{
      assert.equal(r.reverse,i%2);assert.equal(r.samples.length,4);
      assert(r.samples.every(a=>a.length===32&&a.every(positive)));
    });
  }
  assert.deepEqual(d.tabs.map(t=>t.mode),[...modes,'partial','base','partial']);
  d.tabs.forEach((t,i)=>{
    const c=[6,6,5,5,2][i],fault=i===4;
    assert.deepEqual([t.cycles,t.started,t.ended,t.delivered,t.merged,t.peak,t.checks],
      [c,4*c,4*c,c*24,0,4,c*24]);
    assert(positive(t.paint.frames));assert.equal(t.paint.blank,0);assert.equal(t.paint.resizes,0);
    if(fault)assert.deepEqual([t.failedStreams,t.survivors],[2,4]);
    assert.equal(t.memory.length,c+(i===2||i===3?5:2));
    const first=t.memory[1];
    for(const [j,row] of t.memory.entries()){
      assert(row.length===7&&row.every(positive));
      if(j>0){
        // The retained failure notice adds one text node until the next open.
        assert.equal(row[2],first[2]-(fault&&j>1?1:0));
        assert.equal(row[3],first[3]);
        assert.equal(row[6],first[6]);
        assert(row[1]<first[1]+1024**2);
      }
      if(i>=2){
        const a=t.privateKiB[j];assert.equal(a.length,5);
        assert(a.every(n=>Number.isSafeInteger(n)&&n>=0));
        assert.equal(a[0]+a[1]+a[2],row[4]);
      }
    }
  });
}
check(data);
const invalid=[d=>d.tabs.pop(),d=>d.tabs[0].delivered--,d=>d.tabs[1].merged++,d=>d.tabs[2].peak--,
  d=>d.tabs[3].memory.pop(),d=>d.tabs[4].survivors--,d=>d.tabs[4].failedStreams--,d=>d.tabs[2].paint.blank++,
  d=>d.tabs[3].paint.resizes++,d=>d.tabs[0].memory[2][3]++,d=>d.tabs[2].privateKiB[0][0]++,
  d=>d.preview[0].alive++,d=>d.draws.pop(),d=>d.counters[4][6]--,d=>d.measurements[1].series.pop(),
  d=>d.measurements[0].series[0].samples[0][0]=-1,d=>d.measurements[2].series[0].on++,
  d=>d.measurements[3].series[0].samples[3].pop()];
for(const mutate of invalid){const copy=structuredClone(data);mutate(copy);assert.throws(()=>check(copy));}
// First measurement was a pilot. Pool the three repeat runs of the final build.
for(let id=0;id<4;id++){
  const results=modes.map((_,on)=>{
    const us=data.measurements.slice(1).flatMap(t=>t.series.filter(r=>r.on===on).flatMap(r=>r.samples[id]));
    assert.equal(us.length,384);
    return [median(us),pct95(us)];
  });
  console.log(JSON.stringify({id,us:results,medianChange:100*(results[1][0]/results[0][0]-1)}));
}
const total=k=>data.tabs.reduce((n,t)=>n+t[k],0);
console.log('verified connections='+total('ended')+' canvases='+total('checks')+
  ' animationFrames='+data.tabs.reduce((n,t)=>n+t.paint.frames,0)+' mutations='+invalid.length);
