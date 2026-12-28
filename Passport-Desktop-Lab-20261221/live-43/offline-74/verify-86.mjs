import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {quant} from './app/bursts-stats.mjs';
const long=process.argv[2]==='--slot-long';
const idle=process.argv[2]==='--idle';
const background=process.argv[2]==='--background';
const blocks=process.argv[2]==='--blocks';
const mapped=blocks||background||idle||long||process.argv[2]==='--slot';
if(process.argv[2])assert(mapped);
const name=blocks?'tabs-89-8.json':background?'hold-89-8.json':idle?'idle-89-4.json':
  long?'hold-89-3.json':mapped?'hold-88-23.json':'hold-86.json';
const d=JSON.parse(await readFile(new URL(name,import.meta.url),'utf8'));
if(mapped)assert(d.slot&&d.cycles===(blocks?24:background?66:idle?36:long?180:60));
if(blocks)assert(Number.isInteger(d.indexed)&&d.indexed>=2&&d.indexed<=d.delivered);
function verify(d){
  const {cycles,stats,elapsedMs,checks,readings}=d;
  assert(Number.isInteger(cycles)&&cycles>=2&&cycles<=1200);
  assert(elapsedMs>=cycles*5000-150);
  assert(d.ended===2&&d.alive===0&&stats.started===2&&stats.ended===2&&stats.errors===0);
  assert.equal(d.delivered+d.merged,2*(cycles*50+1));
  assert.equal(stats.mvs,2*(cycles*49+1));
  assert.equal(stats.raw,2*(cycles*26+1));
  assert.equal(stats.zlib,2*(cycles*25+1));
  assert(d.bytes>0&&d.bytes<d.plainBytes&&d.regionDeltas>0&&d.regionRaw>0&&d.regionSkip>0);
  assert.equal(checks.length,2*cycles);
  assert(checks.every(n=>Number.isSafeInteger(n)&&n>=0));
  const scheduled=[0];
  for(let n=1;n<=cycles;n++)if(n%6===0||n===cycles)scheduled.push(n);
  assert.deepEqual(readings.map(x=>x.cycle),scheduled);
  if(idle){
    const phases=['baseline',...scheduled.map(n=>'run-'+n),'closed-0','closed-10','closed-30'];
    assert.deepEqual(d.markers.map(m=>m.phase),phases);
    let lastRun=-Infinity;
    for(const m of d.markers){
      assert([m.main,m.renderer,m.gpu,m.heapUsed].every(n=>Number.isSafeInteger(n)&&n>0));
      assert([m.other,m.external,m.arrayBuffers].every(n=>Number.isSafeInteger(n)&&n>=0));
      assert(Number.isSafeInteger(m.ms));
      const active=m.phase.startsWith('run-');
      assert.equal(m.workers,active?2:0);
      if(m.phase==='baseline'){
        assert.equal(m.ms,0);assert(m.slots===null||m.slots===0);
      }else if(active){
        assert.equal(m.slots,2);
        const cycle=Number(m.phase.slice(4));
        assert(m.ms>lastRun&&m.ms>=cycle*5000-(cycle?150:2300));
        lastRun=m.ms;
      }else{
        assert.equal(m.slots,0);
        const target=Number(m.phase.slice(7))*1000;
        assert(m.ms>=target-10&&m.ms<target+1000);
      }
    }
  }
  for(const r of readings){
    assert(r.native.length===2&&r.native.every(a=>a.length===2));
    assert([r.electronKiB,...r.native.flat()].every(v=>Number.isSafeInteger(v)&&v>0));
  }
  const trend=values=>[values[0],values.at(-1),Math.min(...values),Math.max(...values)];
  return {elapsedMs,frames:d.delivered+d.merged,checks:checks.length,comparedPixels:checks.length*2560*1440,
    restoreMs:quant(checks.filter((_,i)=>!(i%2))),switchMs:quant(checks.filter((_,i)=>i%2)),
    electronKiB:trend(readings.map(r=>r.electronKiB)),
    nativeBytes:trend(readings.map(r=>r.native[0][0]+r.native[1][0])),
    handles:trend(readings.map(r=>r.native[0][1]+r.native[1][1]))};
}
for(const mutate of [r=>r.checks.pop(),r=>r.readings[0].native.pop(),r=>r.stats.mvs--,r=>r.alive++]){
  const bad=structuredClone(d);mutate(bad);assert.throws(()=>verify(bad));
}
console.log(JSON.stringify(verify(d)));
if(idle){
  for(const mutate of [r=>r.markers.pop(),r=>r.markers.at(-1).slots++,r=>r.markers.at(-1).ms=0,
    r=>r.markers[1].workers=0,r=>r.markers[0].renderer=-1]){
    const bad=structuredClone(d);mutate(bad);assert.throws(()=>verify(bad));
  }
  for(const m of d.markers){
    const values=[m.main,m.renderer,m.gpu,m.other];
    console.log(m.phase,'MiB main renderer gpu other total',
      [...values,values.reduce((a,b)=>a+b)].map(n=>(n/1024).toFixed(2)).join(' '));
  }
}
if(long){
  const samples=d.readings.slice(1);
  assert.equal(samples.length,30);
  const means=Array.from({length:3},(_,i)=>samples.slice(i*10,i*10+10)
    .reduce((total,r)=>total+r.electronKiB,0)/10240);
  console.log('fiveMinuteMeanMiB='+means.map(v=>v.toFixed(2)).join(','));
}
