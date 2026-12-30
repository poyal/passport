// Interval counters for the lab's rolling TrialHistory. No pixel data or event text.
// Take a snapshot even in a quiet interval. Only a drained session can be final.
import assert from 'node:assert/strict';
const keys=['serials','submitted','presented','mvsUs','writeUs'];
const valid=n=>Number.isSafeInteger(n)&&n>=0;
// A display may merge inputs. Only interval numbers must be consecutive.
export function paintCheckpoints(){
  let sequence=0,previous=0,closed=false;
  return ({sequence:id,paints,omitted},final=false)=>{
    assert(!closed&&typeof final==='boolean');
    assert.equal(id,sequence+1,'missing or repeated paint interval');
    assert.equal(omitted,0,'incomplete paint interval');
    assert(Array.isArray(paints)&&paints.length<=8192);
    let last=previous;
    for(const pair of paints){
      assert(Array.isArray(pair)&&pair.length===2);
      assert(valid(pair[0])&&pair[0]>last&&valid(pair[1]));
      last=pair[0];
    }
    sequence=id;previous=last;closed=final;
    return paints;
  };
}
export function checkpoints(){
  let previous=Object.fromEntries(keys.map(k=>[k,0])),closed=false;
  return (s,final=false)=>{
    assert(!closed&&typeof final==='boolean');
    const t=s.all;
    for(const n of [s.last,s.retained,s.evicted,s.late,s.invalid,t.missing,t.incomplete,t.incompletePresent,...keys.map(k=>t[k])])
      assert(valid(n));
    assert.equal(s.last,t.serials);
    // Events from the worker, helper and main arrive on separate streams.
    // A hole can still be filled until the oldest retained ID advances past it.
    // A permanent gap in an evicted window would be counted twice below.
    assert.equal(s.retained+s.evicted+t.missing,s.last,'gap outside current history');
    assert.equal(s.first,s.last?s.evicted+1:null);
    // A whole interval slipping out of the ring cannot be reported as complete.
    assert(s.evicted<=previous.serials,'unobserved history evicted');
    assert.equal(s.late+s.invalid,0);
    assert(t.submitted<=t.serials&&t.presented<=t.serials);
    if(final){
      assert.equal(t.submitted,t.serials);
      assert.equal(t.missing+t.incomplete+t.incompletePresent,0);
    }
    const current=Object.fromEntries(keys.map(k=>[k,t[k]]));
    const delta=Object.fromEntries(keys.map(k=>[k,current[k]-previous[k]]));
    assert(Object.values(delta).every(valid),'counter decreased');
    previous=current;
    closed=final;
    return delta;
  };
}
