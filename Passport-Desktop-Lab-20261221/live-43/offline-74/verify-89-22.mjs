// Numeric evidence from the isolated receiver. No capture, host or child process access.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {idAt,phase,sum,median,pct95} from '../offline-61/replay.mjs';
import {guardGrowth,resourceStats,verifySettled} from './app/soak-89-22.mjs';

const load=file=>JSON.parse(readFileSync(new URL(file,import.meta.url)));
const uint=v=>Number.isSafeInteger(v)&&v>=0;
const round=v=>Number(v.toFixed(2));
const stats=ms=>{
  const t=ms.filter(n=>n!==null);
  assert(t.every(n=>Number.isFinite(n)&&n>=0));
  return {expected:ms.length,shown:t.length,within150:t.filter(n=>n<=150).length,within120:t.filter(n=>n<=120).length,
    median:t.length?round(median(t)):null,p95:t.length?pct95(t):null,max:t.length?Math.max(...t):null};
};
export function verify({result:r,data,rounds},mode){
  assert.equal(r.soak,mode);
  const duration={fast15:15,pulse15:15,fast120:120,wall15:900,wall120:7200,drop:20,cancel:20,live15:900,live120:7200}[mode];
  assert(duration&&uint(r.durationMs)&&r.durationMs>0&&r.durationMs<duration*1000+30000);
  const live=mode.startsWith('live'),cut=['cancel','drop'].includes(mode);
  assert.deepEqual([r.alive,r.slots,r.helpers,r.ended],[0,0,0,1]);
  assert.equal(r.error,mode==='drop'?'receiver':null);
  if(mode==='cancel')assert(uint(r.closeMs)&&r.closeMs<7000);
  else assert.equal(r.closeMs,null);
  const {samples,resources,observations}=data;
  assert.equal(r.checkpoints,samples.length);
  assert.equal(r.segments,observations.length);
  assert(r.inputs>=r.outputs&&r.outputs>=r.paintCount&&r.paintCount>0);
  assert(r.retained<=4096&&r.evicted+r.retained<=r.inputs);
  let prev=0,seen=0;
  for(const row of observations){
    const [at,n,first,last,maximum]=row;
    assert(row.length===5&&row.every(uint)&&at>=prev&&at<=r.durationMs+3000);
    if(n){
      assert(first>seen&&last<=r.inputs&&last-first+1>=n&&n<=8192);
      seen=last;
    }else assert.equal(first+last+maximum,0);
    prev=at;
  }
  assert.equal(sum(observations.map(a=>a[1])),r.paintCount);
  let cursor=0,submitted=0,displayed=0;
  prev=0;
  for(const row of samples){
    const [at,n,s,p,,,retained]=row;
    assert(row.length===7&&row.every(uint)&&at>=prev&&at-prev<12000&&at<=r.durationMs+3000);
    cursor+=n;submitted+=s;displayed+=p;
    assert(retained<=4096&&retained<=cursor&&n<=4096&&submitted<=cursor&&displayed<=cursor);
    prev=at;
  }
  if(cut){
    assert(r.inputs<6400&&cursor<=r.inputs&&r.durationMs<12000);
  }else{
    assert(r.durationMs>=duration*1000-3000);
    assert.equal(cursor,r.inputs);assert.equal(submitted,r.inputs);assert.equal(displayed,r.outputs);
    assert.equal(r.evicted+r.retained,r.inputs);
    assert(r.durationMs-prev<3000);
    if(!live)assert.equal(r.inputs,duration*(mode==='wall15'?40:mode==='wall120'?144:320));
  }
  assert.deepEqual(resourceStats(resources,r.durationMs,duration>=900?5000:1000),r.counts);
  assert(r.counts.first<1000,'missing first resource sample');
  // Replay every completed minute, including spikes that later subsided.
  for(let i=1;i<resources.length;i++){
    if(Math.floor(resources[i][0]/60000)!==Math.floor(resources[i-1][0]/60000))
      guardGrowth(resources.slice(0,i+1));
  }
  guardGrowth(resources);
  assert.equal(r.rounds,rounds.length);
  assert.equal(rounds.length,live?duration/60:0);
  if(live)assert.equal(observations.length,5*rounds.length);
  for(const [i,t] of rounds.entries()){
    assert.equal(t.n,i+1);
    assert(t.offset>i*60000+38000&&t.offset<(i+1)*60000);
    assert.equal(t.ms.length,48);assert.equal(t.backwards,0);
    assert(t.ms.every(n=>n===null||Number.isFinite(n)));
    if(t.reason==='complete'){
      assert.equal(t.confirmed,48);assert(t.ms.every(n=>n!==null&&n>=0));
      assert(t.clock.startRtt>0&&t.clock.endRtt>0&&Math.max(t.clock.startRtt,t.clock.endRtt)<25&&Math.abs(t.clock.skew)<15);
    }
    if(t.settled)verifySettled(t.restored);
  }
  assert.equal(r.incompleteRounds,rounds.filter(t=>t.reason!=='complete'||!t.settled||!t.glyphs||!t.finalText).length);
  return r;
}

function verifyFixtures(){
  const list=load('soak-89-22.json');
  const modes=['fast15','cancel','drop','fast120'];
  assert.equal(list.length,modes.length);
  for(const [i,d] of list.entries()){
    const r=verify(d,modes[i]);
    console.log(r.soak,JSON.stringify([r.durationMs,r.inputs,r.outputs,r.evicted,r.segments,r.closeMs]));
  }
  const edits=[
    r=>r.result.alive++,r=>r.result.slots++,r=>r.data.samples.pop(),
    r=>r.data.samples[1][1]++,r=>r.data.observations[1][2]=0,
    r=>r.data.resources.pop(),r=>r.result.inputs++,r=>r.result.durationMs=800,
    r=>{
      r.data.resources.shift();
      r.result.counts=resourceStats(r.data.resources,r.result.durationMs,1000);
    }
  ];
  for(const edit of edits){
    const r=structuredClone(list.at(-1));edit(r);
    assert.throws(()=>verify(r,'fast120'),assert.AssertionError);
  }
  console.log('invalid replays rejected',edits.length);
}

function describeReal(d){
  const r=verify(d,'live15');
  const {resources}=d.data;
  const accepted=d.rounds.filter(t=>t.reason==='complete');
  const focus=group=>{
    const pick=key=>group.flatMap(t=>t.ms.filter((_,i)=>!key||phase(idAt(i))===key));
    return {all:stats(pick()),moving:stats(pick('sustained')),transition:stats(pick('transition')),
      start:stats(pick('start')),onset:stats(pick('onset')),still:stats(pick('still'))};
  };
  const outcome=focus(accepted);
  console.log('overall',JSON.stringify(outcome));
  const over=new Map(),movingBeforePost=[],maxPost=[];
  for(const t of accepted){
    const m=focus([t]).moving;
    // The Mac confirmation of a mark can precede its arrival on the tab.
    // Bound the tail using all five observation segments in the minute.
    const segments=d.data.observations.slice((t.n-1)*5,t.n*5);
    assert(sum(segments.map(a=>a[1]))>=t.confirmed);
    const maximum=Math.max(...segments.map(a=>a[4]));
    maxPost.push(maximum);
    for(const [i,ms] of t.ms.entries())if(phase(idAt(i))==='sustained')
      movingBeforePost.push(Math.max(0,ms-maximum));
    for(const [i,ms] of t.ms.entries())if(ms>150){
      const id=idAt(i);over.set(id,(over.get(id)||0)+1);
    }
    console.log('minute',t.n,JSON.stringify([m.within150,m.median,m.p95,m.max,maximum]));
  }
  console.log('post to canvas',JSON.stringify({max:Math.max(...maxPost),
    over150AfterSubtractingMinuteMax:movingBeforePost.filter(n=>n>150).length,
    maxRemainder:round(Math.max(...movingBeforePost))}));
  console.log('over150',JSON.stringify([...over].sort((a,b)=>b[1]-a[1])));
  for(const position of [10,11,12]){
    const ms=accepted.flatMap(t=>t.ms.filter((_,i)=>idAt(i)%16===position));
    console.log('motion',position-9,JSON.stringify(stats(ms)));
  }
  const ids=new Set([12,33,58,...over.keys()]);
  const indexes=Array.from({length:48},(_,i)=>idAt(i));
  for(const id of ids){
    const ms=accepted.map(t=>t.ms[indexes.indexOf(id)]);
    console.log('marker',id,JSON.stringify(stats(ms)));
  }
  console.log('clock',JSON.stringify({
    worstRtt:Math.max(...accepted.flatMap(t=>[t.clock.startRtt,t.clock.endRtt])),
    maxAbsSkew:Math.max(...accepted.map(t=>Math.abs(t.clock.skew)))
  }));
  for(const start of [0,5,10]){
    const g=accepted.filter(t=>t.n>start&&t.n<=start+5);
    const rows=resources.filter(a=>a[0]>=start*60000&&a[0]<(start+5)*60000);
    assert(rows.length>0);
    const mean=f=>round(sum(rows.map(f))/rows.length);
    console.log('block',start+1,JSON.stringify({...focus(g),
      meanMiB:[2,4,6].map(k=>mean(a=>a[k]/1024)),meanHandles:mean(a=>a[7]+a[8]+a[9]),
      combinedMiB:mean(a=>(a[2]+a[4]+a[6])/1024)}));
  }
  const all=d.rounds.flatMap(t=>t.restored);
  const peak=keys=>Math.max(...resources.map(a=>sum(keys.map(k=>a[k]))));
  console.log('peaks',JSON.stringify({combinedMiB:round(peak([2,4,6])/1024),handles:peak([7,8,9]),
    inputsPerInterval:Math.max(...d.data.samples.map(a=>a[1])),
    maxSampleInterval:Math.max(...d.data.samples.map((a,i,s)=>a[0]-(s[i-1]?.[0]??0)))}));
  console.log('resource checks',JSON.stringify(r.counts));
  console.log('text',JSON.stringify({readings:all.length,failed:all.filter(a=>a[2]+a[3]>0).length,
    minError:Math.min(...all.map(a=>a[4])),maxError:Math.max(...all.map(a=>a[4])),
    at:[100,300,550].map(t=>stats(all.filter(a=>a[5]===t).map(a=>a[1])))}));
  assert.equal(r.incompleteRounds,0);
  for(const edit of [
    t=>t.clock.skew=20,t=>t.confirmed--,t=>t.ms[0]=null,t=>t.restored.pop(),
    t=>t.restored[0][2]++,t=>t.finalText=false,t=>t.backwards++,t=>t.glyphs=false
  ]){
    const bad=structuredClone(d);edit(bad.rounds[1]);
    assert.throws(()=>verify(bad,'live15'),assert.AssertionError);
  }
}
if(import.meta.main){
  verifyFixtures();
  describeReal(load('live-89-22.json'));
}
