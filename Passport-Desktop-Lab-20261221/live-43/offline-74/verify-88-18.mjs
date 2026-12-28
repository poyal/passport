// No host, display, network, or external process required.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {TrialHistory} from './app/history.ts';
import {observe,priorSplit} from './app/observe.mjs';
import {tracker} from './app/recovery-88-18.mjs';
import {range,analyze} from './tail-88-18.mjs';

const {bounds,runs,repeat,waits}=JSON.parse(await readFile(new URL('./recovery-88-18.json',import.meta.url)));
assert.deepEqual(bounds,[39,60001]);
assert.deepEqual(runs.map(r=>r.mode),['fragment','resume','base','quiet','ignore','stop','resume']);
assert.deepEqual(repeat.map(r=>r.mode),['resume','fragment','quiet','ignore','stop','base','resume']);
assert.equal(waits.length,2);
for(const group of waits){
  assert.deepEqual(group.map(x=>x[0]),[0,1,2]);
  for(const [mode,elapsed,n,t] of group){
    assert(mode===1?elapsed<21938:elapsed>=21938);
    assert(mode===0?n===0&&t===0:n===1&&t>=1800&&t<=elapsed);
  }
}
for(const r of [...runs,...repeat]){
  const {mode,requests,renewals,progress,paints,watch,finalRead}=r;
  const attempt=['resume','ignore'].includes(mode);
  const total=['resume','fragment'].includes(mode)?4:2;
  assert.deepEqual([r.started,r.ended,r.merged,r.invalid,r.partial,r.delivered],[1,1,0,0,true,total]);
  assert.deepEqual(requests,attempt||mode==='fragment'?[[2,2]]:[]);
  assert.equal(renewals.length,+attempt);
  if(attempt){
    const [[serial,t,quiet]]=renewals;
    assert(serial===2&&t>=1800&&quiet>=1000&&quiet<=t);
  }
  assert.equal(progress.length,total);
  assert.equal(progress[0][0],1);
  for(const [i,row] of progress.entries()){
    const [published,finish,flush,input,output]=row;
    assert(row.length===5&&row.every(Number.isSafeInteger));
    assert(published>0&&published<=finish&&finish<=flush&&finish<=input&&input<=output);
    if(i)assert(published>=progress[i-1][0]&&finish>=progress[i-1][1]);
  }
  assert.deepEqual(paints.map(a=>a[0]),Array.from({length:total},(_,i)=>i+1));
  assert(paints.every(a=>a.length===2&&Number.isSafeInteger(a[1])&&a[1]>=0));
  if(mode==='stop')assert(watch===null&&finalRead===null);
  else{
    assert(watch.enables===1+Number(attempt)&&watch.deltas===total-1&&watch.tickles===0);
    assert(finalRead[0]===total&&finalRead[1]>=progress.at(-1)[0]&&finalRead[2]>=progress.at(-1)[2]);
  }
  if(total===4)assert(r.resumedMs>1250&&r.resumedMs<5500);
  else assert.equal(r.resumedMs,0);
}

// A changing source alone never suffices. Require an identified, visible
// chart and a stable serial. A newer source ID must not mask an existing gap.
const t=tracker();
for(const id of [NaN,0,13,14,15,16,29,61])t.confirm(id);
assert(!t.pending(0));
t.confirm(3);t.confirm(1);
for(const [last,serial,visible] of [[0,2,true],[1,1,true],[2,2,false],[3,2,true],[2,NaN,true]]){
  assert.equal(t.assess(1,last,serial,visible),0);
  assert.equal(t.assess(50000,last,serial,visible),0);
}
assert.equal(t.assess(51000,2,2,true),0);t.confirm(4);
assert.equal(t.assess(52249,2,2,true),0);
assert.equal(t.assess(52250,2,2,true),2);
t.sent(2);assert.equal(t.assess(60000,2,2,true),0);
assert.equal(t.assess(61000,2,3,true),0);
assert.equal(t.assess(62100,2,3,false),0);
assert.equal(t.assess(63000,2,3,true),0);
assert.equal(t.assess(64000,2,4,true),0);
assert.equal(t.assess(65250,2,4,true),4);t.sent(4);
t.confirm(60);
for(const a of [66000,70000,100000])assert.equal(t.assess(a,4,6,true),0);

const h=new TrialHistory(true);
for(const line of ['flushed 2 10 20','renewed 2 2200 1300','finalRead 2 30 2300'])h.line(line,'helper');
assert.equal(h.summary().invalid,0);assert.equal(h.rows.get(2).flushedTick,20);
for(const line of ['flushed 3 10 5','renewed 2 4400 3100','renewed 4 4500 700','finalRead 3 40 2500'])h.line(line,'helper');
assert.equal(h.summary().invalid,4);
assert.deepEqual(h.finalRead,[2,30,2300]);assert.deepEqual(h.renewals,[[2,2200,1300]]);

// Paint callbacks use a generated strip. No desktop pixel access.
let cb,id=2,hidden=false;
const canvas={width:2560,height:1440,dataset:{frame:'2',posted:String(Date.now()),received:String(Date.now())},
  isConnected:true,closest:()=>hidden,getContext:()=>({getImageData:(_x,_y,w,h)=>{
    const data=new Uint8ClampedArray(w*h*4);
    const code=(165<<24)|(id<<16)|((255-id)<<8)|90;
    if(w===1024&&id)for(let j=0;j<32;j++)if(code>>>31-j&1)
      for(const d of [-5,0,5]){
        const off=((5+d)*1024+16+32*j+d)*4;
        data.fill(255,off,off+3);
      }
    return {data};
  }})};
globalThis.window={};
globalThis.document={querySelector:()=>canvas};
globalThis.MutationObserver=class{constructor(fn){cb=fn}observe(){}disconnect(){cb=null}};
try{
  const mask=Buffer.alloc(7680).toString('base64');
  observe({mask});
  assert(!window.passportLabProgress().visible);
  cb();assert.deepEqual(window.passportLabProgress(),{last:2,serial:2,visible:true});
  hidden=true;assert(!window.passportLabProgress().visible);hidden=false;
  for(const v of [0,1,3]){
    canvas.dataset.frame=String(Number(canvas.dataset.frame)+1);
    id=v;cb();assert.equal(window.passportLabProgress().visible,id===3);
  }
  const {marks,paints,omitted,quality}=window.finishPassportChart();
  assert.deepEqual(marks.map(r=>r.id),[2,3]);assert.deepEqual(paints.map(r=>r[0]),[2,3,4,5]);
  assert(omitted===0&&quality.unreadable===1&&quality.backwards===1&&!cb&&!window.passportLabProgress);
  observe(mask);cb();assert(!('paints' in window.finishPassportChart()));
}finally{delete globalThis.window;delete globalThis.document;delete globalThis.MutationObserver;}

// Check clipped per-shape bounds against the original aggregate.
const sub=(n,f,s,p)=>({enterUs:n,lockedUs:n,admittedUs:n,doneUs:n+1000,mvsUs:900,rawUs:0,
  fullRects:f,smallRects:s,partialRects:p,quantRects:0,rawRects:0});
const timeline={1:sub(0,1,0,0),2:sub(1000,0,0,1),3:sub(2000,1,1,0),4:sub(3000,1,0,1),
  5:{enterUs:4000,begin:4,received:4,input:4,start:4,done:5,prior:4}};
const {shapes,...plain}=priorSplit(timeline,5,.25,true);
assert.deepEqual(plain,priorSplit(timeline,5,.25));
assert.deepEqual(shapes,{large:[650,750],partial:[900,900],small:[900,900],other:[900,900]});
for(const [i,k] of ['mvsMinUs','mvsMaxUs'].entries())
  assert.equal(plain[k],Object.values(shapes).reduce((a,p)=>a+p[i],0));
assert.equal(priorSplit(timeline,5,5,true),null);

// Compare the piecewise bound to exhaustive integer windows, including
// samples with no large work, zero-length windows, and both cut endpoints.
let tested=0;
for(let mask=0;mask<16;mask++){
  const parts=[0,1,2,3].map(i=>({start:3*i,end:3*i+3,kind:mask>>i&1}));
  const work=parts.flatMap(p=>Array(3).fill(p.kind));
  for(let lo=0;lo<=6;lo++)for(let hi=lo;hi<=7;hi++)for(let offset=0;offset<=5;offset++){
    const values=[];
    for(let x=0;x<=offset;x++)for(let l=lo;l<=hi;l++)
      values.push(work.slice(x,x+l).reduce((a,v)=>a+v,0));
    assert.deepEqual(range(parts,lo,hi,offset,1),[Math.min(...values),Math.max(...values)]);
    tested++;
  }
}
const {base,q}=await analyze();
assert.deepEqual([base.summary.timely,q.summary.timely],[0,1]);
assert.deepEqual([base.summary.medianMs,q.summary.medianMs],[427.3,218.1]);
assert.deepEqual(q.summary.large,[442.694,532.537]);
assert.deepEqual(q.summary.partial,[370.298,460.112]);
assert.deepEqual(q.rows[6].prior,[246.254,246.272]);
assert.deepEqual(q.summary.ifLargeFree,[1,3]);
assert.deepEqual(q.summary.ifPartialFree,[1,2]);
assert.deepEqual(q.summary.ifHalf,[2,2]);
assert.deepEqual(q.summary.ifQuarter,[5,5]);
console.log(JSON.stringify({base:base.summary,q:q.summary}));
console.log('offline='+(runs.length+repeat.length)+' loops='+waits.length+' bounds='+bounds.join('/')+' windows='+tested+' verified');
