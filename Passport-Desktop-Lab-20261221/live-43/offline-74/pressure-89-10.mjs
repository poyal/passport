// Numeric Windows-clock replay only. The helper flush is not a network send.
// A display grant's time has two independent encodings in the live ledger.
import assert from 'node:assert/strict';
import {sum,median,pct95} from '../offline-61/replay.mjs';

export function pressure(d){
  const p=d.progressRows,h=d.handoffRows,s=d.shapeRows;
  assert(p.length===d.history.last&&p.length===h.length&&s.length===p.length);
  const inputs=p.map(([,end,flush,input,out],i)=>{
    const [report,delta,read,wait,send,worker]=h[i];
    const write=end+report,assembled=write+read,enter=input+worker;
    assert(write+delta===flush&&assembled+wait===input);
    if(i)assert(p[i-1][2]<=end&&p[i-1][3]+h[i-1][4]<=input);
    const [full,small,partial,,,group,work]=s[i];
    assert(group===0&&Number.isSafeInteger(work)&&work>=0);
    const until=i+1<p.length?p[i+1][3]+h[i+1][5]:out;
    assert(enter+work<=until);
    return {assembled,input,write,flush,end,enter,until,work,
      kind:partial?'partial':full&&!small?'large':'other'};
  });
  let prev=0;
  const byId=new Map();
  const list=d.creditRows.map(c=>{
    const [id,n,ui,read,lock,relative,worker,scan,pack,,,age]=c;
    const g=inputs[prev].input+age;
    if(prev)assert.equal(p[prev-1][4]+ui,g);
    assert.equal(g+Math.max(read+lock,relative)+worker+scan+pack,p[id-1][4]);
    assert(n>=prev&&n<=id&&(!n||inputs[n-1].input<=g));
    const next=inputs[n];
    if(next)assert(g<=next.input);
    const staged=!!(n>prev&&next&&d.inputSizes[n]<=1048576&&next.assembled<=g&&g<next.input);
    const row={id,prev,staged,included:id>n,wait:staged?next.input-g:0,
      before:staged&&next.input<=g+read};
    assert(!byId.has(id));byId.set(id,row);
    prev=id;
    return row;
  });
  assert.equal(prev,p.length);
  assert.equal(list.filter(g=>g.staged).length,d.readyObserved);

  function window(k,start){
    const result={writes:0,us:0,lower:0,upper:0,large:0,partial:0,other:0,prior:0,depth:0};
    // Flush intervals and serial decoder intervals are disjoint within
    // their own process. Work must fit between two consecutive entries.
    const hits=new Map();
    for(let j=k-1;j>=0&&inputs[j].flush>start;j--){
      const begin=Math.max(inputs[j].write,start),finish=inputs[j].flush;
      if(begin>=finish)continue;
      result.writes++;result.us+=finish-begin;
      for(let i=j;i>=0&&inputs[i].until>begin;i--){
        const {enter,until}=inputs[i];
        const span=Math.min(until,finish)-Math.max(enter,begin);
        if(span>0)hits.set(i,(hits.get(i)??0)+span);
      }
    }
    for(const [i,span] of hits){
      const {kind,work,enter,until}=inputs[i];
      assert(span<=until-enter);
      const lower=Math.max(0,work-(until-enter-span)),upper=Math.min(work,span);
      // A replay ending with input k contains k-39..k. Count work
      // belonging to older inputs, even if their writes already finished.
      if(i<k-39)result.prior+=lower;
      if(upper)result.depth=Math.max(result.depth,k-i+1);
      result[kind]+=lower;
      result.lower+=lower;result.upper+=upper;
    }
    assert(result.prior<=result.lower&&result.lower<=result.upper&&result.upper<=result.us&&result.us<=inputs[k].end-start);
    return result;
  }

  const markers=d.rows.filter(r=>r.id%16>=10).map(r=>{
    const current=byId.get(r.credit[0]),previous=byId.get(current.prev);
    const k=current.id-1,t=inputs[k].end;
    const from=t-Math.round((r.timing.toHeader+r.timing.assembly)*1000);
    const counts=window(k,from);
    // Sensitivity to millisecond timestamp rounding and a 2 ms offset.
    const later=window(k,from+3000),earlier=window(k,from-3000);
    assert(later.us<=counts.us&&counts.us<=earlier.us);
    assert(later.lower<=counts.lower&&counts.upper<=earlier.upper);
    return {id:r.id,ms:r.ms,late:r.ms>150,previous,current,...counts,
      conservative:later.lower,wide:earlier.upper,batch:current.id-current.prev};
  });
  assert.equal(markers.length,12);
  return {list,markers};
}

const round=n=>Number(n.toFixed(2));
export function groupMarkers(m){
  const mean=key=>round(sum(m.map(o=>o[key]))/(1000*m.length));
  const quant=a=>[median(a),pct95(a),Math.max(...a)];
  return {n:m.length,previous:m.filter(g=>g.previous.staged).length,
    previousBehind:m.filter(g=>g.previous.staged&&!g.previous.included).length,
    current:m.filter(g=>g.current.staged).length,singleInput:m.filter(g=>g.batch===1).length,
    over40:m.filter(g=>g.writes>40).length,writeMs:mean('us'),
    writes:quant(m.map(g=>g.writes)),depth:quant(m.map(g=>g.depth)),
    prior:m.filter(g=>g.prior>0).length,priorMs:mean('prior'),
    overlapMs:[mean('lower'),mean('upper')],bounds3ms:[mean('conservative'),mean('wide')],
    largeMs:mean('large'),partialMs:mean('partial'),otherMs:mean('other')};
}
export function groupGrants(items){
  const ready=items.filter(g=>g.staged),waits=ready.map(g=>g.wait);
  return {outputs:items.length,ready:ready.length,before:ready.filter(g=>g.before).length,
    already:ready.filter(g=>g.included).length,
    delayMs:[median(waits),pct95(waits),Math.max(...waits)].map(n=>round(n/1000))};
}
