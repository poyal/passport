// Numeric replay only. No private credentials, GUI, native binary or network.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {quant} from './app/bursts-stats.mjs';

const records=JSON.parse(await readFile(new URL('stages-86-1.json',import.meta.url),'utf8'));
const pick=values=>{
  const sorted=values.toSorted((a,b)=>a-b);
  const at=p=>Number(sorted[Math.ceil(sorted.length*p)-1].toFixed(1));
  return {p50Ms:at(.5),p95Ms:at(.95),maxMs:at(1)};
};
function complete(t){
  assert(Object.values(t).every(n=>Number.isSafeInteger(n)&&n>=0));
  assert.equal(t.serials,t.submitted);
  assert.equal(t.incomplete+t.incompletePresent+t.missing,0);
  assert(t.mvsUs>0&&t.rawUs>0&&t.presented>0);
}
function verify({rollover:r,stack:b,overhead:s}){
  assert.equal(r.summaries.length,3);
  assert.equal(r.ended,3);assert.equal(r.alive,0);
  assert.equal(r.delivered+r.merged,24600);
  let shown=0;
  for(const h of r.summaries){
    assert.deepEqual([h.first,h.last,h.retained,h.evicted],[4105,8200,4096,4104]);
    assert.equal(h.late+h.invalid,0);
    assert(h.retainedMs>0);complete(h.all);
    assert.equal(h.all.serials,h.last);
    shown+=h.all.presented;
  }
  assert.equal(shown,r.delivered);
  complete(b.all);
  assert.equal(b.all.submitted,1233);
  assert(b.priorCount>0&&b.priorCount<=b.all.presented);
  assert.equal(s.length,16);
  for(const [i,row] of s.entries()){
    const {hz,stages,due,sent,totals,commits,updates}=row;
    assert.equal(hz,i%8<4?10:30);
    assert.equal(stages,[false,true,true,false][i%4]!== (i>=8));
    assert.equal(updates,90);assert.equal(commits+row.merged,updates);
    assert.equal(commits+1,row.pixelChecks);
    assert.equal(row.extraCommits,0);
    assert.equal(due.length,commits);assert.equal(sent.length,commits);
    assert([...due,...sent].every(v=>Number.isFinite(v)&&v>=0));
    assert.deepEqual(pick(due),row.fromScheduled);
    assert.deepEqual(pick(sent),row.fromSocketWrite);
    assert.equal(row.lastMs,Number(due.at(-1).toFixed(1)));
    if(stages){
      complete(totals);assert.equal(totals.submitted,updates+1);assert.equal(totals.presented,row.pixelChecks);
    }else assert.equal(totals,null);
  }
}
verify(records);
for(const mutate of [d=>d.rollover.summaries[2].late++,d=>d.stack.all.incomplete++,d=>d.overhead[0].sent.pop(),
  d=>d.overhead[3].stages=true,d=>d.overhead[1].totals.submitted--]){
  const copy=structuredClone(records);mutate(copy);assert.throws(()=>verify(copy));
}
console.log('rollover='+records.rollover.delivered+' stack='+JSON.stringify(records.stack));
for(const hz of [10,30])for(const stages of [false,true]){
  const runs=records.overhead.filter(r=>r.hz===hz&&r.stages===stages);
  const due=runs.flatMap(r=>r.due),sent=runs.flatMap(r=>r.sent);
  console.log('summary='+JSON.stringify({hz,stages,scheduled:runs.length*90,shown:sent.length,
    within150:due.filter(ms=>ms<=150).length,due:quant(due),sent:quant(sent),
    sender:quant(due.map((ms,i)=>ms-sent[i])),last:Math.max(...runs.map(r=>r.lastMs))}));
}
