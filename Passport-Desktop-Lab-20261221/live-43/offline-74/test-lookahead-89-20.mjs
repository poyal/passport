// Synthetic credit/slot protocol. No session, IPC or timers are needed.
import {Lookahead,freshInput} from './app/lookahead-89-20.ts';
for(const [a,b,ok] of [[0,1,false],[12,11,false],[1,16667,true],[1,16668,false],
  [3,3,true],[2,NaN,false],[Infinity,Infinity,false],[undefined,25,false]])assert.equal(freshInput(a,b),ok);
import assert from 'node:assert/strict';

// Check all interleavings of the renderer demand and producer readiness.
// Slot ownership passes to the producer only after copying to a private buffer.
let cycles=0;
for(let mask=0;mask<256;mask++){
  const q=new Lookahead();
  const slot=new Uint8Array(17),saved=[];
  assert.equal(q.grant(),true);
  for(let k=0;k<8;k++){
    slot.fill(k);
    if(mask&(1<<k)){
      q.ready(k);
      assert.equal(q.take(),undefined);
      assert.equal(q.grant(),false);
      assert.throws(()=>q.ready(k+1));
      assert(q.request());
    }else{
      assert(q.request());
      assert.equal(q.take(),undefined);
      assert.equal(q.grant(),false);
      q.ready(k);
    }
    assert.equal(q.request(),false);
    assert.equal(q.take(),k);
    assert.equal(q.take(),undefined);
    assert.equal(q.grant(),false);
    saved.push(slot.slice());
    q.release();
    assert.throws(()=>q.release());
    assert(q.grant());
    assert.equal(q.grant(),false);
    cycles++;
  }
  slot.fill(9);
  for(const [k,value] of saved.entries())assert(value.every(v=>v===k));
}
// Stop during demand, slot write, queued descriptor, private read or idle.
for(let step=0;step<=4;step++){
  const q=new Lookahead();
  if(step>0)assert(q.grant());
  if(step>1)q.ready(8);
  if(step>2)assert(q.request());
  if(step>3)assert.equal(q.take(),8);
  q.stop();q.stop();
  assert(!q.request()&&!q.grant());
  assert.equal(q.take(),undefined);
  assert.throws(()=>q.ready(9));
  assert.throws(()=>q.release());
}
console.log('cycles',cycles,'stop',5);
