// Targets reconstructed by verify-88-5.mjs from 88-4 creditRows. No capture.
import assert from 'node:assert/strict';
import {step,creditRow} from './credit-stats.mjs';
export const targets=[
  [388,28,133668,21553],
  [475,25,123448,20571],
  [680,26,164401,20982],
  [1138,23,137697,21601],
  [1449,32,168908,22750],
  [1934,22,171013,20657],
  [2003,39,155403,22391],
  [2111,29,150098,20578]
];
export const total=1+targets.reduce((s,[,n])=>s+n+2,0);
export function shapeSummary(t,group){
  const out={inputs:0,full:0,small:0,partial:0,quant:0,raw:0,eligible:0,used:0,
    mvsUs:0,eligibleUs:0,smallOnly:0,smallOnlyUs:0};
  for(const r of Object.values(t)){
    const {fullRects:a,smallRects:b,partialRects:c,quantRects:d,rawRects:e,groupState:g,mvsUs:us}=r;
    assert([a,b,c,d,e,g,us].every(n=>Number.isSafeInteger(n)&&n>=0));
    assert(b<=a&&a+c+d+e>=1&&a+c+d+e<=512);
    out.inputs++;out.full+=a;out.small+=b;out.partial+=c;out.quant+=d;out.raw+=e;out.mvsUs+=us;
    if(g){
      assert.equal(g,group?2:1);
      assert(a>=2&&a<=64&&!c&&!d&&e<=1);
      out.eligible++;out.eligibleUs+=us;if(g===2)out.used++;
      if(a===b){out.smallOnly++;out.smallOnlyUs+=us;}
    }
  }
  return out;
}
// Aggregate after the receiver has stopped. Worker waits overlap MVS time.
export function pathSummary(t,markers=[]){
  const keys=['fullTiles','parsed','dcReads','unitHits','acBlocks','partialTiles','skipped','refined',
    'narrow','spaceUs','joinUs','mvsUs'];
  const samples=Object.values(t);
  const moving=markers.filter(m=>m.id%16>=10&&m.credit&&m.batch).flatMap(m=>
    Array.from({length:m.batch.count},(_,i)=>t[m.credit[0]-i]));
  function totals(a){
    const sums=Object.fromEntries(keys.map(k=>[k,0]));
    for(const r of a){
      assert(r&&r.spaceUs+r.joinUs<=r.mvsUs);
      for(const key of keys){
        assert(Number.isSafeInteger(r[key])&&r[key]>=0);
        sums[key]+=r[key];assert(Number.isSafeInteger(sums[key]));
      }
    }
    return {inputs:a.length,...sums};
  }
  return {all:totals(samples),moving:totals(moving),
    large:totals(samples.filter(r=>r.fullRects===1&&!r.smallRects&&!r.partialRects)),
    partial:totals(samples.filter(r=>r.partialRects===1&&!r.fullRects))};
}
export function pathRows(t,n){
  const fields=['fullTiles','parsed','dcReads','unitHits','acBlocks','partialTiles',
    'skipped','refined','narrow','spaceUs','joinUs'];
  return Array.from({length:n},(_,i)=>{
    const r=t[i+1],bytes=r.mvsBytes-(i?t[i].mvsBytes:0);
    assert(Number.isSafeInteger(bytes)&&bytes>=0);
    return [...fields.map(k=>r[k]),bytes];
  });
}
export function shapeRows(t,n){
  return Array.from({length:n},(_,i)=>{
    const r=t[i+1];
    return [r.fullRects,r.smallRects,r.partialRects,r.quantRects,r.rawRects,r.groupState,r.mvsUs];
  });
}
// A failed close may follow a complete marker series. Keep only the complete
// prefix through the last marker. Do not pass this to the full-run validator.
export function markerCheckpoint(timeline,markers,detail=false){
  const n=markers.at(-1)?.credit?.[0];
  assert(Number.isSafeInteger(n)&&n>0&&n<=Object.keys(timeline).length);
  const t=Object.fromEntries(Array.from({length:n},(_,i)=>[i+1,timeline[i+1]]));
  return {shapeSummary:shapeSummary(t,false),pathSummary:pathSummary(t,markers),
    shapeRows:shapeRows(t,n),pathRows:pathRows(t,n),...(detail?detailReport(t,markers):{})};
}
export function detailReport(t,markers=[]){
  const fields=['tileCopies','drains','finishNs','directCount','directNs','waitNs',
    'symbols','hits','endings','shortBits','longBits'];
  const samples=Array.from({length:Object.keys(t).length},(_,i)=>t[i+1]);
  const moving=markers.filter(m=>m.id%16>=10&&m.credit&&m.batch).flatMap(m=>
    Array.from({length:m.batch.count},(_,i)=>t[m.credit[0]-i]));
  function totals(a){
    const sums=Object.fromEntries(fields.map(k=>[k,0]));
    for(const r of a){
      assert(r&&r.tileCopies<=r.fullTiles+r.partialTiles&&r.endings<=2*r.refined&&r.symbols<=128*r.refined);
      assert(r.directNs+r.waitNs<=r.finishNs&&Math.floor(r.waitNs/1000)<=r.joinUs&&
        Math.floor(r.finishNs/1000)<=r.mvsUs);
      for(const key of fields){
        assert(Number.isSafeInteger(r[key])&&r[key]>=0);
        sums[key]+=r[key];assert(Number.isSafeInteger(sums[key]));
      }
    }
    return {inputs:a.length,...sums};
  }
  const detailSummary={all:totals(samples),moving:totals(moving),
    large:totals(samples.filter(r=>r.fullRects===1&&!r.smallRects&&!r.partialRects)),
    partial:totals(samples.filter(r=>r.partialRects===1&&!r.fullRects))};
  return {detailSummary,detailRows:samples.map(r=>fields.map(k=>r[k]))};
}
export function plan(small){
  // Mixed 3456x2560 sweep, per-rectangle baseline estimate in microseconds.
  const cost=small?451:604,limit=small?64:20;
  return targets.map(([,n,sum,peak])=>{
    const largest=Math.min(limit,Math.round(peak/cost));
    const rest=Math.round(sum/cost)-largest;
    const tiles=Array.from({length:n-1},(_,j)=>Math.round((j+1)*rest/(n-1))-Math.round(j*rest/(n-1)));
    tiles.splice(Math.floor(n/3),0,largest);
    assert(tiles.every(x=>x>=2&&x<=limit));
    return tiles;
  });
}
export function settings(arm){
  const [shape,mode]=arm.split('-'),small=shape==='small';
  return {PASSPORT_LAB_LOAD:plan(small).map(v=>v.join(',')).join('/'),PASSPORT_LAB_SMALL:small?'1':'0',
    PASSPORT_LAB_GROUP:['group','both'].includes(mode)?'1':'0',
    PASSPORT_LAB_PRIORITY:['priority','both'].includes(mode)?'1':'0'};
}
export function measure(t,samples,status,clock,arm){
  const {all}=status;
  assert.equal(clock.inputs,total);assert.equal(clock.outputs,samples.length);
  assert.equal(clock.missing+clock.alignedBack,0);assert(clock.skewMs<50);
  assert.equal(all.submitted,total);assert.equal(all.presented,samples.length);
  assert.equal(status.invalid+status.late+status.evicted+all.missing+all.incomplete+all.incompletePresent,0);
  const draws=new Map();
  let prev=0;
  for(const [id,at,ok] of samples){
    assert(ok&&id>prev&&t[id].prior===prev);
    const elapsed=at-t[id].due;
    assert(Number.isSafeInteger(elapsed)&&elapsed>=0);
    draws.set(id,[elapsed,creditRow(t,id)[6]]);
    prev=id;
  }
  assert.equal(samples[0][0],1);assert.equal(prev,total);
  let next=2;
  const windows=targets.map(([,n],i)=>{
    const quiet=next++,first=next,last=first+n-1,start=t[quiet].due;
    assert.equal(start-t[2].due,i*1000);
    assert.equal(t[last+1].due,start+800);
    assert(draws.has(quiet)&&draws.has(last)&&draws.has(last+1),'missing final or isolated edit '+i);
    const inputs=[];
    for(let j=0;j<n;j++){
      const id=next++,r=t[id];
      assert.equal(r.due,start+180+step(i)*j);
      inputs.push([r.mvsUs,r.begin-r.due,r.done-r.due,...(draws.get(id)??[])]);
    }
    next++;
    return {rest:draws.get(quiet)[0],stop:draws.get(last+1)[0],inputs};
  });
  assert.equal(next,total+1);
  // No single region body exceeds the 256 KiB direct-read threshold.
  assert(t[total].mvsBytes>0);assert.equal(t[total].savedBytes,0);
  return {arm,bytes:t[total].mvsBytes,clock,mvs:all.mvsUs,windows};
}
