import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {order,windowFor,schedule} from './bursts-88-19.mjs';
const rows=JSON.parse(await readFile(new URL('./bursts-88-19.json',import.meta.url)));
const expected=order.flatMap((cap,i)=>(i%2?[44,28]:[28,44]).map(marker=>[marker,cap]));
assert.deepEqual(rows.map(r=>[r.marker,r.cap]),expected);
const round=v=>Number(v.toFixed(2));
let total=0,checked=0;
for(const marker of [28,44]){
  const {seq,groups,leads}=windowFor(marker);
  assert.equal(leads.filter(us=>us>0).length,marker===28?8:11);
  console.log('marker='+marker+' earlierInputs='+leads.filter(us=>us>0).length+'/11');
  assert.equal(seq.length,marker===28?79:126);
  const ref=new Map();
  for(const cap of [0,50,90]){
    const data=rows.filter(r=>r.marker===marker&&r.cap===cap);
    assert.equal(data.length,4);
    const stops=schedule(groups,cap);
    const times=[],gaps=[],bytes=[],peak=[],decode=[],large=[],partial=[],tail=[];
    for(const {out,times:us} of data){
      assert.equal(us.length,seq.length);
      assert(us.every(v=>Number.isSafeInteger(v)&&v>=0));
      total+=us.length;
      assert.deepEqual(out.map(a=>a[0]),stops);
      let prev=0;
      for(const [n,t,size,hash,delta] of out){
        assert(n>prev&&n-prev===delta&&Number.isSafeInteger(t)&&t>0&&Number.isSafeInteger(size)&&size>=0&&size<=5120*2880);
        assert.match(hash,/^[0-9a-f]{64}$/);
        if(!ref.has(n)){assert.equal(cap,0);ref.set(n,hash);}
        else{assert.equal(hash,ref.get(n));checked++;}
        prev=n;gaps.push(t);
      }
      assert.equal(prev,seq.length);
      times.push(sum(out.map(a=>a[1])));
      bytes.push(sum(out.map(a=>a[2])));
      peak.push(Math.max(...out.map(a=>a[4])));
      tail.push(out.at(-1)[1]);
      decode.push(sum(us));large.push(sum(us.filter((_,i)=>seq[i]==='L')));
      partial.push(sum(us.filter((_,i)=>seq[i]==='P')));
    }
    assert.equal(ref.size,12);
    const middle=a=>round(median(a)/1000);
    console.log(JSON.stringify({marker,cap,displays:stops.length,totalMs:middle(times),gap95:round(pct95(gaps)/1000),
      maxGap:round(Math.max(...gaps)/1000),lastGap:middle(tail),maxInputs:Math.max(...peak),
      decodeMs:middle(decode),largeMs:middle(large),partialMs:middle(partial),
      pipeMiB:round(median(bytes)/1048576),trialsMs:times.map(t=>round(t/1000))}));
  }
}
assert.equal(total,2460);
assert.equal(checked,224);
console.log('runs='+rows.length+' inputs='+total+' matches='+checked);
for(const light of [false,true])checkOverlap(light,JSON.parse(await readFile(
  new URL(light?'./light-88-19.json':'./overlap-88-19.json',import.meta.url))));
function checkOverlap(light,overlap){
assert.deepEqual(overlap.map(r=>[r.marker,r.cap]),[0,-1,-1,0,-1,0,0,-1].flatMap((cap,i)=>
  (i%2?[44,28]:[28,44]).map(marker=>[marker,cap])));
let matches=0,inputs=0;
for(const marker of [28,44]){
  const ref=rows.find(r=>r.marker===marker&&r.cap===0);
  for(const cap of [0,-1]){
    const series=overlap.filter(r=>r.marker===marker&&r.cap===cap);
    const times=[],gaps=[],tail=[],decode=[];
    for(const {out,times:us} of series){
      assert.equal(us.length,ref.times.length);
      inputs+=us.length;
      assert(us.every(n=>Number.isSafeInteger(n)&&n>=0));
      assert.equal(out.length,12);
      for(const [i,[n,t,size,hash,delta]] of out.entries()){
        const [a,,b,c,d]=ref.out[i];
        assert.deepEqual([n,size,delta],[a,b,d]);
        if(!light||i===out.length-1){assert.equal(hash,c);matches++;}
        else assert.equal(hash,null);
        assert(Number.isSafeInteger(t)&&t>0);gaps.push(t);
      }
      times.push(sum(out.map(a=>a[1])));tail.push(out.at(-1)[1]);decode.push(sum(us));
    }
    console.log(JSON.stringify({marker,light,overlap:cap===-1,totalMs:round(median(times)/1000),gap95:round(pct95(gaps)/1000),
      maxGap:round(Math.max(...gaps)/1000),lastGap:round(median(tail)/1000),
      decodeMs:round(median(decode)/1000),trialsMs:times.map(t=>round(t/1000))}));
  }
}
assert.equal(matches,light?16:192);assert.equal(inputs,1640);
console.log('overlapRuns='+overlap.length+' inputs='+inputs+' matches='+matches);
}
