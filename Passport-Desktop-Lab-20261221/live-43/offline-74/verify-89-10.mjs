// Requires numeric records only. No screen access or process launch.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {verify as checkLive} from './verify-live-89-9.mjs';
import {verify} from './verify-89-7.mjs';
import {pressure,groupMarkers,groupGrants} from './pressure-89-10.mjs';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {traces} from './app/trace-89-10.mjs';
const read=async f=>JSON.parse(await readFile(new URL('./'+f+'.json',import.meta.url)));
const live=await Promise.all([1,2,3,4].map(i=>read('live-89-9-'+i)));
const ledgers=live.map((d,i)=>{checkLive(d,i+1);return pressure(d);});
const markers=ledgers.flatMap(r=>r.markers);
// Size the next uninterrupted replay from the observed overlap bounds.
// This census does not send inputs to a decoder.
const depth=Math.max(...markers.map(r=>r.depth));
const continuous=live.map(d=>{
  const ids=d.rows.filter(r=>r.id%16>=10).map(r=>r.credit[0]);
  const start=ids[0]-depth,stop=ids.at(-1);
  assert(start>=0&&stop<=d.history.last);
  const sizes=d.inputSizes.slice(start,stop).map(n=>n-28);
  let small=0,partial=0;
  for(const [j,n] of sizes.entries()){
    const [full,tiny,part,quant,raw]=d.shapeRows[start+j];
    assert(full+part===1&&!quant&&!raw&&tiny<=full&&n>0);
    if(n<80){small+=tiny;partial+=part;}
  }
  return {inputs:sizes.length,bytes:sum(sizes),min:Math.min(...sizes),max:Math.max(...sizes),
    shortSmall:small,shortPartial:partial};
});
console.log('continuous preflight',depth,JSON.stringify(continuous));
console.log('requests',JSON.stringify(groupGrants(ledgers.flatMap(r=>r.list))));
for(const flag of [true,false])console.log(flag?'late':'on time',JSON.stringify(groupMarkers(markers.filter(r=>r.late===flag))));
for(const change of [d=>d.readyObserved++,d=>d.creditRows[10][11]++,d=>d.progressRows[1][2]++,
  d=>d.handoffRows[4][3]++,d=>d.shapeRows[4][6]=1e12,d=>d.creditRows.pop()]){
  const bad=structuredClone(live[0]);change(bad);
  assert.throws(()=>pressure(bad),assert.AssertionError);
}

const raw=await read('trace-89-10');
const recordedOnly=process.argv[2]==='--recorded';
assert.deepEqual(process.argv.slice(2),recordedOnly?['--recorded']:[]);
const bursts=recordedOnly?[]:await read('burst-89-10');
const schedule=['observe','latest','latest','observe','latest','observe','observe','latest'];
const round=n=>Number(n.toFixed(2));
const ms=n=>round(n/1000);
const quant=a=>[median(a),pct95(a),Math.max(...a)].map(ms);
function replay(batch,burst){
  assert.equal(batch.length,8);
  const pairs=[];
  for(const [i,t] of batch.entries()){
    assert.equal(t.mode,schedule[i]);
    assert.equal(t.order,1+Math.floor(i/2));
    assert.equal(t.burst??false,burst);
    const d=live[t.order-1],plan=traces(d,burst);
    const segments=verify(t,raw[i-i%2],plan);
    const move=d.rows.filter(r=>r.id%16>=10);
    for(const [k,g] of segments.entries()){
      const {begin,end}=plan.runs[k],stop=move[k].credit[0];
      const first=stop-40;
      assert.equal(end-begin,40);
      assert.deepEqual(t.sizes.slice(begin,end),d.inputSizes.slice(first,stop).map(n=>n-28));
      const spent=sum(d.handoffRows.slice(first,stop-1).map(r=>r[1]));
      const actual=d.progressRows[stop-1][1]-d.progressRows[first][1];
      const span=plan.events[end-1][1]-plan.events[begin][1];
      assert.equal(span,burst?actual-spent:actual);
      assert(g.lag>0&&g.tinyLag>0);
      const group=t.rows.slice(begin,end);
      g.decode=sum(group.map(r=>r[9]));
      g.realDecode=sum(d.shapeRows.slice(first,stop).map(r=>r[6]));
      g.span=span;
      g.late=move[k].ms>150;
      const index=(t.order-1)*12+k;
      (pairs[index]??={})[t.mode]=g;
    }
  }
  assert.equal(pairs.length,48);
  const label=burst?'stress':'recorded';
  for(const mode of ['observe','latest']){
    const g=pairs.map(a=>a[mode]);
    const late=g.filter(r=>r.lag>150000);
    console.log(label,mode,JSON.stringify({windows:g.length,ms:quant(g.map(r=>r.lag)),
      within:g.length-late.length,idleMs:quant(g.map(r=>r.tinyLag)),
      outputs:sum(g.map(r=>r.outputs)),requests:sum(g.map(r=>r.requests.length)),
      tail:g.filter(r=>r.tail).length,liveLate:g.filter(r=>r.late).length,
      alsoLate:late.filter(r=>r.late).length,spanMs:quant(g.map(r=>r.span)),
      decode:ms(sum(g.map(r=>r.decode))),observedDecode:ms(sum(g.map(r=>r.realDecode)))}));
  }
  function changes(p){
    const delta=p.map(r=>r.latest.lag-r.observe.lag);
    return [p.length,delta.filter(v=>v<0).length,p.length?ms(median(delta)):null];
  }
  console.log(label,'pairs / faster / median delta',JSON.stringify({
    all:changes(pairs),sameOutputs:changes(pairs.filter(g=>g.observe.outputs===g.latest.outputs)),
    gained:pairs.filter(g=>g.observe.lag>150000&&g.latest.lag<=150000).length,
    lost:pairs.filter(g=>g.observe.lag<=150000&&g.latest.lag>150000).length,
    samePositions:changes(pairs.filter(g=>g.observe.positions===g.latest.positions)),
    liveLate:changes(pairs.filter(g=>g.observe.late)),
    bySession:[0,12,24,36].map(i=>changes(pairs.slice(i,i+12)))}));
  const plan=traces(live[0],burst);
  for(const mutate of [d=>d.hashes.pop(),d=>d.bodies.pop(),d=>d.sizes[17]++,d=>d.rows[1][0]=0,
    d=>d.rows.pop(),d=>d.grants.pop(),d=>d.transport[0][3]++,d=>d.maps++,d=>d.decisions.push([0,0,0,0,0])]){
    const bad=structuredClone(batch[0]);mutate(bad);
    assert.throws(()=>verify(bad,raw[0],plan),assert.AssertionError);
  }
  assert.notDeepEqual(plan.events,traces(live[0],!burst).events);
}
replay(raw,false);
if(!recordedOnly){
  replay(bursts,true);
  const legacy=await read('legacy-89-10');
  assert.equal(legacy.length,1);
  const [trial]=legacy;
  const ref=(await read('solo-89-7')).find(t=>t.order===44&&t.mode==='latest');
  assert.equal(trial.mode,ref.mode);
  verify(trial,ref);
  console.log('legacy inputs',trial.rows.length,'hashes',trial.hashes.length);
}
console.log('sessions',raw.length+bursts.length,'inputs',sum([...raw,...bursts].map(t=>t.rows.length)),
  'hashes',sum([...raw,...bursts].map(t=>t.hashes.length)));
