// All event timestamps here are Windows performance-counter microseconds.
// Do not charge an idle stream or the minimum display interval to the worker.
import assert from 'node:assert/strict';
export const pattern=[27,61,61,27,61,27,27,61];
export const total=1+pattern.reduce((s,n)=>s+n+2,0);
export const step=i=>i<2||i>=6?0:3;
export function creditRow(t,id){
  const r=t[id],prev=t[r.prior];
  const {grantTick:g,grantAfter:after,requestedAt:n,requestRead:read,accepted:accept,
    eligible:ready,takeTick:take,copyTick:copy,outputTick:end}=r;
  for(const v of [g,after,n,read,accept,ready,take,copy,end])assert(Number.isSafeInteger(v)&&v>=0);
  assert.equal(after,n);
  assert(r.prior<=n&&n<=id&&r.prior<id);
  assert(g<=read&&read<=accept&&accept<=take&&ready<=take&&take<=copy&&copy<=end);
  if(r.prior)assert(prev&&prev.outputTick<=g);
  const ui=prev?g-prev.outputTick:0;
  const wait=take-Math.max(ready,accept);
  return [id,n,ui,read-g,accept-read,ready-g,wait,copy-take,end-copy];
}
// Offline, after the last output. For an unmodified session, check whether a
// new input would have reached the single-reserve threshold before the grant.
// Negative lead means the ordinary request preceded the first pending input.
export function grantDetails(t,id){
  const row=creditRow(t,id),r=t[id],old=t[r.prior];
  const first=t[r.prior+1]?.inputTick;
  assert(Number.isSafeInteger(first));
  let sum=0,peak=0,hits=0,earliest=0;
  for(let k=r.prior+1;k<=id;k++){
    const v=t[k];
    assert(v&&Number.isSafeInteger(v.inputTick)&&Number.isSafeInteger(v.mvsUs)&&v.mvsUs>=0);
    sum+=v.mvsUs;peak=Math.max(peak,v.mvsUs);
    if(old&&k>=r.prior+3&&k<=r.grantAfter&&v.inputTick>=Math.max(first,old.outputTick)+24000){
      assert(v.inputTick<=r.grantTick);
      if(!hits)earliest=r.grantTick-v.inputTick;
      hits++;
    }
  }
  return [...row,sum,peak,r.grantTick-first,hits,earliest];
}
function quant(xs){
  const v=xs.toSorted((a,b)=>a-b),n=v.length;
  return [Math.round(10*(v[(n-1)>>1]+v[n>>1])/2)/10,v[Math.ceil(n*.95)-1],v[n-1]];
}
export function digest(runs,rate){
  const windows=runs.flatMap(r=>r.windows.filter((_,i)=>rate===undefined||step(i)===rate));
  const active=windows.flatMap(w=>w.draws.slice(1));
  const ms=k=>quant(active.map(p=>p[k]/1000)).map(n=>Math.round(n*10)/10);
  const shows=windows.flatMap(w=>w.draws.map(p=>p[9]));
  const med=w=>quant(windows.map(w));
  return {bursts:windows.length,planned:windows.reduce((s,w)=>s+w.n,0),shown:shows.length,
    within:shows.filter(x=>x<=150).length,individual:quant(shows),
    first:med(w=>w.first),last:med(w=>w.draws.at(-1)[9]),rest:med(w=>w.rest),
    stop:med(w=>w.stop),done:med(w=>w.done),mvs:med(w=>w.mvs/1000),
    maxMerge:Math.max(...windows.map(w=>w.maxMerge)),later:active.length,
    ...(active.length?{ui:ms(2),pipe:ms(3),accept:ms(4),worker:ms(6),scan:ms(7),pack:ms(8)}:{})};
}
export function measure(t,samples,status,clock,arm){
  assert.equal(clock.inputs,total);assert.equal(clock.outputs,samples.length);
  assert.equal(clock.missing+clock.alignedBack,0);assert(clock.skewMs<50);
  const {all}=status;
  assert.equal(all.submitted,total);assert.equal(all.presented,samples.length);
  assert.equal(status.invalid+status.late+status.evicted+all.missing+all.incomplete+all.incompletePresent,0);
  let prior=0;
  const draws=new Map();
  for(const [id,at,ok] of samples){
    assert(ok&&id>prior&&t[id].prior===prior);
    const elapsed=at-t[id].due;
    assert(Number.isSafeInteger(elapsed)&&elapsed>=0);
    draws.set(id,[...creditRow(t,id),elapsed]);
    prior=id;
  }
  assert.equal(samples[0][0],1);assert.equal(prior,total);
  let next=2;
  const windows=pattern.map((n,i)=>{
    const quiet=next++,first=next,last=first+n-1;
    const start=t[quiet].due;
    assert.equal(start-t[2].due,i*1000);
    let mvs=0,maxMerge=0;
    const shown=[];
    for(let j=0;j<n;j++){
      const id=first+j;
      assert.equal(t[id].due,start+180+step(i)*j);
      mvs+=t[id].mvsUs;
      if(draws.has(id)){
        shown.push(draws.get(id));
        maxMerge=Math.max(maxMerge,id-t[id].prior);
      }
    }
    next=last+2;
    assert.equal(t[last+1].due,start+800);
    assert(draws.has(quiet)&&draws.has(last)&&draws.has(last+1),'missing final or isolated edit '+i);
    return {n,mvs,maxMerge,first:shown[0][9]+t[shown[0][0]].due-t[first].due,
      restProcess:draws.get(quiet)[9]+t[quiet].due-t[quiet].begin,
      stopProcess:draws.get(last+1)[9]+t[last+1].due-t[last+1].begin,
      done:t[last].done-t[last].due,rest:draws.get(quiet)[9],
      stop:draws.get(last+1)[9],draws:shown};
  });
  return {arm,clock,all,windows};
}
