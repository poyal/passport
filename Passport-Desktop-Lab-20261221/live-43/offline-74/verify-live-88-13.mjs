// Verify numeric evidence only. No connection, credentials or screen images.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {phase,median,pct95,sum} from '../offline-61/replay.mjs';
import {validate,deliveries} from './verify-live-88-4.mjs';
import {shapeSummary,pathSummary,detailReport,markerCheckpoint} from './app/load-stats.mjs';
import {TrialHistory} from './app/history.ts';
const runs=JSON.parse(await readFile(new URL('./live-88-13.json',import.meta.url),'utf8'));
assert.equal(runs.length,1);
const [d]=runs;
const rnd=n=>Number(n.toFixed(3));
const pct=(a,b)=>b?rnd(100*a/b):null;
const total=(a,k)=>sum(a.map(r=>r[k]));
const quant=a=>[median(a),pct95(a),Math.max(...a)].map(rnd);
function reconstruct(d){
  const n=d.history.last;
  for(const a of [d.shapeRows,d.pathRows,d.detailRows])assert.equal(a.length,n);
  const history=new TrialHistory(false);
  let bytes=0;
  for(let i=0;i<n;i++){
    const serial=i+1,s=d.shapeRows[i],p=d.pathRows[i],c=d.detailRows[i];
    assert(s.length===7&&p.length===12&&c.length===11);
    assert([...s,...p,...c].every(v=>Number.isSafeInteger(v)&&v>=0));
    assert.equal(s[0]+s[2]+s[3]+s[4],1);
    assert.equal(!!s[0],!!p[0]);assert.equal(!!s[2],!!p[5]);
    assert.equal(!!s[4],!p[11]);
    assert(c[0]<=p[0]-p[1]+p[5]-p[6]-p[7]);
    assert.equal(c[1],s[0]&&!s[1]||s[2]&&p[5]>=4096?c[0]:0);
    history.line('shapes '+serial+' '+s.slice(0,6).join(' '),'worker');
    history.line('paths '+serial+' '+p.slice(0,11).join(' '),'worker');
    history.line('detail '+serial+' '+c.join(' '),'worker');
    history.record(serial,{mvsUs:s[6],mvsBytes:bytes+=p[11],bytes:p[11]});
  }
  assert.equal(history.summary().invalid,0);
  const t=Object.fromEntries(history.rows);
  assert.equal(bytes,d.traffic.body);
  assert.deepEqual(shapeSummary(t,false),d.shapeSummary);
  assert.deepEqual(pathSummary(t,d.rows),d.pathSummary);
  assert.deepEqual(detailReport(t,d.rows),{detailRows:d.detailRows,detailSummary:d.detailSummary});
  assert.equal(d.shapeSummary.mvsUs,d.history.all.mvsUs);
  const stop=d.rows.at(-1).credit[0],prefix=markerCheckpoint(t,d.rows,true);
  for(const k of ['pathRows','shapeRows','detailRows'])assert.deepEqual(prefix[k],d[k].slice(0,stop));
  for(const k of ['pathSummary','detailSummary'])assert.deepEqual(prefix[k].moving,d[k].moving);
  return Object.values(t);
}
function group(a){
  const read=k=>total(a,k),m=read('mvsUs'),dt=read('directNs'),f=read('finishNs');
  const hits=read('hits'),s=read('symbols'),ends=read('endings');
  return {n:a.length,mvs:rnd(m/1000),copies:read('tileCopies'),drains:read('drains'),
    finish:rnd(f/1e6),directCount:read('directCount'),direct:rnd(dt/1e6),wait:rnd(read('waitNs')/1e6),
    directPct:pct(dt,m*1000),finishPct:pct(f,m*1000),copyPct:pct(read('tileCopies'),read('fullTiles')+read('partialTiles')),
    hitPct:pct(hits,s),endsPct:pct(ends,s),large:rnd(total(a.filter(r=>r.fullRects&&!r.smallRects),'mvsUs')/1000),
    partial:rnd(total(a.filter(r=>r.partialRects),'mvsUs')/1000)};
}
function review(d){
  validate(d,true,{allowEarlierBatch:true});
  assert.equal(d.discardedAtDeadline,0);
  assert.equal(d.creditSummary.grants,0);
  const a=reconstruct(d),{out,marked}=deliveries(d);
  assert.equal(marked.length,48);assert.equal(out.at(-1).id,a.length);
  const slices=out.map(r=>a.slice(r.id-r.count,r.id));
  for(const [i,r] of out.entries()){
    const times=slices[i].map(v=>v.mvsUs);
    assert.equal(sum(times),r.mvs);assert.equal(Math.max(...times),r.peak);
  }
  const motion=[],last=[],prior=[],priorLast=[],indices=new Set();
  for(const row of d.rows){
    const i=out.findIndex(x=>x.id===row.credit[0]);
    assert.equal(total(slices[i],'bytes'),row.pressure.mvsBytes);
    if(phase(row.id)!=='sustained')continue;
    assert(i>=3&&row.priorSplit);
    const earlier=slices.slice(i-3,i).flat();
    for(let k=i-3;k<=i;k++){assert(!indices.has(k));indices.add(k);}
    motion.push(...slices[i]);prior.push(...earlier);
    if(row.id%16===12){last.push(...slices[i]);priorLast.push(...earlier);}
  }
  assert.equal(motion.length,d.detailSummary.moving.inputs);
  return {all:a,large:a.filter(r=>r.fullRects&&!r.smallRects),small:a.filter(r=>r.smallRects),
    partial:a.filter(r=>r.partialRects),motion,prior,last,priorLast};
}
const parts=review(d);
for(const [name,a] of Object.entries(parts))console.log(name+'='+JSON.stringify(group(a)));
const m=d.rows.filter(r=>phase(r.id)==='sustained');
const delay=a=>[a.length,a.filter(r=>r.ms<=150).length,...quant(a.map(r=>r.ms))];
for(const r of m.filter(r=>r.id%16===12)){
  const j=d.creditRows.findIndex(p=>p[0]===r.credit[0]);
  const current=parts.all.slice(d.creditRows[j-1][0],r.credit[0]);
  const earlier=parts.all.slice(d.creditRows[j-4][0],d.creditRows[j-1][0]);
  console.log('end'+r.id+'='+JSON.stringify({ms:r.ms,prior:r.priorSplit.mvsMinUs/1000,
    earlier:group(earlier),current:group(current)}));
}
const prior=k=>pct(sum(m.map(r=>r.priorSplit[k])),1000*total(m,'ms'));
console.log('latency='+JSON.stringify({all:delay(d.rows),still:delay(d.rows.filter(r=>phase(r.id)==='still')),
  motion:delay(m),last:delay(m.filter(r=>r.id%16===12)),overlap:[prior('mvsMinUs'),prior('mvsMaxUs')],
  priorMs:quant(m.map(r=>r.priorSplit.mvsMinUs/1000)),canvasMs:quant(m.map(r=>r.joined.toCanvas)),
  batchMs:quant(m.map(r=>r.stages.submit.mvsUs/1000)),frames:d.preview.delivered}));
for(const alter of [a=>a.detailRows.pop(),a=>a.detailRows[2][2]++,a=>a.detailRows[0][3]++,
    a=>a.detailRows[1][7]++,a=>a.detailRows[2][5]=-1,a=>a.shapeRows[3][6]++,
    a=>a.detailSummary.moving.directNs++,a=>a.pathRows[1][11]++,a=>a.creditRows[5][9]++,
    a=>a.rows[11].ms++,a=>a.rows[0].glyph.diff++,a=>a.discardedAtDeadline++]) {
  const bad=structuredClone(d);alter(bad);assert.throws(()=>review(bad));
}
console.log('verified inputs='+d.history.last+' groups='+d.preview.delivered+' markers=48 corruptRejected=12');
