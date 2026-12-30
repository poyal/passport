// Read only anonymized counters. Keep source identity, display and timing
// completeness as separate checks. Missing stages must never count as zero.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {median,pct95,sum,idAt,phase} from '../offline-61/replay.mjs';
import {resourceStats,guardGrowth} from './app/soak-89-22.mjs';
import {TrialHistory} from './app/history.ts';
import {matched} from './verify-89-24.mjs';
import {viewerRows} from './verify-89-25.mjs';

const load=name=>JSON.parse(readFileSync(new URL(name,import.meta.url)));
const show=(name,data)=>console.log(name,JSON.stringify(data));
const round=n=>Number(n.toFixed(3));
const uint=n=>Number.isSafeInteger(n)&&n>=0;
const stat=a=>a.length?{n:a.length,mean:round(sum(a)/a.length),min:Math.min(...a),
  p50:round(median(a)),p95:pct95(a),max:Math.max(...a)}:null;
const time=rows=>({...stat(rows.map(t=>t.ms)),within150:rows.filter(t=>t.ms<=150).length,
  within120:rows.filter(t=>t.ms<=120).length});
const moving=rows=>rows.filter(t=>t.phase==='sustained');
const late=rows=>rows.filter(t=>t.ms>150);

export function sighting(id,v){
  assert(Array.isArray(v)&&v.length===7&&v.every(Number.isSafeInteger));
  const [submit,a,first,d1,b,second,d2]=v;
  assert([a,b].every(n=>n>=-5&&n<=82),'strip result out of range');
  assert([submit,first,d1,second,d2].every(uint));
  assert(first>=160000&&first>=submit&&second>=610000&&second>=first+d1,'probe order');
  return {both:a===id&&b===id,first:a===id,second:b===id};
}

export function handoff(p,recorded){
  if(p===null)return null;
  assert(Array.isArray(p)&&p.length===5&&p.every(Number.isSafeInteger));
  const [queued,bytes,start,write,tail]=p;
  assert(queued>=-1&&uint(bytes)&&bytes<=131072);
  assert(uint(start)&&uint(write)&&start+write+tail>=0);
  const elapsed=(start+write+tail)/1000;
  // Splits use endpoints rounded down to milliseconds. The signed tail
  // may be negative if the child read completes before Flush returns.
  assert(Math.abs(elapsed-recorded)<1.000001,'pipe duration diverged');
  return {queued:queued===-1?null:queued,bytes,start:start/1000,write:write/1000,tail:tail/1000,elapsed};
}

export function detail(rounds){
  const rows=[];
  for(const [index,t] of rounds.entries()){
    const n=index+1;
    assert.equal(t.n,n);
    for(const a of [t.sightings,t.pipe,t.ms,t.splits])assert.equal(a?.length,48);
    assert.equal(t.backwards,0);
    const confirmed=t.sightings.filter((v,i)=>sighting(idAt(i),v).both).length;
    assert.equal(confirmed,t.confirmed,'source count mismatch');
    const {startRtt,endRtt,skew}=t.clock;
    assert(startRtt>0&&endRtt>0&&Math.max(startRtt,endRtt)<25&&Math.abs(skew)<15);
    if(t.reason==='complete')viewerRows([t]);
    for(const [i,ms] of t.ms.entries()){
      const id=idAt(i),source=t.sightings[i],p=t.pipe[i],s=t.splits[i];
      const vote=sighting(id,source);
      if(ms===null){
        assert.equal(s,null);
        assert.equal(p,null);
      }else{
        assert(Number.isFinite(ms)&&ms>=0);
        assert(s.length===10&&s.every(Number.isFinite)&&s.slice(8).every(uint));
        assert(Math.abs(sum(s.slice(0,8))-ms)<.11);
      }
      rows.push({n,id,ms,phase:phase(id),s,source,p,vote,io:ms===null?null:handoff(p,s[2])});
    }
  }
  return rows;
}
function describe(rows){
  const io=rows.flatMap(r=>r.io?[r.io]:[]);
  const metrics=['queued','bytes','start','write','tail','elapsed'];
  return {time:time(rows),
    handoff:Object.fromEntries(metrics.map(k=>[k,stat(io.map(r=>r[k]).filter(v=>v!==null))])),
    unknownAge:io.filter(r=>r.queued===null).length,negativeTail:io.filter(r=>r.tail<0).length,
    header:stat(rows.map(r=>r.s[0])),decode:stat(rows.map(r=>r.s[4])),display:stat(rows.map(r=>r.s[7]))};
}
function misses(rows){
  return rows.filter(t=>!t.vote.both||t.ms>150).map(t=>[t.n,t.id,t.phase,t.ms,t.s,t.source,t.p]);
}
// Use the same marker in the same measured connection as reference for
// each outlier. A signed difference is not an estimate of causality.
function comparePipe(rows){
  const diff=[];
  for(const t of late(rows)){
    if(!t.io)continue;
    const group=rows.filter(v=>v.id===t.id&&v.ms<=150&&v.io);
    if(!group.length)continue;
    diff.push(['start','write','tail','elapsed'].map(k=>t.io[k]-sum(group.map(g=>g.io[k]))/group.length));
  }
  return {n:diff.length,mean:diff.length?diff[0].map((_,i)=>round(sum(diff.map(a=>a[i]))/diff.length)):null};
}
export function measureRows(rounds){
  const rows=detail(rounds).filter(t=>t.ms!==null);
  const m=moving(rows);
  const clean=rows.filter(t=>t.vote.both),incomplete=rows.filter(t=>!t.vote.both);
  const good=rows.filter(r=>rounds.find(t=>t.n===r.n).reason==='complete');
  show('sightings',{markers:rows.length,first:rows.filter(t=>t.vote.first).length,second:rows.filter(t=>t.vote.second).length,
    both:clean.length,unconfirmedAndLate:late(incomplete).length,
    checksMs:[0,2,3,5,6].map(i=>stat(rows.map(t=>t.source[i]/1000)))});
  show('all',time(rows));
  show('source-checked markers',time(clean));
  show('complete rounds only',{all:time(good),motion:time(moving(good))});
  show('motion',describe(m));
  show('all stages',describe(rows));
  show('motion >150',describe(late(m)));
  show('phase',Object.fromEntries(['start','onset','transition','still','sustained'].map(k=>[k,time(rows.filter(t=>t.phase===k))])));
  show('late or unmatched',misses(rows));
  show('matched motion',matched(moving(clean)));
  show('matched handoff',comparePipe(moving(clean)));
  const max=rows.toSorted((a,b)=>b.ms-a.ms)[0];
  show('maximum',[max.n,max.id,max.ms,max.s,max.source,max.p]);
  const maxPipe=rows.filter(t=>t.io).toSorted((a,b)=>b.io.elapsed-a.io.elapsed)[0];
  if(maxPipe)show('slowest handoff',[maxPipe.n,maxPipe.id,maxPipe.ms,maxPipe.s,maxPipe.source,maxPipe.p]);
  return rows;
}

function checkInterrupted(){
  const run=load('live-89-26.json');
  const {rounds,partial:p}=run;
  assert.deepEqual([run.stop,run.code,run.monitorExit],['frozen chart',1,0]);
  assert.deepEqual(rounds.map(t=>t.reason),['complete','complete','complete','complete','incomplete','initial-only']);
  const rows=detail(rounds);
  assert.equal(rows.length,288);
  assert(rows.every(t=>t.vote.both));
  assert(rows.slice(0,217).every(t=>t.ms!==null&&t.io!==null));
  assert(rows.slice(217).every(t=>t.ms===null));
  assert.deepEqual([rows[216].n,rows[216].id,rows[217].id],[5,33,34]);
  assert.deepEqual(run.resets,rounds.slice(1).map((t,i)=>[i+1,true,t.reset]));
  assert(rounds.slice(1,5).every(t=>t.reset[0]===0&&t.reset[1]===0));
  assert.equal(rounds[5].reset,null);
  assert.deepEqual(rounds.flatMap(t=>t.requested),[[20902,33]]);
  assert.deepEqual(p.renewals,[[20902,264727,3008]]);
  assert.deepEqual([p.last,p.outputs],[20902,3416]);
  assert.equal(p.observations.length,30);
  assert.equal(Math.max(...p.observations.map(r=>r[3])),p.last);
  assert(p.observations.slice(-7).every(r=>r[1]===0));
  assert.equal(p.samples.length,66);
  assert(p.samples.every((r,i,a)=>r.length===7&&r.every(uint)&&r[6]<=4096&&(!i||r[0]>a[i-1][0])));
  for(const [i,n] of [[1,p.last],[2,p.last],[3,p.outputs]])assert.equal(sum(p.samples.map(v=>v[i])),n);
  assert.equal(p.samples.at(-1)[0],344713);
  const last=p.samples.findLast(v=>v[1]>0)[0];
  assert.equal(last,261157);
  const stopped=p.samples.at(-1)[0]-last;
  assert.equal(stopped,83556);
  const resources=resourceStats(p.resources,p.elapsed,5000);
  assert.equal(resources.samples,69);
  guardGrowth(p.resources);
  show('stalled',{elapsed:p.elapsed,stopped,renewals:p.renewals,inputs:p.last,outputs:p.outputs,
    prior:rows[216],maxSourceCheckUs:Math.max(...rows.map(r=>r.source[5]+r.source[6]))});
  show('all source checks',{n:rows.length,first:rows.filter(t=>t.vote.first).length,second:rows.filter(t=>t.vote.second).length});
  show('source and display',{expected:rows.length,shown:rows.filter(t=>t.ms!==null).length,
    expectedMotion:moving(rows).length,shownMotion:moving(rows).filter(t=>t.ms!==null).length});
  measureRows(rounds);
  for(const change of [
    t=>t.sightings[2][1]=0,t=>t.sightings[0][2]=5,t=>t.sightings[0][5]=5,
    t=>t.pipe[0][3]+=2000,t=>t.pipe[0][1]=131073,t=>t.splits[0][0]++,
    t=>t.ms[1]=null,t=>t.confirmed--
  ]){
    const bad=structuredClone(rounds);change(bad[0]);assert.throws(()=>detail(bad),assert.AssertionError);
  }
}

function checkFallback(){
  const {tests,boundaries,renewalGuard}=load('refresh-89-26.json');
  assert.deepEqual(boundaries,[21,1]);
  assert.deepEqual(renewalGuard,[39,60001]);
  assert.deepEqual(tests.map(r=>r.mode),['resume','ignore','fragment','quiet','stop','resume','ignore','ignore','resume']);
  assert.deepEqual(tests.map(r=>+r.fallback),[1,1,1,1,1,0,0,1,1]);
  for(const r of tests){
    const response=r.mode==='resume'||r.mode==='fragment';
    const sent=r.mode==='resume'||r.mode==='ignore';
    assert.deepEqual([r.started,r.ended,r.invalid,r.merged,r.delivered],[1,1,0,0,response?4:2]);
    assert.equal(r.paints.at(-1)[0],r.delivered);
    assert.equal(r.requests.length,+(sent||r.mode==='fragment'));
    assert.equal(r.renewals.length,+sent);
    if(r.mode!=='stop')assert.equal(r.watch.enables,1+Number(sent));
    if(sent&&r.fallback){
      const [serial,at,quiet,bytes]=r.refresh;
      assert.equal(serial,2);
      assert(at>=r.renewals[0][1]+1500&&quiet>=2500&&uint(bytes));
      const h=new TrialHistory(true);
      const mark='chartRefresh '+r.refresh.join(' ');
      h.line(mark,'helper');
      assert.equal(h.chartRefresh,null);
      h.line('renewed '+r.renewals[0].join(' '),'helper');
      h.line(mark,'helper');
      assert.deepEqual(h.chartRefresh,r.refresh);
      h.line(mark,'helper');
      assert.equal(h.summary().invalid,2);
    }else assert.equal(r.refresh,null);
    if(!response)assert.equal(r.resumedMs,0);
    else assert(r.resumedMs>1250&&r.resumedMs<5500);
  }
  show('offline refresh',tests.map(t=>[t.mode,t.fallback,t.delivered,t.resumedMs,t.refresh]));
}
if(import.meta.main){
  checkInterrupted();
  checkFallback();
}
