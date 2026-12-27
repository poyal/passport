// Replay numeric samples only. No host, Electron, compiler or credentials.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {quant} from './app/bursts-stats.mjs';
const src=JSON.parse(await readFile(new URL('flow-88.json',import.meta.url),'utf8'));
const total=(rows,fn)=>rows.reduce((s,r)=>s+fn(r),0);
const sum=(rows,k)=>total(rows,r=>r[k]);
const ms=n=>Math.round(n/100)/10;
const rates=[30,45,60,75];
const order=['base','both','both','base','copy','lean','ahead','wide','adaptive','both','base','base','both','adaptive','wide'];
function check({tabs,sweep,correctness}){
  assert.deepEqual(correctness,[65600,131072,8466,65,958464000]);
  assert.deepEqual(Object.keys(sweep),['motion','region-band','reference']);
  for(const [name,rows] of Object.entries(sweep)){
    assert.equal(rows.length,12);
    const expected=[[3,512,3],[3,512,4],[3,512,5],[3,512,6],[3,256,6],[2,512,6]];
    for(const [i,row] of rows.entries()){
      assert.deepEqual(row.slice(0,4),[+(i>=6),...expected[i<6?i:11-i]]);
      assert.equal(row.length,name==='region-band'?94:46);
      assert(row.slice(4).every(v=>Number.isSafeInteger(v)&&v>0));
    }
  }
  assert.deepEqual(tabs.map(t=>t.arm),order);
  for(const r of tabs){
    const {clock:c,arm,reader:b,windows:w}=r;
    assert.equal(c.inputs,1233);assert.equal(r.processed,c.inputs);
    assert.equal(c.outputs,r.commits);assert.equal(r.merged+r.commits,c.inputs);
    assert.equal(c.missing+c.alignedBack,0);assert(c.minAlignedMs===0&&c.minRawMs<=0&&c.skewMs<50);
    assert.equal(b.bytes,r.bytes+192*16+1232*24);
    assert.equal(r.bytes,106420096);
    assert.equal(r.saved,['base','lean'].includes(arm)?0:r.bytes);
    assert.equal(b.buffered,0);
    assert(b.peak>0&&b.peak<=(arm==='wide'?524288:131072));
    assert.deepEqual(w.map(a=>a.hz),rates);
    assert.equal(sum(w,'pauses'),b.pauses);
    assert(r.longest<=sum(w,'blocked'));
    if(arm==='adaptive')assert(r.pregrants+r.withheld>0);
    for(const x of w){
      assert([x.pauses,x.blocked,x.resume,x.last,x.mvs].every(v=>Number.isSafeInteger(v)&&v>=0));
      assert.equal(x.shown.length,48);assert.equal(x.done.length,48);
      assert(x.shown.every(v=>v===null||Number.isSafeInteger(v)&&v>=0));
      assert(x.done.every(v=>Number.isSafeInteger(v)&&v>=0));
      assert(x.shown.at(-1)!==null&&x.last>=x.shown.at(-1));
    }
  }
}
check(src);
for(const f of [r=>r.tabs[2].reader.pauses++,r=>r.tabs[1].clock.alignedBack++,
  r=>r.tabs[0].windows[1].shown.pop(),r=>r.sweep.motion[1].pop(),r=>r.tabs[1].saved--,
  r=>r.tabs[1].windows[1].shown[47]=null]){
  const copy=structuredClone(src);f(copy);assert.throws(()=>check(copy));
}
const digest=rows=>{
  const due=rows.flatMap(r=>r.shown),seen=due.filter(v=>v!==null);
  const per=k=>ms(sum(rows,k)/rows.length);
  return {n:due.length,shown:seen.length,ok:seen.filter(v=>v<=150).length,visibleMs:quant(seen),
    end:quant(rows.map(r=>r.last)),pauses:Math.round(sum(rows,'pauses')/rows.length),
    fullMs:per('blocked'),resumeMs:per('resume'),mvsMs:per('mvs'),
    first8:quant(rows.flatMap(r=>r.done.slice(0,8))),last8:quant(rows.flatMap(r=>r.done.slice(-8)))};
};
const collect=arm=>src.tabs.filter(t=>t.arm===arm).flatMap(t=>t.windows);
for(const arm of new Set(order)){
  const a=collect(arm);
  console.log(arm,JSON.stringify(digest(a)));
  if(['base','both','adaptive','wide'].includes(arm))for(const hz of rates){
    console.log(arm,hz,JSON.stringify(digest(a.filter(x=>x.hz===hz))));
  }
}
const clocks=src.tabs.map(t=>t.clock);
console.log('clocks',sum(clocks,'inputs'),sum(clocks,'rawBack'),sum(clocks,'alignedBack'),Math.min(...clocks.map(c=>c.minRawMs)));
