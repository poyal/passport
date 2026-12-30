// Offline only. A server-side byte count exists exclusively on the fake link.
// Never infer a dropped packet or a frozen sender from silence on the Mac.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {TrialHistory} from './app/history.ts';
import {verify} from './verify-89-22.mjs';
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url)));
export function classify(pulses,refresh,lastPainted){
  const h=new TrialHistory(true);
  for(const pulse of pulses)assert(h.acceptPulse(pulse),'invalid receiver sample');
  if(!refresh)return 'no-redraw';
  const [id,at,quiet,received]=refresh;
  assert(id>=2&&at>=quiet&&quiet>=2500&&Number.isSafeInteger(received)&&received>=0);
  const before=pulses.findLast(p=>p[1]<at);
  const end=pulses.at(-1);
  if(!before||end[1]<=at||at-before[1]>1100||before[6]!==id)return 'unknown';
  assert(before[3]<=received&&received<=end[3]);
  if(lastPainted>id&&end[7]>id)return 'paint-resumed';
  // Require sustained evidence rather than a single in-flight sample.
  const tail=pulses.filter(p=>p[1]>=at&&p[1]>=end[1]-1500);
  if(tail.length<3||end[1]-tail[0][1]<900)return 'unknown';
  if(tail.every(p=>p[7]>id))return 'flushed-not-painted';
  if(tail.every(p=>p[6]>id&&p[7]===id))return 'flush-pending';
  if(tail.some(p=>p[6]!==id))return 'unknown';
  if(tail.every(p=>p[4]>0))return 'buffer-pending';
  if(end[3]>received||end[5]>before[5])return 'bytes-without-update';
  if(end[2]===-1)return 'upstream-unknown';
  return end[2]===before[2]?'fixture-silent':'fixture-undelivered';
}
function run(){
  const {checks,tests}=read('faults-89-27.json');
  assert.deepEqual(checks.map(r=>[r[0],r[2]]),[[0,0],[1,1],[2,1]]);
  assert(checks[0][1]>=21938&&checks[2][1]>=21938);
  const expected=['fixture-silent','fixture-undelivered','buffer-pending','paint-resumed','no-redraw','no-redraw','no-redraw'];
  assert.deepEqual(tests.map(t=>t.mode),['ignore','loss','backlog','resume','fragment','quiet','stop']);
  for(const [i,t] of tests.entries()){
    const {pulses:p,refresh:r,delivered:n}=t;
    assert.deepEqual([t.started,t.ended,t.invalid,t.merged,n],[1,1,0,0,[3,4].includes(i)?4:2]);
    assert.equal(t.renewals.length,+(i<4));
    assert.equal(t.requests.length,+(i<5));
    assert.equal(!!r,i<4);
    if(r)assert(r[0]===2&&r[1]-t.renewals[0][1]>=1500);
    const last=t.paints.at(-1)[0];
    assert.equal(last,n);
    const label=classify(p,r,last);
    assert.equal(label,expected[i]);
    const masked=p.map(v=>v.with(2,-1));
    assert.equal(classify(masked,r,last),i<2?'upstream-unknown':expected[i]);
    if(i!==6)assert(p.length>=2&&p.at(-1)[7]===n);
    if(i===4)assert(p.some(row=>row[4]===1));
    console.log(t.mode,label,JSON.stringify(p.at(-1)),t.resumedMs);
  }
  const {pulses,refresh}=tests[0];
  for(const mutation of [
    a=>a.splice(2,1),a=>a.push(a.at(-1)),a=>a[1][3]--,a=>a[0][4]=131073,
    a=>a[1][7]=3,a=>a[1][1]=0,a=>a[1][2]=-1,a=>a[0].push(1),a=>a[2][1]=NaN
  ]){
    const copy=structuredClone(pulses);
    mutation(copy);
    assert.throws(()=>classify(copy,refresh,2),assert.AssertionError);
  }
  const variant=(...indices)=>pulses.map(row=>row.map((v,i)=>row[1]>=refresh[1]&&indices.includes(i)?v+1:v));
  assert.equal(classify(variant(2,3,5),refresh,2),'bytes-without-update');
  assert.equal(classify(variant(2,3,5,6),refresh,2),'flush-pending');
  assert.equal(classify(variant(2,3,5,6,7),refresh,2),'flushed-not-painted');
  assert.equal(classify([],refresh,2),'unknown');
  assert.equal(classify(pulses.slice(0,8),refresh,2),'unknown');
  const h=new TrialHistory(true);
  for(const p of pulses)h.line('chartPulse '+p.join(' '),'helper');
  assert.deepEqual(h.chartPulses,pulses);
  h.line('chartPulse 14 6100 secret','helper');
  assert.equal(h.summary().invalid,1);
  assert.deepEqual(h.chartPulses,pulses);
}
// The helper stopwatch starts before the first app sample. Correlate streams
// by sequence counts only. No subtraction across unrelated clocks.
export function summarizeRecovery(d){
  const {pulses,stages,observations}=d.data??d.partial;
  const {refresh}=d.result??d.partial;
  assert(stages.length>0);
  for(const [i,row] of stages.entries()){
    assert(row.length===5&&row.every((v,k)=>Number.isSafeInteger(v)&&v>=0&&(!i||v>=stages[i-1][k])));
    assert(row[1]<=pulses.length&&row[3]<=row[2]&&row[4]<=row[2]);
  }
  const lastPainted=Math.max(0,...observations.map(v=>v[3]));
  const result=classify(pulses,refresh,lastPainted);
  if(!refresh)return {result};
  const [id,at]=refresh;
  const first=pulses.find(p=>p[1]>=at&&p[7]>id);
  const before=first?pulses.slice(0,first[0]-1):pulses;
  const last=stages.at(-1);
  const waiting=classify(before,refresh,Math.min(id,lastPainted));
  return {result,waiting,
    helperNextMs:first?.[1]??null,received:last[2],submitted:last[3],presented:last[4],lastPainted};
}

function checkPipeline(){
  const trials=read('pulse-89-27.json');
  const modes=['pulse15','pulse15','cancel','drop','fast15'];
  assert.deepEqual(trials.map(t=>t.result.soak),modes);
  for(const [k,d] of trials.entries()){
    const r=verify(d,modes[k]);
    assert.equal(d.code+d.monitorExit,0);
    if(r.soak!=='pulse15')continue;
    assert.equal(r.inputs,4800);
    const p=d.data.pulses;
    assert.equal(r.renewals.length,1);
    assert.equal(r.renewals[0][0],2);
    assert.equal(r.refresh[0],2);
    assert(r.refresh[1]-r.renewals[0][1]>=1500&&r.notice>=1400);
    assert(p.length>=25&&p[0][6]===2&&p.at(-1)[7]===4800);
    const x=summarizeRecovery(d);
    assert.equal(x.waiting,'fixture-undelivered');
    assert.equal(x.result,'paint-resumed');
    assert(x.helperNextMs>=5150&&x.lastPainted===4800);
    assert(x.submitted===4800&&x.received===4800&&x.presented===r.outputs);
    assert.equal(p.at(-1)[2]-p.at(-1)[3],44);
    const unknown=structuredClone(d);
    for(const row of unknown.data.pulses)row[2]=-1;
    assert.equal(summarizeRecovery(unknown).waiting,'upstream-unknown');
    console.log('pipeline',r.notice,r.renewals,r.refresh,x);
  }
}
if(import.meta.main){run();checkPipeline();}
