// Replay just the second connection. Never pool the first stall with it.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {verify} from './verify-89-22.mjs';
import {checkFull} from './verify-89-24.mjs';
import {transitions,rates} from './verify-89-25.mjs';
import {measureRows} from './verify-89-26.mjs';
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url)));
const round=n=>Number(n.toFixed(3));
const show=(key,value)=>console.log(key,JSON.stringify(value));
const uint=v=>Number.isSafeInteger(v)&&v>=0;
const moving=rows=>rows.filter(t=>t.phase==='sustained');
const time=rows=>{
  const m=rows.map(t=>t.ms);
  if(!rows.length)return {n:0,within150:0,within120:0};
  return {n:m.length,within150:m.filter(t=>t<=150).length,within120:m.filter(t=>t<=120).length,
    median:round(median(m)),p95:pct95(m),max:Math.max(...m)};
};
export function recovery(r,rounds){
  const notices=rounds.flatMap(t=>[...(t.reset?.[1]?[t.reset[1]]:[]),...t.requested.map(a=>a[0])]);
  if(r.opening?.[1])notices.unshift(r.opening[1]);
  assert(notices.length<=2&&notices.every((n,i)=>uint(n)&&n>=2&&n>(notices[i-1]??0)));
  assert(Array.isArray(r.renewals)&&r.renewals.length<=notices.length);
  let at=0,prior=0;
  for(const [id,stamp,age] of r.renewals){
    assert([id,stamp,age].every(uint)&&stamp>=1800&&notices.includes(id)&&id>prior&&stamp>at&&stamp>=age&&age>=1000);
    at=stamp;prior=id;
  }
  const last=r.inputs??r.last;
  assert(uint(last)&&last>=prior);
  if(r.refresh!==null){
    assert(r.refresh.length===4&&r.refresh.every(uint));
    const [id,stamp,quiet]=r.refresh;
    const before=r.renewals.find(a=>a[0]===id);
    assert(before&&stamp>=before[1]+1500&&quiet>=2500&&stamp>=quiet);
    assert(before[2]<=quiet&&id<=last);
  }
  return {notices,renewals:r.renewals,refresh:r.refresh,
    inputAfterRefresh:r.refresh===null?null:last-r.refresh[0]};
}
const stat=a=>a.length?{n:a.length,mean:round(sum(a)/a.length),min:Math.min(...a),
  p50:round(median(a)),p95:pct95(a),max:Math.max(...a)}:null;
function pipeline(d,rows){
  const {rounds,result:r,data}=d;
  const resources=data.resources;
  const glyphs=rounds.flatMap(t=>t.restored);
  const max=f=>Math.max(...resources.map(f));
  const parts=rounds.map(t=>t.n);
  const scope=rates(d);
  const earlier=read('live-89-25.json');
  verify(earlier,'live15');
  const describeLoad=(run,active)=>{
    const {traffic,reader,inputs,outputs}=run.result;
    return {activeInputsPerSec:stat(active.map(row=>row.inputs)),inputs,outputs,
      MiB:round(traffic.wire/1048576),pauses:reader.pauses};
  };
  show('load comparison',{previous:describeLoad(earlier,rates(earlier)),retry:describeLoad(d,scope)});
  const latest=rows.filter(t=>t.io);
  assert.equal(r.missingPipe,rounds.length*48-latest.length);
  assert.equal(r.missingSplits,rounds.length*48-rows.length);
  const clock=rounds.flatMap(t=>[t.clock.startRtt,t.clock.endRtt]);
  show('runtime',{inputs:r.inputs,outputs:r.outputs,elapsed:r.durationMs,traffic:r.traffic,reader:r.reader,watch:r.watch,
    retained:r.retained,evicted:r.evicted,checkpoints:r.checkpoints,peakRTT:Math.max(...clock),
    absSkew:Math.max(...rounds.map(t=>Math.abs(t.clock.skew))),
    MiB:round(r.traffic.wire/1048576),Mbps:round(8*r.traffic.wire/r.traffic.ms/1000),
    samples:resources.length,peakMiB:round(max(row=>row[2]+row[4]+row[6])/1024),
    peakHandles:max(row=>sum(row.slice(7))),corePct:r.counts.summary.map(t=>t.corePct)});
  show('glyphs',{n:glyphs.length,differences:glyphs.filter(r=>r[2]||r[3]).length,
    first:stat(glyphs.filter(r=>r[5]===100).map(r=>r[1])),error:stat(glyphs.map(r=>r[4]))});
  for(const start of [0,5,10]){
    const within=t=>t.n>start&&t.n<=start+5;
    const block=resources.filter(r=>r[0]>=start*60000&&r[0]<(start+5)*60000);
    const mean=f=>round(sum(block.map(f))/block.length);
    show('block '+(start+1),{motion:time(moving(rows.filter(within))),
      source:sum(rounds.filter(within).map(t=>t.confirmed)),
      MiB:mean(r=>(r[2]+r[4]+r[6])/1024),handles:mean(r=>sum(r.slice(7)))});
  }
  show('perMinute',parts.map(n=>{
    const g=rows.filter(r=>r.n===n),m=time(moving(g));
    return [n,scope[n-1].inputs,scope[n-1].outputs,m.within150,m.median,m.p95,time(g).max];
  }));
  show('key IDs',[10,11,12,20,26,28,42,43,44,58,59,60].map(id=>[id,time(rows.filter(r=>r.id===id))]));
}

function testRecovery(){
  const rounds=[{requested:[[123,33]]}];
  const r={inputs:127,renewals:[[123,6000,1111]],refresh:[123,7500,2611,1024]};
  assert.equal(recovery(r,rounds).inputAfterRefresh,4);
  assert.equal(recovery({...r,inputs:123},rounds).inputAfterRefresh,0);
  assert.equal(recovery({...r,refresh:null},rounds).inputAfterRefresh,null);
  for(const change of [
    v=>v.renewals=[],v=>v.inputs=122,v=>v.refresh[0]++,
    v=>v.refresh[1]--,v=>v.refresh[2]=2499,v=>v.refresh[3]=-1,
    v=>v.refresh.push(123),v=>v.renewals[0][2]=999
  ]){
    const x=structuredClone(r);change(x);assert.throws(()=>recovery(x,rounds),assert.AssertionError);
  }
  assert.throws(()=>recovery(r,[]),assert.AssertionError);
}

// Match each late observation to all timely ones of the same marker.
// The last three values partition the handoff, already inside stage 2.
function aboveTarget(rows){
  const parts=t=>[t.ms,...t.s.slice(0,8),t.io.start,t.io.write,t.io.tail];
  const late=rows.filter(t=>t.ms>120);
  const delta=late.map(t=>{
    const reference=rows.filter(a=>a.id===t.id&&a.ms<=120).map(parts);
    assert(reference.length);
    return parts(t).map((n,i)=>n-sum(reference.map(r=>r[i]))/reference.length);
  });
  show('above 120',{observations:late.map(t=>[t.n,t.id,t.ms]),
    meanDifference:delta.length?delta[0].map((_,i)=>round(sum(delta.map(r=>r[i]))/delta.length)):[]});
}

function audit(d){
  const {rounds,result:r,monitorExit,code}=d;
  assert.deepEqual([monitorExit,code],[0,0]);
  checkFull(d);
  assert.equal(d.resets.length,rounds.length-1);
  for(const [i,[n,neutral,check]] of d.resets.entries()){
    assert.equal(n,i+1);
    assert.equal(neutral,true);
    assert.deepEqual(check,rounds[n].reset);
  }
  const shown=measureRows(rounds);
  const motion=moving(shown);
  const link=recovery(r,rounds);
  show('recovery',link);
  assert.deepEqual(link,{notices:[],renewals:[],refresh:null,inputAfterRefresh:null});
  const resets=transitions(rounds,r.renewals);
  show('transition results',resets);
  assert.equal(resets.checked,14);
  assert.equal(shown.length,720);
  assert(shown.every(t=>t.vote.both&&t.io));
  assert.deepEqual([r.inputs,r.outputs,r.reader.bytes,r.traffic.wire,r.missingPipe],[35054,8965,2013458438,2013458438,0]);
  pipeline(d,shown);
  const observed=time(motion);
  assert.deepEqual(observed,{n:180,within150:180,within120:171,median:83.45,p95:120,max:145.8});
  assert.deepEqual(time(shown),{n:720,within150:720,within120:698,median:91.2,p95:115.4,max:145.8});
  show('motion goals',{screening:observed.within150>=171,internal:observed.within120>=171,observed});
  aboveTarget(motion);
  aboveTarget(motion.filter(t=>t.id===60));
}
function compareEnds(name,d){
  verify(d,'live15');
  // Match the fourth mark of each moving period within the same minute.
  // Only the two most recent trials recorded the per-mark stages.
  const rounds=d.rounds.filter(t=>t.reason==='complete'&&t.glyphs&&t.finalText&&t.settled);
  assert(rounds.length>0);
  const byId=[12,28,44,60].map((id,i)=>{
    const a=rounds.map(t=>t.ms[i*12+11]);
    return [id,a.length,a.filter(v=>v>120).length,round(median(a)),pct95(a)];
  });
  const rest=rounds.flatMap(t=>t.ms.filter((v,i)=>i%12>=9&&i!==47));
  const diffs=rounds.map(t=>{
    const score=i=>[t.ms[i],...(t.splits?.[i]?.slice(0,8)??[])];
    const prev=[11,23,35].map(score);
    return score(47).map((z,i)=>z-sum(prev.map(v=>v[i]))/3);
  });
  const delta=diffs[0].map((_,i)=>round(sum(diffs.map(v=>v[i]))/diffs.length));
  return {name,byId,rest:[rest.length,rest.filter(v=>v>120).length],delta,slower:diffs.filter(t=>t[0]>0).length};
}
function checkEnds(){
  const summary=['live-89-22','live-89-25','retry-89-26'].map(name=>compareEnds(name,read(name+'.json')));
  assert.deepEqual(summary.map(s=>[...s.byId[3].slice(1,3),...s.rest,s.slower]),
    [[15,5,165,62,2],[14,5,154,21,8],[15,5,165,4,12]]);
  for(const s of summary){
    if(s.delta.length>1)assert(Math.abs(s.delta[0]-sum(s.delta.slice(1)))<.11);
    show('ends of motion',s);
  }
}

if(import.meta.main){
  testRecovery();
  audit(read('retry-89-26.json'));
  checkEnds();
}
