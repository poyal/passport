// Offline replay. The helper and the observer use different stopwatches.
// Matching their counters does not measure transit time on the network.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sum,median,pct95} from '../offline-61/replay.mjs';
import {verify} from './verify-89-22.mjs';
import {rates,transitions} from './verify-89-25.mjs';
import {detail} from './verify-89-26.mjs';
import {recovery} from './verify-retry-89-26.mjs';
import {summarizeRecovery} from './verify-faults-89-27.mjs';
import {TrialHistory} from './app/history.ts';

const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'));
const uint=n=>Number.isSafeInteger(n)&&n>=0;
const round=n=>Number(n.toFixed(2));
const distribution=v=>v.length?{n:v.length,mean:round(sum(v)/v.length),min:Math.min(...v),
  median:round(median(v)),p95:pct95(v),max:Math.max(...v)}:null;
const motion=a=>a.filter(t=>t.phase==='sustained');
const time=rows=>{
  const v=rows.map(t=>t.ms).filter(Number.isFinite);
  return {expected:rows.length,...distribution(v),
    within150:v.filter(n=>n<=150).length,within120:v.filter(n=>n<=120).length};
};
const maxGap=a=>Math.max(...a.map((t,i)=>t-(a[i-1]??0)));

export function batch(b,p){
  assert(Array.isArray(b)&&b.length===6&&b.every(Number.isSafeInteger));
  const [n,span,us,first,known,max]=b;
  assert(n>0&&n<=4096&&uint(span)&&uint(us)&&Math.abs(us-1000*span)<1000);
  assert(first>=-1&&uint(known)&&known<=n&&max>=first&&max>=p[0]);
  assert(known?max>=0:max===-1);
  if(n===1)assert.deepEqual(b,[1,0,0,p[0],Number(p[0]>=0),p[0]]);
  else{
    const endpoints=Number(first>=0)+Number(p[0]>=0);
    assert(known>=endpoints&&known<=endpoints+n-2);
    if(known===endpoints)assert.equal(max,Math.max(first,p[0]));
  }
}

export function coverage(d){
  const {rounds}=d;
  const rows=detail(rounds);
  for(const t of rounds)assert.equal(t.batchSpans.length,48);
  for(const [i,t] of rows.entries()){
    const b=rounds[t.n-1].batchSpans[i%48];
    if(t.ms===null){assert.equal(b,null);continue;}
    if(b&&t.p){
      batch(b,t.p);
      t.batch=b;
      // The first input may precede the marker. Do not clip negative
      // values or equate this bound with the first marked packet.
      t.first=round(t.s[0]-b[1]);
    }
  }
  return rows;
}

export function trace(d){
  const part=d.data??d.partial;
  const {stages,pulses}=part;
  const duration=d.result?.durationMs??part.elapsed;
  assert(pulses.length&&stages.length);
  if(part.traceSize)assert.deepEqual(part.traceSize,[pulses.length,stages.length]);
  const diag=summarizeRecovery(d);
  assert(pulses.every(p=>p[2]===-1),'real sender is unobserved');
  assert.equal(stages.at(-1)[1],pulses.length);
  const gap=maxGap(pulses.map(p=>p[1]));
  const observerGap=maxGap(stages.map(s=>s[0]));
  assert(gap<6000&&observerGap<6000&&duration-stages.at(-1)[0]<6000);
  if(d.result){
    const r=d.result;
    assert.equal(pulses.at(-1)[7],r.inputs);
    assert.deepEqual(stages.at(-1).slice(2),[r.inputs,r.inputs,r.outputs]);
    assert(pulses.at(-1)[1]>=r.traffic.ms-1500);
  }
  return {helper:pulses.length,observer:stages.length,gap,observerGap,diag};
}

function blocks(d,rows){
  const result=[];
  for(let start=0;start<d.rounds.length;start+=15){
    const a=rows.filter(t=>t.n>start&&t.n<=start+15);
    const r=d.data.resources.filter(t=>t[0]>=start*60000&&t[0]<(start+15)*60000);
    const mean=f=>round(sum(r.map(f))/r.length);
    result.push({from:start+1,confirmed:a.filter(t=>t.vote.both).length,motion:time(motion(a)),
      memory:mean(t=>(t[2]+t[4]+t[6])/1024),handles:mean(t=>sum(t.slice(7)))});
  }
  return result;
}

export function review(d){
  const r=verify(d,'live120');
  assert.equal(d.monitorExit,0);
  const {rounds,data}=d;
  const all=coverage(d),moving=motion(all),m=time(moving);
  assert.equal(all.length,5760);assert.equal(moving.length,1440);
  assert(r.opening);
  const reset=transitions(rounds,r.renewals,r.opening);
  const notices=recovery(r,rounds);
  assert.equal(d.resets.length,119);
  for(const [i,row] of d.resets.entries()){
    assert(typeof row[1]==='boolean'&&(row[1]||row[2]===null));
    assert.deepEqual(row,[i+1,row[1],rounds[i+1].reset]);
  }
  for(const [i,row] of d.progress.entries()){
    const [at,n,count,retained]=row;
    const prev=d.progress[i-1]??[0,0,0];
    assert(row.length===4&&row.every(uint)&&at-prev[0]>=30000&&at-prev[0]<37000);
    assert(n>=prev[1]&&n<=r.inputs&&count>=prev[2]&&count<=r.outputs&&retained<=4096);
  }
  assert(r.durationMs-d.progress.at(-1)[0]<37000);
  const missing=[all.filter(t=>!t.s).length,all.filter(t=>!t.p).length,
    rounds.flatMap(t=>t.batchSpans).filter(b=>!b).length];
  assert.deepEqual(missing,[r.missingSplits,r.missingPipe,r.missingBatches]);
  const active=rates(d),resources=data.resources;
  const glyphs=rounds.flatMap(t=>t.restored);
  const confirmed=all.filter(t=>t.vote.both).length;
  const complete=!r.incompleteRounds&&!sum(missing)&&d.code===0&&confirmed===5760&&
    reset.checked===119&&glyphs.length===1440&&all.every(t=>t.ms!==null);
  const boundary=complete&&m.within150>=1368&&m.p95<=150;
  const lag=moving.filter(t=>t.batch&&t.ms>120);
  const info=trace(d);
  return {complete,boundary,stretch:boundary&&m.p95<=120,
    duration:r.durationMs,inputs:r.inputs,outputs:r.outputs,confirmed,missing,opening:r.opening,reset,notices,info,
    all:time(all),motion:m,byBlock:blocks(d,all),active:distribution(active.map(t=>t.inputs)),
    wireMiB:round(r.traffic.wire/1048576),averageMbps:round(r.traffic.wire*8/r.traffic.ms/1000),
    memory:distribution(resources.map(t=>round((t[2]+t[4]+t[6])/1024))),
    handles:distribution(resources.map(t=>sum(t.slice(7)))),cpu:r.counts.summary.map(t=>t.corePct),
    glyphs:glyphs.length,wrong:glyphs.filter(t=>t[2]||t[3]).length,
    firstCheckMax:Math.max(...glyphs.filter(t=>t[5]===100).map(t=>t[1])),
    clockRTT:Math.max(...rounds.flatMap(t=>[t.clock.startRtt,t.clock.endRtt])),
    skew:Math.max(...rounds.map(t=>Math.abs(t.clock.skew))),
    multi:moving.filter(t=>t.batch?.[0]>1).length,
    end:time(moving.filter(t=>t.id===60)),over120:lag.length,
    slow:firstAndLast(lag),others:firstAndLast(moving.filter(t=>t.batch&&t.ms<=120)),
    slowest:lag.toSorted((a,b)=>b.ms-a.ms).slice(0,6).map(t=>[t.n,t.id,t.ms,t.first,t.s.slice(0,8),t.batch]),
    exceptions:rounds.filter(t=>t.reason!=='complete'||!t.settled||!t.finalText||!t.glyphs).map(t=>[t.n,t.reason])};
}

function firstAndLast(rows){
  return {firstHeader:distribution(rows.map(t=>t.first)),span:distribution(rows.map(t=>t.batch[2]/1000)),
    lastHeader:distribution(rows.map(t=>t.s[0])),rest:distribution(rows.map(t=>round(t.ms-t.s[0])))};
}

export function boundaries(){
  const history=new TrialHistory(true);
  for(let i=1;i<=14500;i++)assert(history.acceptPulse([i,500*i,-1,i,0,i,i,i,1,0]));
  assert.equal(history.chartPulses.length,14500);
  assert(!history.acceptPulse([14501,7250500,-1,14501,0,14501,14501,14501,1,0]));
  const example=[10,39,39148,0,10,17],pipe=[2,0,7,8,2];
  batch(example,pipe);
  for(const [index,value] of [[0,0],[1,38],[2,40000],[3,18],[4,11],[4,1],[5,1]])
    assert.throws(()=>batch(example.with(index,value),pipe),assert.AssertionError);
}

export async function openingTests(){
  const {checkOpening}=await import('./app/recovery-88-18.mjs');
  const test=async(get,accept=true)=>{
    let now=0,asked=[];
    const app={evaluate:async(fn,id)=>{asked.push(id);return accept}};
    const proof=await checkOpening(app,0,async()=>({serial:3,visible:true,id:-1,...get(now)}),async(ms)=>{now+=ms},()=>now);
    return [proof,asked];
  };
  assert.deepEqual(await test(()=>({id:0})),[[0,0,0],[]]);
  assert.deepEqual(await test(()=>({id:0,visible:false})),[[-1,0,6300],[]]);
  assert.deepEqual(await test(t=>t>=1750?{id:0}:{}),[[0,3,1750],[3]]);
  assert.deepEqual(await test(()=>({})),[[-1,3,6300],[3]]);
  assert.deepEqual(await test(t=>({serial:3+t})),[[-1,0,6300],[]]);
  assert.deepEqual(await test(()=>({serial:1})),[[-1,0,6300],[]]);
  assert.deepEqual(await test(t=>t>=1750?{id:0}:{},false),[[0,0,1750],[3]]);
  await assert.rejects(checkOpening(null,null),/unconfirmed/);
}

// Arrival of one more picture cannot establish sustained recovery. Tie the
// receiver tail to the verified synthetic source. In particular silence on
// either side of an idle minute boundary isn't evidence of a fault.
export function continuity(d,rows=coverage(d)){
  const r=d.result??d.partial;
  const {pulses}=d.data??d.partial;
  const h=trace(d),tail=pulses.at(-1);
  const start=pulses.find(p=>p[3]===tail[3]);
  const quiet=tail[1]-start[1];
  const last=rows.findLastIndex(t=>t.ms!==null);
  const missing=rows.slice(last+1).filter(t=>t.vote.both).length;
  const still=quiet>=5000&&tail[4]===0&&tail[5]===tail[6]&&tail[6]===tail[7]&&missing>0;
  const transient=h.diag.result==='paint-resumed'&&still;
  const verdict=transient?'temporary':still?'stopped':
    r.refresh?'inspect-following-markers':'no-full-request';
  return {verdict,quiet,missing,tail:tail.slice(3,8),immediate:h.diag.result};
}
export function subscription(r,pulses){
  const h=new TrialHistory(true);
  assert(Array.isArray(r.screenEvents)&&r.screenEvents.length>0);
  for(const row of r.screenEvents){
    assert(row.length===3&&row.every(Number.isSafeInteger));
    h.line('screenEvent '+row.join(' '),'helper');
  }
  assert(!h.summary().invalid);
  assert.deepEqual(h.screenEvents,r.screenEvents);
  const enabled=r.screenEvents.filter(t=>t[2]!==1);
  assert(enabled.length>0&&enabled[0][0]===1);
  const screen=enabled[0][2],last=pulses.at(-1);
  assert(enabled.every(t=>t[2]===screen&&t[0]<=last[6]&&t[1]<=last[1]));
  assert.equal(enabled.length,last[8]);
  if(r.watch){
    assert.equal(r.watch.enables,last[8]);
    assert.equal(r.watch.tickles,last[9]);
    assert.equal(r.watch.deltas,r.inputs-1);
  }
  return {screen,enables:enabled.length,layouts:r.screenEvents.length-enabled.length};
}
export function failures(){
  const a=read('interruption-89-28.json'),b=read('selector-89-28.json');
  for(const d of [a,b]){
    assert.equal(d.code,1);
    assert.equal(d.monitorExit,0);
    assert(!d.result&&d.partial);
    const rows=coverage(d),confirmed=rows.filter(t=>t.vote.both).length;
    const shown=rows.filter(t=>t.ms!==null).length;
    assert.equal(confirmed,rows.length);
    assert.equal(d.rounds.at(-1).reason,'initial-only');
    const {partial:p}=d;
    const proof=continuity(d,rows),notice=recovery(p,d.rounds);
    if(d===a){
      // Four misses preceded the brief return at marker 17.
      assert.deepEqual([confirmed,shown,confirmed-shown,proof.missing],[1008,921,87,83]);
      assert.equal(proof.verdict,'temporary');
      assert.equal(proof.quiet,94498);
      assert.equal(notice.inputAfterRefresh,28);
      assert.equal(proof.tail[0]-notice.refresh[3],313616);
      assert.deepEqual(notice.notices,[41718,41746]);
      assert.deepEqual(d.rounds[19].requested,[[41718,8],[41746,17]]);
      assert.equal(d.rounds[19].reason,'incomplete');
      assert.equal(d.rounds[19].ms.filter(Number.isFinite).length,9);
      assert.deepEqual(d.rounds.slice(0,19).map(t=>t.reason),Array(19).fill('complete'));
      const first=motion(rows).filter(t=>t.n<=15);
      assert.deepEqual([time(first).within150,time(first).p95,time(first).max],[176,122.5,400.1]);
      console.log('initial block',JSON.stringify({time:time(first),late:first.filter(t=>t.ms>150).map(t=>[t.n,t.id,t.ms,t.first,t.s[0]])}));
    }else{
      assert.deepEqual([confirmed,shown,proof.missing],[48,0,48]);
      assert.equal(proof.verdict,'stopped');
      assert.equal(proof.quiet,46510);
      assert.deepEqual(subscription(p,p.pulses),{screen:-1,enables:1,layouts:0});
      assert.deepEqual(notice.notices,[]);
    }
    console.log('interrupted',JSON.stringify({elapsed:p.elapsed,confirmed,shown,proof,notice}));
  }
}
function checkSubscription(){
  const v={screenEvents:[[1,0,0],[3,30,1],[3,32,0]]};
  const pulses=[[1,40,-1,100,0,3,3,3,2,0]];
  assert.deepEqual(subscription(v,pulses),{screen:0,enables:2,layouts:1});
  for(const events of [[],[[1,0,100]],[[1,0,0]],[[1,0,0],[1,1,-1]],[[1,1,0],[3,0,0]],[[1,0,0],[4,0,0]]])
    assert.throws(()=>subscription({screenEvents:events},pulses),assert.AssertionError);
  const fixture=Array.from({length:120},(_,i)=>({n:i+1,reset:i?[0,0,2]:null,requested:[]}));
  const opening=[0,3,2200],renewals=[[3,1900,1200]];
  assert.equal(transitions(fixture,renewals,opening).requests,1);
  assert.deepEqual(recovery({opening,renewals,inputs:3,refresh:null},fixture).notices,[3]);
  for(const wrong of [[1,3,2200],[0,1,2200],[0,3,800],[0,3,-1],[0,0,2],null])
    assert.throws(()=>transitions(fixture,renewals,wrong),assert.AssertionError);
}
function validateStopped(){
  const earlier=read('stopped-89-28.json');
  assert.equal(earlier.length,2);
  for(const [i,d] of earlier.entries()){
    assert.equal(d.code,1);
    assert(!d.result&&d.partial);
    assert.equal(d.monitorExit,0);
    const observed=coverage(d),count=i?15:1;
    assert.equal(d.rounds.length,count);assert.equal(observed.length,count*48);
    assert(d.rounds.every(t=>t.reason==='complete'&&t.settled&&t.glyphs&&t.finalText));
    assert(observed.every(t=>t.vote.both&&t.batch));
    const pulses=trace(d);
    const outcome=time(motion(observed));
    assert.equal(outcome.n,count*12);
    const checked=d.resets.slice(0,count-1);
    assert.deepEqual(checked,d.rounds.slice(1).map((t,j)=>[j+1,true,t.reset]));
    if(i){
      assert.equal(transitions(d.rounds,[]).checked,14);
      assert.deepEqual([outcome.within150,outcome.within120,outcome.p95,outcome.max],[180,174,111.3,146]);
    }
    console.log('intentional stop',JSON.stringify({elapsed:d.partial.elapsed,all:time(observed),outcome,pulses}));
  }
}


export async function priorChecks(){
  boundaries();
  await openingTests();
  checkSubscription();
  validateStopped();
  failures();
}

if(import.meta.main){
  await priorChecks();
  const d=read('live-89-28.json');
  const summary=review(d);
  console.log('result',JSON.stringify(summary));
  const screen=subscription(d.result,d.data.pulses);
  assert.equal(screen.screen,0);
  console.log('display',JSON.stringify(screen));
  const rows=coverage(d),movement=motion(rows);
  const tails=[10,12,28,44,60].map(id=>[id,time(movement.filter(t=>t.id===id))]);
  console.log('selected moving markers',JSON.stringify(tails));
  const delays=movement.filter(t=>t.ms>150);
  console.log('delay over 150 ms',JSON.stringify({
    n:delays.length,firstOver:delays.filter(t=>t.first>150).length,
    lastOver:delays.filter(t=>t.s[0]>150).length,byMarker:[...new Set(delays.map(t=>t.id))].map(
      id=>[id,delays.filter(t=>t.id===id).length])}));
  console.log('blocks above target',summary.byBlock.filter(t=>t.motion.p95>150).map(t=>t.from));
  console.log('outcome',JSON.stringify(continuity(d,rows)));
  for(const change of [
    x=>x.data.pulses.splice(1900,1),
    x=>x.data.stages.pop(),
    x=>x.data.traceSize[0]++,
    x=>x.data.pulses.at(-1)[7]--,
    x=>x.data.stages.at(-1)[3]--,
    x=>x.data.pulses[2000][2]=0
  ]){
    const edited={...d,data:structuredClone(d.data)};
    change(edited);
    assert.throws(()=>trace(edited),assert.AssertionError);
  }
  assert.equal(summary.complete,true,'not a verified two-hour trial');
  assert.equal(summary.boundary,true,'movement latency goal missed');
}
