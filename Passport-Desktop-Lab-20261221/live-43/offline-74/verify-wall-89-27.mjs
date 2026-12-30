// Full wall time, not the earlier two-minute accelerated run.
// Probe samples count partial updates. A presented frame can merge many.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sum,median,pct95} from '../offline-61/replay.mjs';
import {verify} from './verify-89-22.mjs';
const load=name=>JSON.parse(readFileSync(new URL(name,import.meta.url)));
const show=(k,v)=>console.log(k,JSON.stringify(v));
const round=x=>Number(x.toFixed(3));
const average=a=>round(sum(a)/a.length);
const memory=r=>(r[2]+r[4]+r[6])/1024;
const handles=r=>sum(r.slice(7));
const peak=(s,f)=>round(Math.max(...s.map(f)));
function trend(rows,f){
  const t=rows.map(r=>r[0]/3600000),y=rows.map(f);
  const a=sum(t)/rows.length,b=sum(y)/rows.length;
  return round(sum(t.map((v,i)=>(v-a)*(y[i]-b)))/sum(t.map(v=>(v-a)**2)));
}
export function wall(d){
  const r=verify(d,'wall120');
  const {observations,samples,resources}=d.data;
  assert.equal(r.inputs,1036800);
  assert.equal(r.retained,4096);
  assert.equal(r.evicted,r.inputs-r.retained);
  assert(Math.abs(r.durationMs-7200000)<30000);
  assert.equal(r.missingSplits+r.missingPipe+r.incompleteRounds,0);
  assert.deepEqual([d.code,d.monitorExit,r.helpers,r.slots,r.alive,r.ended],[0,0,0,0,0,1]);
  assert.equal(samples.length,observations.length);
  assert(samples.every(v=>v[1]>0));
  assert(observations.every(v=>v[1]>0));
  assert.deepEqual([observations[0][2],observations.at(-1)[3]],[49,1036800]);
  assert.deepEqual([r.outputs,r.paintCount,r.checkpoints],[922195,922154,1386]);
  assert(resources.length>=1438&&resources.length<=1446);
  const delays=samples.map((v,i)=>v[0]-(samples[i-1]?.[0]??0));
  const rates=samples.flatMap((v,i)=>i>0&&i<samples.length-1?[1000*v[1]/delays[i]]:[]);
  assert(rates.every(v=>Number.isFinite(v)&&v>0));
  const totalSeconds=r.durationMs/1000;
  const observedRate=round(r.inputs/totalSeconds);
  assert(observedRate>=140);
  show('wall',{seconds:totalSeconds,inputs:r.inputs,presented:r.outputs,paints:r.paintCount,
    retained:r.retained,evicted:r.evicted,samples:resources.length,checkpoints:samples.length,
    maxCheckMs:Math.max(...delays),observedRate,interiorRates:[Math.min(...rates),median(rates),pct95(rates),Math.max(...rates)].map(round)});
  const windows=[];
  for(let k=0;k<12;k++){
    const inWindow=r=>r[0]>=k*600000&&r[0]<(k+1)*600000;
    const rr=resources.filter(inWindow);
    assert(rr.length>=118&&rr.length<=122);
    windows.push([k*10,rr.length,average(rr.map(memory)),peak(rr,memory),average(rr.map(handles)),peak(rr,handles)]);
  }
  const steady=resources.filter(r=>r[0]>=600000);
  const byProcess=[1,3,5].map((i,k)=>({
    corePct:r.counts.summary[k].corePct,
    MiBPerHour:trend(steady,r=>r[i+1]/1024),
    handlesPerHour:trend(steady,r=>r[7+k])}));
  show('windows',windows);
  show('resources',{peakMiB:peak(resources,memory),peakHandles:peak(resources,handles),
    maxSampleGapMs:Math.max(...resources.slice(1).map((row,i)=>row[0]-resources[i][0])),
    MiBPerHour:trend(steady,memory),handlesPerHour:trend(steady,handles),byProcess});
  return windows;
}
if(import.meta.main){
  const {smoke,trial}=load('wall-89-27.json');
  verify(smoke,'fast15');
  assert.equal(smoke.code+smoke.monitorExit,0);
  wall(trial);
  for(const change of [
    d=>d.result.inputs--,d=>d.data.resources.splice(90,6),d=>d.result.durationMs=120000,
    d=>d.result.alive++,d=>d.result.slots++,d=>d.data.samples[6][1]++,d=>d.data.observations.at(-1)[3]--
  ]){
    const x=structuredClone(trial);change(x);assert.throws(()=>wall(x),assert.AssertionError);
  }
}
