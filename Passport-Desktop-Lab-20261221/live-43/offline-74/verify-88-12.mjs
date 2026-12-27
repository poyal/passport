// Recompute using only the counts, execution times and 88-9 boundaries.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,sum,phase} from '../offline-61/replay.mjs';
import {live,plan} from './replay-88-10.mjs';
const source=JSON.parse(await readFile(new URL('./copies-88-12.json',import.meta.url),'utf8'));
const {records,serials}=source;
const ends=live.creditRows.map(r=>r[0]);
const markers=live.rows.filter(r=>phase(r.id)==='sustained');
assert.deepEqual(serials,[...markers.map(r=>r.credit[0]),plan.length]);
assert.deepEqual(serials,[284,413,526,786,960,1077,1268,1423,1531,1740,1846,1983,2141]);
assert.equal(sum(plan.map(s=>s.at(-1))),126266770);
const bounds=markers.map(r=>{
  const j=ends.indexOf(r.credit[0]);
  assert(j>=4&&ends[j]-ends[j-1]===r.batch.count);
  return [ends[j-4],ends[j-1],ends[j],r.id%16===12];
});
assert.equal(bounds.filter(r=>r[3]).length,4);
assert.equal(sum(bounds.map(r=>r[2]-r[1])),82);
assert.deepEqual([0,1,2,3,4].map(k=>plan.filter(s=>s[0]===k).length),[337,155,1647,1,1]);
const ms=n=>+(n/1e6).toFixed(3);
const change=(a,b)=>+(100*(b/a-1)).toFixed(2);
const stats=a=>[median(a),pct95(a),Math.max(...a)].map(ms);
const valid=(a,n)=>assert(a.length===n&&a.every(x=>Number.isSafeInteger(x)&&x>=0));
function validate(r,i,reverse=false){
  assert.deepEqual([r.cell,r.threads,r.seed,r.checked,r.edge,r.rejected,r.copyChanged,r.acChanged,r.shown],
    [i,3,8812,2141,6,4,337,1647,13]);
  const mode=Boolean(i%2)!==reverse?[8,0,0,8]:[0,8,8,0];
  assert.deepEqual(r.runs.map(a=>a[0]),mode);
  assert.deepEqual(r.published.map(a=>a[0]),mode);
  for(const a of r.runs)valid(a,2142);
  for(const a of r.published){valid(a,14);assert(a.slice(1).every(n=>n>0));}
  if(reverse){assert.equal(r.detail,undefined);return;}
  assert.equal(r.detail.length,4);
  for(const [j,d] of r.detail.entries()){
    valid(d,20);
    const [kind,n,total,copies,finish,flushes,direct,space,join,symbols,hits,eob,short,long,
      deferred,drains,peak,count,inlineNs,joinNs]=d;
    assert(total>=finish&&total>=direct+space+join&&finish>=inlineNs+joinNs);
    assert(direct>=inlineNs&&join>=joinNs&&count<=flushes&&count<=drains&&peak<=4096);
    const level=Math.floor(i/2);
    if(j%2===0){
      const amount=[0,43912,174390][level];
      assert.deepEqual([kind,n,copies,symbols,hits,eob,short,long],[0,337,amount,0,0,0,0,0]);
      assert.deepEqual([deferred,drains,peak],j===0?[0,amount,0]:
        [[0,0,0],[43828,421,514],[174034,693,1946]][level]);
    }else{
      assert.deepEqual([kind,n,copies,finish,deferred,drains,peak],[2,1647,0,0,0,0,0]);
      assert.deepEqual([symbols,hits,eob,short,long],i%2?
        [31633233,19550848,12290826,76924171,120823850]:[61819065,61819065,12290826,197748021,0]);
      assert.equal(eob,2*sum(plan.map(s=>s[8])));
      assert.equal(short+long,197748021);
    }
  }
}
function summary(r,mode){
  const times=[],large=[],partial=[],prior=[],shown=[],withPublish=[],last=[],lastWithPrior=[],end=[],p=[];
  let largeSum=0,partialSum=0;
  for(const [index,[k,...ns]] of r.runs.entries()){
    if(k!==mode)continue;
    const pub=r.published[index].slice(1);
    times.push(sum(ns.slice(2)));
    ns.forEach((v,i)=>{
      if(plan[i][0]===0){large.push(v);largeSum+=v;}
      if(plan[i][0]===2){partial.push(v);partialSum+=v;}
    });
    for(const [j,[prev,from,to,final]] of bounds.entries()){
      const before=sum(ns.slice(prev,from)),work=sum(ns.slice(from,to));
      prior.push(before);shown.push(work);withPublish.push(before+work+pub[j]);
      if(final){last.push(work+pub[j]);lastWithPrior.push(before+work+pub[j]);}
    }
    p.push(...pub);
    end.push(ns.at(-1)+pub.at(-1));
  }
  return {times:times.map(ms),mean:ms(sum(times)/times.length),largeSum:ms(largeSum/times.length),partialSum:ms(partialSum/times.length),
    large:stats(large),partial:stats(partial),prior:stats(prior),shown:stats(shown),publish:stats(p),
    combined:stats(withPublish),last:stats(last),lastWithPrior:stats(lastWithPrior),end:end.map(ms)};
}
assert.equal(records.length,6);
for(const [i,r] of records.entries()){
  validate(r,i);
  const base=summary(r,0),candidate=summary(r,8);
  const pct=['mean','largeSum','partialSum'].map(k=>change(base[k],candidate[k]));
  const direct=[0,2].map(k=>{
    const d=r.detail[k];
    return [d[3],d[15],d[17],...([2,4,18,19].map(j=>ms(d[j])))];
  });
  console.log(JSON.stringify({i,base,candidate,pct,direct}));
  for(const alter of [a=>a.checked--,a=>a.shown--,a=>a.detail[1][10]++,a=>a.detail[0][18]=a.detail[0][4]+1,
    a=>a.detail[2][14]++,a=>a.runs[0].pop(),a=>a.runs[0][4]=-1,a=>a.published[1][0]=2,a=>a.published[2].pop()]){
    const b=structuredClone(r);alter(b);assert.throws(()=>validate(b,i));
  }
}
const {records:confirm,hidden:h,native}=JSON.parse(await readFile(new URL('./confirm-88-12.json',import.meta.url),'utf8'));
assert.deepEqual(confirm.map(r=>r.cell),[3,5]);
for(const r of confirm){
  const i=r.cell;
  validate(r,i,true);
  assert.throws(()=>validate(r,i,false));
  const merged={runs:[...records[i].runs,...r.runs],published:[...records[i].published,...r.published]};
  for(const [name,values] of [['reverse',r],['pooled',merged]]){
    const base=summary(values,0),candidate=summary(values,8);
    const pct=['mean','largeSum','partialSum'].map(k=>change(base[k],candidate[k]));
    console.log(JSON.stringify({i,name,base,candidate,pct}));
  }
}
for(const k of ['invalid','late','evicted','missing','incomplete','incompletePresent','helpers','alive'])assert.equal(h[k],0);
for(const k of ['presented','submitted','delivered','timedFrames','timedDraws'])assert.equal(h[k],72);
assert.equal(h.live,false);assert.equal(h.ended,1);
assert.equal(h.rows.length,72);assert.equal(h.summary.inputs,72);
for(const row of h.rows)valid(row,11);
const fields=['tileCopies','drains','finishNs','directCount','directNs','waitNs','symbols','hits','endings','shortBits','longBits'];
for(const [i,k] of fields.entries())assert.equal(h.summary[k],sum(h.rows.map(r=>r[i])));
assert.deepEqual(fields.map(k=>h.summary[k]),[0,0,0,0,0,0,142,142,142,568,0]);
assert.deepEqual([native.all.inputs,native.all.tileCopies,native.large.drains,native.large.directCount,
  native.moving.symbols,native.moving.hits,native.moving.longBits],[5,2048,2048,2048,12288,8192,40960]);
console.log('conditions=6 timed=32 differential=17128 publishedPairs=104 measuredPublications=416 corruptRejected=56 hidden=72');
