// Recompute all metrics from offline ledgers. Times are microseconds in
// tab records and nanoseconds in the standalone native comparisons.
import assert from 'node:assert/strict';
import {verifyDecoder,schedule} from './tab-89-13.mjs';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {measure} from './verify-89-16.mjs';
import {readFileSync} from 'node:fs';
const read=name=>JSON.parse(readFileSync(new URL('./'+name+'-89-17.json',import.meta.url)));
const ms=n=>+(n/1000).toFixed(2),q=v=>[median(v),pct95(v),Math.max(...v)].map(ms);
// The source has deliberate pauses. Report raw gaps alongside the gaps
// that exclude time waiting for the next scheduled input.
function intervals(t){
  const {runs,events}=schedule(t.order,!!t.burst);
  const waits=[];
  for(const {begin,end} of runs){
    let prev=-1;
    for(let i=begin;i<end;i++)if(t.rows[i][11]){
      if(prev>=0)waits.push(t.rows[i][11]-Math.max(t.rows[prev][11],events[prev+1][1]));
      prev=i;
    }
  }
  assert(waits.every(x=>x>=0));
  return waits;
}
function stats(data){
  const a=data.flatMap(measure);
  const mean=key=>ms(sum(a.map(g=>g[key]))/a.length);
  const tr=data.flatMap(t=>t.transport);
  const total=i=>sum(tr.map(p=>p[i]));
  const large=tr.filter(r=>r[2]>=1048576);
  return {n:a.length,pass:a.filter(g=>g.lag<=150000).length,lag:q(a.map(g=>g.lag)),gap:q(a.flatMap(g=>g.gaps)),
    adjusted:q(data.flatMap(intervals)),tiny:q(a.map(g=>g.small)),shown:sum(a.map(g=>g.shown)),
    mean:['active','admit','queue','tail','post'].map(mean),large:large.length,post:q(large.map(r=>r[8]-r[7])),
    original:total(2),sent:total(3),compressed:tr.filter(r=>r[2]!==r[3]).length,
    focus:a.filter(g=>g.lag>150000||g.order===4&&g.k===6||g.order===1&&g.k===7)
       .map(g=>[g.order,g.k+1,...[g.lag,g.active,g.admit,g.queue,g.tail].map(ms)])};
}
function compare(name,rows,before,after){
  const total=i=>sum(rows.map(r=>r[i]))/1e6;
  console.log(name,JSON.stringify({n:rows.length,before:total(before),after:total(after),
    gain:+(100-100*total(after)/total(before)).toFixed(2)}));
}
const native=read('native');
assert.equal(native.length,4);
native.forEach((d,i)=>verifyDecoder(i+1,d));
const items=native.flat();
compare('decode',items,3,4);
for(const kind of [0,1,2])compare('kind '+kind,items.filter(r=>r[1]===kind),3,4);
const {edges,rows,sweeps}=read('checks');
assert.deepEqual(edges,['residuals=34132 rgb=65536','snapshots=216 fused=0',
  'planes=65536 valid=35812 rejected=50204','snapshots=198 fused=68']);
assert.deepEqual(sweeps,Array(8).fill('checks=113 states=7 writes=401870'));
assert.equal(rows.length,40);
for(const [i,r] of rows.entries())assert(r.length===3&&r[0]===i%5&&r.slice(1).every(v=>Number.isSafeInteger(v)&&v>0));
compare('sweep',rows,1,2);
const varied=read('varied');
assert.equal(varied.prefix,'prefix hits=8 writes=21');
assert.deepEqual(varied.sweeps,sweeps);
assert.equal(varied.rows.length,rows.length);
for(const [i,r] of varied.rows.entries())assert(r.length===3&&r[0]===i%5&&r.slice(1).every(v=>Number.isSafeInteger(v)&&v>0));
compare('no reuse',varied.rows,1,2);
const arms=['dedicated','rapid','slim','color'];
const screen=read('screen'),back=read('back');
const sequence=d=>d.map(t=>[t.order,t.arm,t.burst??false]);
assert.deepEqual(sequence(screen),arms.map(a=>[4,a,true]));
assert.deepEqual(sequence(back),arms.toReversed().map(a=>[1,a,true]));
const pairs=screen.concat(back);
for(const arm of arms){
  const data=pairs.filter(t=>t.arm===arm);
  const s=stats(data);
  assert.equal(s.n,24);
  assert.equal(s.compressed>0,arm==='color');
  console.log(arm,JSON.stringify(s));
}
const split=(name,data,order,arm,burst=true)=>{
  assert.deepEqual(sequence(data),order.map(i=>[i,arm,burst]));
  const s=stats(data);
  console.log(name,JSON.stringify(s));
  assert.equal(data.length%2,0);
  for(let i=0;i<data.length;i+=2){
    const pair=stats(data.slice(i,i+2));
    assert.equal(pair.n,24);
    console.log('pair',name,order.slice(i,i+2),pair.pass,pair.lag,pair.adjusted);
  }
};
const sweep=read('sweep'),stage=read('stage');
split('rapid repeat',sweep,[4,1,2,3],'rapid');
split('stage repeat',stage,[4,1,2,3],'slim');
const more=read('reuse');
assert.equal(more.length,4);
more.forEach((d,i)=>verifyDecoder(i+1,d));
compare('prefix',more.flat(),3,4);
compare('prefix partial',more.flat().filter(r=>r[1]===2),3,4);
const reverse=read('reverse');
assert.deepEqual(sequence(reverse),[[1,'slim',true],[1,'prefix',true],[4,'prefix',true],[4,'slim',true]]);
for(const arm of ['slim','prefix'])split('reverse '+arm,reverse.filter(t=>t.arm===arm),[1,4],arm);
const badData=[
  x=>x.transport[0][3]++,x=>x.transport[0][2]++,x=>x.transport[0][4]=2,x=>x.arm='slim',
  x=>x.hashes[1]=x.hashes[0],x=>x.relay[10][0]++,x=>x.maps++,x=>x.phases[0][4]=0,
  x=>x.rows[75][11]=0,x=>x.sizes[11]++,x=>x.grants.pop(),x=>x.edits.pop()
];
for(const mutate of badData){
  const t=structuredClone(screen[3]);
  mutate(t);assert.throws(()=>measure(t),assert.AssertionError);
}
const choice=read('choice');
split('prefix repeat',choice,[4,1,2,3],'prefix');
const timed=read('timed');
split('trace',timed,[1,4],'prefix',false);
const all=[...pairs,...sweep,...stage,...reverse,...choice,...timed];
for(const arm of ['slim','prefix']){
  const data=all.filter(x=>x.arm===arm&&x.burst);
  const s=stats(data);
  const groups=data.flatMap(measure);
  const scores=[];
  for(let i=0;i<groups.length;i+=24){
    const part=groups.slice(i,i+24),lags=part.map(g=>g.lag);
    assert.equal(part.length,24);
    const pass=lags.filter(x=>x<=150000).length;
    const ok=pct95(lags)<=150000;
    assert.equal(ok,pass>=23);
    scores.push([pass,ms(pct95(lags)),ok]);
  }
  console.log('all '+arm,JSON.stringify({scores,s}));
}
const tabs=read('tabs');
function checkTabs(t){
  const lifecycle=[[1,0],[2,0],[3,0],[4,0],[4,1],[5,1],[5,2],[5,3],[5,4],[5,5]];
  assert.deepEqual(t.snapshots,lifecycle.map(([opened,closed])=>{
    const active=opened-closed;
    return [opened,closed,active,active,active]; // workers, helpers and mappings
  }));
  assert.deepEqual(t.checks.map(c=>c[0]),[4,1,3,2,5,2,1,4,5]);
  assert.equal(t.rejected,0);assert.equal(t.peak,4);
  const prior=new Map();
  for(const [tab,id,hash] of t.checks){
    assert(Number.isSafeInteger(id)&&id>=76&&id<=913&&id%76<=1&&id>(prior.get(tab)??0));
    prior.set(tab,id);
    assert.equal(hash,back[0].hashes[2*(Math.floor(id/76)-1)+id%76]);
  }
}
checkTabs(tabs);
for(const edit of [x=>x.checks[0][2]='',x=>x.snapshots.at(-1)[3]=1]){
  const bad=structuredClone(tabs);edit(bad);
  assert.throws(()=>checkTabs(bad),assert.AssertionError);
}
console.log('completed',all.length,'inputs',sum(all.map(t=>t.rows.length)),
  'end hashes',sum(all.map(t=>t.hashes.length)),'tab checks',tabs.checks.length,
  'malformed rejected',badData.length+2);
