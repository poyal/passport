// Offline audit. Check the real transition signals independently of the timing goal.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {idAt,phase,median,pct95,sum} from '../offline-61/replay.mjs';
import {checkFull,extract,matched} from './verify-89-24.mjs';
import {verify} from './verify-89-22.mjs';
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url)));
const uint=v=>Number.isSafeInteger(v)&&v>=0;
const round=x=>Number(x.toFixed(2));
const show=(key,values)=>console.log(key,JSON.stringify(values));
function stats(rows){
  const m=rows.map(r=>r.ms);
  return {total:m.length,within150:m.filter(v=>v<=150).length,within120:m.filter(v=>v<=120).length,
    median:round(median(m)),p95:pct95(m),max:Math.max(...m)};
}
const sustained=rows=>rows.filter(r=>r.phase==='sustained');

export function transitions(rounds,renewals,opening){
  assert([15,120].includes(rounds.length));
  assert.equal(rounds[0].reset,null);
  const ids=[],checked=[],missing=[],unresolved=[];
  const request=n=>{
    assert(uint(n)&&n>=2&&n>(ids.at(-1)??0),'duplicate or stale serial');
    ids.push(n);
  };
  if(opening!==undefined){
    assert(Array.isArray(opening)&&opening.length===3&&opening.every(uint)&&opening[0]===0);
    if(opening[1]){assert(opening[2]>=1250);request(opening[1]);}
  }
  for(const [i,t] of rounds.entries()){
    assert.equal(t.n,i+1);
    if(i){
      if(t.reset===null)missing.push(t.n);
      else{
        assert(Array.isArray(t.reset)&&t.reset.length===3);
        const [id,sent,ms]=t.reset;
        assert(Number.isInteger(id)&&id>=-1&&id<=60&&uint(sent)&&uint(ms));
        if(sent){
          assert(ms>=1250);
          request(sent);
        }
        if(id===0)checked.push(ms);
        else unresolved.push([t.n,id]);
      }
    }
    assert(Array.isArray(t.requested));
    for(const pair of t.requested){
      assert(pair.length===2&&pair.every(uint));
      const [serial,last]=pair;
      assert(last===0?t.reset!==null:last<=60&&last%16>=1&&last%16<=12);
      request(serial);
    }
  }
  assert(ids.length<=2);
  assert(Array.isArray(renewals)&&renewals.length<=ids.length);
  let prior=0;
  for(const entry of renewals){
    assert(entry.length===3&&entry.every(uint));
    const [serial,at,quiet]=entry;
    assert(ids.includes(serial)&&serial>prior&&at>=1800&&at>=quiet&&quiet>=1000);
    prior=serial;
  }
  return {checked:checked.length,missing,unresolved,requests:ids.length,renewals:renewals.length};
}

function selfTest(){
  const base=Array.from({length:15},(_,i)=>({n:i+1,reset:i?[0,0,1]:null,requested:[]}));
  assert.deepEqual(transitions(base,[]),{checked:14,missing:[],unresolved:[],requests:0,renewals:0});
  const fixture=structuredClone(base);
  fixture[1].reset=[0,23,1800];
  fixture[2].requested.push([45,0]);
  const a=transitions(fixture,[[23,45000,1600]]);
  assert.deepEqual([a.checked,a.requests,a.renewals],[14,2,1]);
  fixture[3].reset=null;
  fixture[4].reset=[60,0,3610];
  assert.deepEqual(transitions(fixture,[]),{checked:12,missing:[4],unresolved:[[5,60]],requests:2,renewals:0});
  for(const edit of [
    x=>x.pop(),x=>x[1].n++,x=>x[1].reset[2]=200,x=>x[3].requested.push([80,0]),
    x=>x[2].requested[0][0]=23,x=>x[5].requested.push([92,1])
  ]){
    const bad=structuredClone(fixture);edit(bad);
    assert.throws(()=>transitions(bad,[]),assert.AssertionError);
  }
  for(const bad of [[[24,45000,1600]],[[23,900,1600]],[[23,45000,999]],[[45,45000,1600],[23,46000,1600]]])
    assert.throws(()=>transitions(fixture,bad),assert.AssertionError);
}

function overview(d){
  const {result:r,rounds,data}=d;
  const rows=viewerRows(rounds),moving=sustained(rows);
  const memory=data.resources.map(a=>a[2]+a[4]+a[6]);
  const handles=data.resources.map(a=>a[7]+a[8]+a[9]);
  const glyphs=rounds.flatMap(t=>t.restored);
  assert.equal(glyphs.length,180);
  return {
    ms:r.durationMs,inputs:r.inputs,outputs:r.outputs,checkpoints:r.checkpoints,
    inputsPerMin:round(r.inputs*60000/r.durationMs),retained:r.retained,evicted:r.evicted,
    overall:stats(rows),moving:stats(moving),
    groups:Object.fromEntries(['still','transition','start','onset'].map(k=>[k,stats(rows.filter(r=>r.phase===k))])),
    firstProbeMax:Math.max(...glyphs.filter(t=>t[5]===100).map(t=>t[1])),
    glyphCount:glyphs.length,maxLumaError:Math.max(...glyphs.map(t=>t[4])),
    resourceSamples:memory.length,peakMiB:round(Math.max(...memory)/1024),peakHandles:Math.max(...handles),
    corePct:r.counts.summary.map(x=>x.corePct),
    peakRtt:Math.max(...rounds.flatMap(t=>[t.clock.startRtt,t.clock.endRtt])),
    peakAbsSkew:Math.max(...rounds.map(t=>Math.abs(t.clock.skew)))};
}

// Count input serials only for checkpoints wholly within the active
// chart. Do not split an interval proportionally at the minute boundary.
export function rates(d){
  const intervals=d.data.samples.map((s,i,a)=>({begin:i?a[i-1][0]:0,end:s[0],count:s[1],outputs:s[3]}));
  return d.rounds.map(t=>{
    const active=intervals.filter(s=>s.begin>=(t.n-1)*60000+2000&&s.end<=(t.n-1)*60000+40000);
    const seconds=sum(active.map(s=>s.end-s.begin))/1000;
    assert(seconds>=20&&seconds<=38);
    return {n:t.n,seconds:round(seconds),inputs:round(sum(active.map(s=>s.count))/seconds),
      outputs:round(sum(active.map(s=>s.outputs))/seconds)};
  });
}
function distribution(d){
  const rows=sustained(viewerRows(d.rounds));
  const perMinute=rates(d);
  const threshold=median(perMinute.map(r=>r.inputs));
  for(const t of perMinute)show('minute',[t.n,t.inputs,t.outputs,stats(rows.filter(r=>r.n===t.n))]);
  show('median active inputs per second',threshold);
  for(const high of [false,true]){
    const g=rows.filter(r=>(perMinute[r.n-1].inputs>threshold)===high);
    if(!g.length)continue;
    show(high?'above median':'at or below median',{...stats(g),
      meanStages:Array.from({length:8},(_,i)=>round(sum(g.map(r=>r.s[i]))/g.length))});
  }
  for(const id of [10,28,44,42])show('target '+id,stats(rows.filter(r=>r.id===id)));
  const max=rows.toSorted((a,b)=>b.ms-a.ms)[0];
  show('slowest sustained',max);
}


// Validate all viewer samples, including the diagnostically useful rows
// that lack confirmation of one or both source-side observations. Never
// reclassify these rounds as complete or count them as a passing trial.
export function viewerRows(rounds){
  return rounds.flatMap(t=>{
    if(t.reason==='complete')return extract([t],!!t.splits);
    assert.equal(t.reason,'source');
    assert(uint(t.confirmed)&&t.confirmed<48);
    assert.equal(t.ms.length,48);
    assert.equal(t.splits.length,48);
    assert(t.glyphs&&t.settled&&t.finalText&&!t.backwards);
    const {startRtt,endRtt,skew}=t.clock;
    assert(startRtt>0&&endRtt>0&&Math.max(startRtt,endRtt)<25&&Math.abs(skew)<15);
    return t.ms.map((ms,i)=>{
      const s=t.splits[i],id=idAt(i);
      assert(Number.isFinite(ms)&&ms>=0);
      assert(Array.isArray(s)&&s.length===10&&s.every(Number.isFinite));
      assert(s.slice(1,7).every(Number.isSafeInteger)&&s.slice(8).every(uint));
      assert(s[1]>=0&&s[4]>=0&&s[5]>=0);
      assert(Math.abs(sum(s.slice(0,8))-ms)<.11);
      return {n:t.n,id,ms,phase:phase(id),s};
    });
  });
}
export function audit(d){
  const {rounds,result:r}=d;
  verify(d,'live15');
  // Pin this failed observation. A clean run goes into a new record.
  assert.deepEqual(d.exit,{code:1,reason:'incomplete observation',monitorExit:0});
  assert.equal(r.incompleteRounds,1);
  assert.deepEqual(d.resets,rounds.slice(1).map((t,i)=>[i+1,true,t.reset]));
  assert(d.progress.length>=28);
  for(const [i,row] of d.progress.entries()){
    const [at,input,presented,retained]=row;
    assert(row.length===4&&row.every(uint)&&retained<=4096&&input<=r.inputs&&presented<=r.outputs);
    if(i){
      const prev=d.progress[i-1];
      assert(at>prev[0]&&input>=prev[1]&&presented>=prev[2]);
    }
  }
  assert.equal(r.reader.bytes,r.traffic.wire);
  assert.equal(r.reader.buffered,0);
  assert.equal(r.watch.enables,1);
  assert.equal(r.watch.deltas+1,r.inputs);
  assert.equal(r.traffic.mvs,r.watch.deltas);
  const reset=transitions(rounds,r.renewals);
  assert.deepEqual(reset,{checked:14,missing:[],unresolved:[],requests:0,renewals:0});
  show('confirmed transitions',reset);
  const current=overview(d);
  show('viewer including diagnostic samples',current);
  const rows=viewerRows(rounds);
  assert.equal(r.missingSplits,0);
  assert.equal(rows.length,720);
  const good=rounds.filter(t=>t.reason==='complete');
  const missing=rounds.filter(t=>t.reason!=='complete').map(t=>[t.n,t.reason,t.confirmed]);
  assert.equal(missing.length,r.incompleteRounds);
  assert.deepEqual(missing,[[4,'source',47]]);
  assert.throws(()=>checkFull(d),assert.AssertionError);
  assert.throws(()=>extract(rounds),assert.AssertionError);
  show('incomplete rounds',missing);
  const only=extract(good);
  assert.deepEqual([rows.length,only.length,sustained(rows).length,sustained(only).length],[720,672,180,168]);
  assert.equal(sum(rounds.map(t=>t.confirmed)),719);
  assert.equal(current.moving.p95,144.5);
  assert.equal(stats(sustained(only)).p95,144.7);
  assert.equal(current.overall.max,540.5);
  show('confirmed rounds only',{n:good.length,overall:stats(only),motion:stats(sustained(only))});
  show('source matches',sum(rounds.map(t=>t.confirmed)));
  show('late viewer markers',rows.filter(r=>r.ms>150));
  show('motion differences',matched(sustained(only)));
  if(r.traffic){
    assert(uint(r.traffic.ms)&&r.traffic.ms>0&&uint(r.traffic.wire)&&r.traffic.wire>=r.traffic.body);
    show('receiver totals',{MiB:round(r.traffic.wire/1048576),meanMbps:round(8*r.traffic.wire/r.traffic.ms/1000)});
  }
  distribution(d);
  for(const start of [0,5,10]){
    const block=d.data.resources.filter(a=>a[0]>=start*60000&&a[0]<(start+5)*60000);
    const member=t=>t.n>start&&t.n<=start+5;
    const mean=f=>round(sum(block.map(f))/block.length);
    show('five minutes '+(start+1),{motion:stats(sustained(rows.filter(member))),
      source:sum(rounds.filter(member).map(t=>t.confirmed)),MiB:mean(a=>(a[2]+a[4]+a[6])/1024),
      handles:mean(a=>sum(a.slice(7)))});
  }
  const goal=Math.ceil(current.moving.total*.95);
  const complete=!missing.length&&reset.checked===14;
  show('screen',{complete,required:goal,within150:current.moving.within150,
    movement:complete&&current.moving.p95<=150&&current.moving.within150>=goal,internal120:complete&&current.moving.p95<=120});
}


if(import.meta.main){
  selfTest();
  const baseline=read('live-89-22.json');
  verify(baseline,'live15');
  show('previous full run',overview(baseline));
  show('previous inputs/second',rates(baseline).map(t=>t.inputs));
  const d=read('live-89-25.json');
  audit(d);
}
