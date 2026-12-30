// Recompute from anonymous counters only. No device connection or raw log access.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {idAt,phase,median,pct95,sum} from '../offline-61/replay.mjs';
import {verify} from './verify-89-22.mjs';

const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url)));
const round=v=>Number(v.toFixed(2));
const avg=xs=>sum(xs)/xs.length;
const vector=(rows,fn,stat=avg)=>rows.length?fn(rows[0]).map((_,i)=>round(stat(rows.map(r=>fn(r)[i])))):null;
const uint=v=>Number.isSafeInteger(v)&&v>=0;
const stats=t=>t.length?{n:t.length,ok:t.filter(n=>n<=150).length,fast:t.filter(n=>n<=120).length,
  median:round(median(t)),p95:pct95(t),max:Math.max(...t)}:null;
const motion=rows=>rows.filter(r=>r.phase==='sustained');
const slow=rows=>rows.filter(r=>r.ms>150);
const brief=rows=>stats(rows.map(r=>r.ms));
const detail=rows=>({stats:brief(rows),means:vector(rows,r=>r.s),p95:vector(rows,r=>r.s,pct95)});
const show=(key,value)=>console.log(key,JSON.stringify(value));

// First eight stages partition the elapsed time. IPC and drawing use a
// different clock and overlap the display path. Never add them to the total.
export function extract(rounds,requireSeries=true){
  return rounds.flatMap(t=>{
    assert(t.reason==='complete'&&t.glyphs&&t.settled&&t.finalText&&t.backwards===0);
    assert.equal(t.ms.length,48);
    if(requireSeries)assert.equal(t.splits?.length,48);
    return t.ms.map((ms,i)=>{
      const id=idAt(i),s=t.splits?.[i];
      assert(Number.isFinite(ms)&&ms>=0);
      if(requireSeries){
        assert(Array.isArray(s)&&s.length===10&&s.every(Number.isFinite),'stage shape');
        assert(s.slice(1,7).every(Number.isSafeInteger)&&s.slice(8).every(uint),'stage units');
        assert(s[1]>=0&&s[4]>=0&&s[5]>=0,'reversed duration on same clock');
        assert(Math.abs(sum(s.slice(0,8))-ms)<.11,'stage sum');
      }
      return {n:t.n,id,phase:phase(id),ms,s};
    });
  });
}

// Compare each slow observation to the average of timely observations of
// the same marker. Reweight the reference to match the observed slow IDs.
export function matched(rows){
  const pairs=[],unmatched=[];
  for(const r of slow(rows)){
    const ref=rows.filter(v=>v.id===r.id&&v.ms<=150);
    if(!ref.length){unmatched.push([r.n,r.id]);continue;}
    const delta=r.s.map((s,i)=>s-avg(ref.map(v=>v.s[i])));
    const extra=r.ms-avg(ref.map(v=>v.ms));
    assert(Math.abs(sum(delta.slice(0,8))-extra)<.21);
    pairs.push({n:r.n,id:r.id,extra,delta});
  }
  return {matched:pairs.length,unmatched,meanExtra:pairs.length?round(avg(pairs.map(p=>p.extra))):null,
    meanDelta:vector(pairs,r=>r.delta),medianDelta:vector(pairs,r=>r.delta,median),
    individual:pairs.map(p=>[p.n,p.id,round(p.extra),p.delta.slice(0,8).map(round)])};
}

export function summarize(rounds){
  const rows=extract(rounds),m=motion(rows);
  const targets=[10,28,44];
  return {all:brief(rows),motion:detail(m),late:detail(slow(m)),matched:matched(m),
    familiar:brief(m.filter(r=>targets.includes(r.id))),other:brief(m.filter(r=>!targets.includes(r.id))),
    misses:slow(rows).map(r=>[r.n,r.id,r.ms,r.s])};
}
function checkStall(){
  const fail=read('stall-89-24.json');
  assert.equal(fail.stop,'frozen chart');
  assert.equal(fail.rounds.length,5);
  assert(fail.rounds.every((t,i)=>t.n===i+1&&t.confirmed===48&&t.ms.length===48&&t.splits.length===48));
  const last=fail.rounds.at(-1);
  assert(last.reason==='incomplete'&&last.ms.every(v=>v===null)&&last.splits.every(v=>v===null));
  const [a,b]=fail.progress.slice(-2);
  assert(a[0]>240000&&b[0]-a[0]>30000&&b[0]<last.offset);
  assert.deepEqual(a.slice(1),b.slice(1));
  const good=fail.rounds.slice(0,4);
  const r=summarize(good);
  assert.deepEqual([r.all.n,r.motion.stats.ok,r.motion.stats.n,r.motion.stats.p95,r.motion.stats.max],[192,47,48,132.6,160.3]);
  assert.deepEqual(r.misses.map(row=>row.slice(0,2)),[[2,42]]);
  show('incomplete trial, first four only',r);
  show('no progress observed',[a,b]);
  for(const edit of [
    d=>d.splits.pop(),d=>d.splits[2]=null,d=>d.splits[1][0]+=1,
    d=>d.splits[2][9]=-1,d=>d.ms[0]=null,d=>d.splits[3][5]=NaN
  ]){
    const trial=structuredClone(good);edit(trial[0]);assert.throws(()=>extract(trial),assert.AssertionError);
  }
  assert.throws(()=>extract(fail.rounds),assert.AssertionError);
}

function checkRecovery(){
  const cases=read('reset-89-24.json');
  assert.deepEqual(cases.map(t=>t.mode),['baseline','resume','quiet','ignore','fragment','stop','neutral']);
  for(const t of cases){
    const renewed=['resume','ignore','neutral'].includes(t.mode);
    const recovered=['resume','neutral','fragment'].includes(t.mode);
    assert.deepEqual([t.started,t.ended,t.invalid,t.merged,t.delivered],[1,1,0,0,recovered?4:2]);
    assert.equal(t.renewals.length,+renewed);
    if(renewed)assert(t.renewals[0][0]===2&&t.renewals[0][1]>=1800&&t.renewals[0][2]>=1000);
    assert.deepEqual(t.requests,renewed||t.mode==='fragment'?[[2,t.mode==='neutral'?60:0]]:[]);
    assert.equal(t.paints.at(-1)[0],t.delivered);
    assert(recovered?t.resumedMs>1250&&t.resumedMs<5500:t.resumedMs===0);
    if(t.mode!=='stop')assert.equal(t.watch.enables,1+Number(renewed));
    show(t.mode,[t.delivered,t.requests.length,t.renewals.length,t.resumedMs]);
  }
}
async function checkBoundary(){
  const {tracker,checkReset}=await import('./app/recovery-88-18.mjs');
  const gate=tracker();
  const ask=ms=>gate.assess(ms,0,22680,true,true);
  assert.equal(ask(10),0);
  assert.equal(ask(5000),0); // no confirmed fresh source marker
  gate.confirm(1);
  assert.equal(ask(5100),0);
  assert.equal(ask(6349),0);
  assert.equal(ask(6350),22680);
  gate.sent(22680);
  assert.equal(ask(30000),0); // never repeat for this serial
  for(const mode of ['silent','hidden','bad','changing','current','late','renew','drop']){
    const requests=[];
    let elapsed=1;
    const read=async()=>({
      id:mode==='hidden'?-1:mode==='bad'?13:mode==='current'||mode==='late'&&elapsed>1000||
         mode==='renew'&&requests.length?0:60,
      serial:mode==='changing'?elapsed+2:mode==='silent'?1:22680
    });
    const app={evaluate:async(fn,n)=>{
      assert.equal(n,22680);
      assert(elapsed>=1251);
      requests.push(n);return true;
    }};
    const [id,sent]=await checkReset(app,read,async ms=>{elapsed+=ms},()=>elapsed);
    assert.equal(requests.length,['renew','drop'].includes(mode)?1:0);
    assert.equal(sent,requests[0]??0);
    if(mode==='renew')assert.equal(id,0);
    if(mode==='drop')assert.equal(id,60);
  }
}

export function checkFull(d){
  const r=verify(d,'live15');
  assert.equal(r.incompleteRounds,0);
  assert.equal(r.missingSplits,0);
  assert.equal(r.rounds,15);
  const summary=summarize(d.rounds);
  const all=extract(d.rounds);
  assert.equal(summary.all.n,720);
  assert.equal(summary.motion.stats.n,180);
  assert.equal(d.rounds[0].reset,null);
  const resets=d.rounds.slice(1).map(t=>t.reset);
  assert(Array.isArray(r.renewals)&&r.renewals.length<=2);
  show('reset observations',resets);
  show('requests',d.rounds.flatMap(t=>t.requested));
  show('actual renewals',r.renewals);
  show('overall',summary);
  for(const start of [0,5,10]){
    const m=motion(all.filter(t=>t.n>start&&t.n<=start+5));
    const rows=d.data.resources.filter(r=>r[0]>=start*60000&&r[0]<(start+5)*60000);
    show('block '+(start+1),{...detail(m),MiB:round(avg(rows.map(r=>(r[2]+r[4]+r[6])/1024))),
      handles:round(avg(rows.map(r=>sum(r.slice(7)))))});
  }
  show('wire',{traffic:r.traffic,watch:r.watch,reader:r.reader});
}
if(import.meta.main){
  checkStall();
  checkRecovery();
  await checkBoundary();
  const prior=read('live-89-22.json');
  verify(prior,'live15');
  const m=motion(extract(prior.rounds,false));
  assert.equal(m.length,180);
  show('previous full trial',brief(m));
  if(process.argv.includes('--full'))checkFull(read('live-89-24.json'));
}
