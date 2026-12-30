// Replay only measured counters. No device access, frame buffers or credentials.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {phase,sum,median,pct95} from '../offline-61/replay.mjs';
import {verifyDelivery} from './verify-live-89-9.mjs';

const read=file=>JSON.parse(readFileSync(new URL(file,import.meta.url)));
const natural=n=>Number.isSafeInteger(n)&&n>=0;
const round=n=>Number(n.toFixed(3));
const motion=d=>d.rows.filter(r=>phase(r.id)==='sustained');
const stats=rows=>{
  const t=rows.map(r=>r.ms);
  return {n:t.length,within150:t.filter(x=>x<=150).length,
    median:round(median(t)),p95:pct95(t),max:Math.max(...t)};
};
function screen(rows){
  if(rows.length<24)return 'pending';
  assert.equal(rows.length,24);
  const s=stats(rows);
  return s.within150>=23&&s.p95<=150?'pass':'fail';
}

function counters(d){
  const band=d.arm==='band';
  const n=d.history.last;
  assert.equal(d.windowMode,band?3:0);
  assert.equal(d.focusable,1);
  assert.equal(d.tileRows.length,n);
  if(band){
    assert.equal(d.groupRows.length,n);
    assert.equal(d.bandRows.length,n);
    assert.equal(d.receiptCount,0);
  }else{
    for(const k of ['groupRows','bandRows','receiptCount'])assert.equal(d[k],undefined);
  }
  let refined=0,groups=0,attempts=0,hits=0,partialUs=0,fullUs=0;
  for(let i=0;i<n;i++){
    const [full,,partial,,,,us]=d.shapeRows[i];
    const pair=d.tileRows[i];
    assert.equal(pair.length,2);
    const [tiles,reused]=pair;
    assert(natural(tiles)&&tiles<=640*360&&(!tiles||partial===1));
    assert.equal(reused,0);
    refined+=tiles;
    if(partial)partialUs+=us;
    if(full)fullUs+=us;
    if(!band)continue;
    const g=d.groupRows[i],b=d.bandRows[i];
    assert(natural(g)&&g<=tiles);
    assert(b.length===2&&b.every(natural)&&b[1]<=b[0]);
    assert(!b[0]||full===1);
    groups+=g;attempts+=b[0];hits+=b[1];
  }
  assert(refined>0);
  return {refined,groups,attempts,hits,partialUs,fullUs};
}
function verify(d,arm,index){
  assert.equal(d.arm,arm);
  assert.equal(d.round,index);
  const {arm:name,...run}=d;
  const report=verifyDelivery(run,false);
  assert.equal(motion(d).length,12);
  const counts=counters(d);
  return {arm:name,inputs:report.inputs,outputs:report.outputs,...counts};
}

function describe(arm,group){
  if(!group.length)return {arm,screen:'pending'};
  const m=group.flatMap(motion),all=group.flatMap(d=>d.rows);
  const part=group.map(counters),total=k=>sum(part.map(p=>p[k]));
  const ratio=(n,d)=>d?round(n/d):null;
  const late=m.filter(r=>r.ms>150);
  const worst=m.toSorted((a,b)=>b.ms-a.ms)[0];
  const {timing:t,joined:j}=worst;
  return {arm,screen:screen(m),motion:stats(m),all:stats(all),
    still:stats(all.filter(r=>phase(r.id)==='still')),
    lateIds:late.map(r=>r.id),
    lateBeforeCanvas:late.filter(r=>r.ms-r.joined.toCanvas>150).length,
    refined:total('refined'),groups:total('groups'),attempts:total('attempts'),hits:total('hits'),
    groupPct:ratio(total('groups')*100,total('refined')),
    hitPct:ratio(total('hits')*100,total('attempts')),
    partialUsPerTile:ratio(total('partialUs'),total('refined')),
    worst:{id:worst.id,ms:worst.ms,parts:[t.toHeader,t.assembly,j.toDecoder,t.decode,t.ready,j.toCanvas],
      earlier:worst.priorSplit?.shapes}};
}
const fixture=read('window-89-21.json');
assert.equal(fixture.length,3);
const [band,slim,same]=fixture;
const previous=read('window-89-20.json');
assert.deepEqual(band,previous[1]);
assert.deepEqual(slim,read('window-89-18.json')[0]);
assert.deepEqual(same,{...slim,mode:3,groups:Array(72).fill(0),
  bands:Array(72).fill([0,0]),receipts:0});

const previousSlim=read('live-89-18-2.json');
const base=verify(previousSlim,'slim',2);
console.log('prior slim',JSON.stringify(base));
const order=['band','slim','band'];
const count=process.argv[2]??'3';
assert(/^[0-3]$/.test(count)&&process.argv.length<=3);
const current=Array.from({length:Number(count)},(_,i)=>read('live-89-21-'+(i+1)+'.json'));
const runs=[previousSlim,...current];
// Relabeling one capture as another round must not increase the sample count.
function unique(samples){
  const starts=samples.map(d=>d.finalRead[1]);
  assert(starts.every(natural));
  assert.equal(new Set(starts).size,samples.length);
}
unique(runs);
assert.throws(()=>unique([previousSlim,{...previousSlim,round:1}]),assert.AssertionError);
for(const [i,d] of current.entries()){
  const result=verify(d,order[i],i+1);
  console.log('run',i+1,JSON.stringify({...result,motion:stats(motion(d)),all:stats(d.rows),clock:d.clock}));
}
for(const arm of ['slim','band']){
  const group=runs.filter(d=>d.arm===arm);
  console.log('screening',JSON.stringify(describe(arm,group)));
}

// Look at all phase boundaries separately. The historical "timely" field
// means under 850 ms and must never be used for the 150 ms target.
for(const [i,d] of runs.entries()){
  const c=counters(d);
  console.log('observed',i,JSON.stringify({
    arm:d.arm,partialUsPerTile:round(c.partialUs/c.refined),
    groupedPct:round(c.groups*100/c.refined),
    bandPct:c.attempts?round(100*c.hits/c.attempts):null,
    transition:stats(d.rows.filter(r=>phase(r.id)==='transition')),
    motionOver120:motion(d).filter(r=>r.ms>120).map(r=>[r.id,r.ms]),
    transition33:d.rows.filter(r=>r.id===33).map(r=>({
      ms:r.ms,toHeader:r.timing.toHeader,beginSpan:r.batch.beginSpan,
      earlierDecodeMinUs:r.priorSplit?.mvsMinUs,outsideSubmitUs:r.priorSplit?.outsideSubmitUs
    }))[0],
    late:d.rows.filter(r=>r.ms>150).map(r=>({
      id:r.id,ms:r.ms,phase:phase(r.id),
      parts:[r.timing.toHeader,r.timing.assembly,r.joined.toDecoder,r.timing.decode,r.timing.ready,r.joined.toCanvas],
      priorUs:r.priorSplit?.mvsMinUs
    }))
  }));
}
if(current.length===3){
  // Compare within this batch, with the reference between the two candidates.
  const [left,reference,right]=current.map(motion);
  const delta=reference.map((r,i)=>{
    assert.equal(left[i].id,r.id);
    assert.equal(right[i].id,r.id);
    return (left[i].ms+right[i].ms)/2-r.ms;
  });
  const perTile=d=>{
    const c=counters(d);
    return c.partialUs/c.refined;
  };
  const a=counters(current[0]),b=counters(current[2]);
  const perTileBand=(a.partialUs+b.partialUs)/(a.refined+b.refined);
  console.log('same batch',JSON.stringify({
    fasterPairs:delta.filter(t=>t<0).length,medianDifference:round(median(delta)),
    relativePartialReductionPct:round(100*(1-perTileBand/perTile(current[1])))
  }));
}

// The synthetic copy exercises counter checks only. Never include it in screening.
const probe={...previousSlim,arm:'band',windowMode:3,round:1,
  groupRows:previousSlim.tileRows.map(([tiles])=>Number(tiles>0)),
  bandRows:previousSlim.shapeRows.map(([full])=>[full,full]),receiptCount:0};
const partial=probe.groupRows.findIndex(Boolean),full=probe.bandRows.findIndex(([n])=>n>0);
assert(full>=0&&partial>=0);
assert(counters(probe).hits>0);
const edits=[
  d=>d.groupRows.pop(),d=>d.bandRows.pop(),d=>d.bandRows[full]=[1,2],
  d=>d.groupRows[partial]=d.tileRows[partial][0]+1,d=>d.groupRows[full]=1,
  d=>d.bandRows[partial]=[1,1],d=>d.groupRows[partial]=-1,d=>d.bandRows[full]=[0.5,0],
  d=>d.receiptCount=1,d=>d.windowMode=0,d=>d.tileRows[partial][1]++,
  d=>d.focusable=0,d=>d.tileRows.pop()
];
for(const edit of edits){
  const d=structuredClone(probe);edit(d);
  assert.throws(()=>counters(d),assert.AssertionError);
}
assert.throws(()=>verify(previousSlim,'band',2),assert.AssertionError);
assert.throws(()=>counters({...previousSlim,groupRows:[]}),assert.AssertionError);
const sample=Array.from({length:24},(_,i)=>({ms:i===23?200:150}));
assert.equal(screen(sample.slice(0,12)),'pending');
assert.equal(screen(sample),'pass');
sample[22].ms=150.01;
assert.equal(screen(sample),'fail');
console.log('counter and screening tests passed');
