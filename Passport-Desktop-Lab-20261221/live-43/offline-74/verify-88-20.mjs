// Validate immutable numeric traces and compare final hashes to 88-19.
// No app, device, external process or network access needed.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {depth,overlap,analyzeCase,stats} from './queue-88-20.mjs';
import {windowFor} from './bursts-88-19.mjs';
import {median,pct95,sum} from '../offline-61/replay.mjs';
const read=async name=>JSON.parse(await readFile(new URL(name+'.json',import.meta.url)));
const reference=await read('bursts-88-19');
const main=await read('queue-88-20');
function verify(trial){
  const {mode,started,ended,delivered,merged,cases,option}=trial;
  assert.deepEqual([started,ended,cases.length,delivered+merged],[2,2,2,209]);
  assert.equal(delivered,sum(cases.map(c=>c.outputs.length)));
  assert.deepEqual(cases.map(c=>c.marker).sort(),[28,44]);
  assert(['steady','switch'].includes(mode));
  for(const c of cases){
    const {prefix,seq}=windowFor(c.marker);
    assert.equal(c.prefix,prefix.length);
    assert.deepEqual(c.inputs.map(i=>i[6]?'L':'P'),prefix.concat(seq));
    const hash=reference.find(r=>r.marker===c.marker&&r.cap===0).out.at(-1)[3];
    assert.deepEqual(c.checks,[hash,hash,hash]);
    if(mode==='steady')assert.equal(c.background,null);
    else assert(c.outputs.some(o=>o[0]===c.background)&&c.background<c.inputs.length);
    if(option){
      assert.deepEqual(c.paints.map(a=>a[0]),c.outputs.map(a=>a[0]));
      assert(c.paints.every(a=>a.length===4&&a.every(v=>Number.isSafeInteger(v)&&v>=0)&&a[3]<=1));
      assert(option==='ahead'?c.early>0&&c.early<=c.outputs.length:option==='normal'&&c.early===0);
    }
    analyzeCase(c);
  }
}
assert.deepEqual(main.map(r=>r.cases[0].marker),[28,44,28,44,44,28,44,28]);
assert.deepEqual(main.map(r=>r.mode[1]).join(''),'twwttwwt');
for(const r of main)verify(r);
const take=(a,mode,option)=>a.filter(r=>r.mode===mode&&r.option===option).flatMap(r=>r.cases);
for(const mode of ['steady','switch']){
  const s=stats(take(main,mode));
  assert.equal(s.inputs,820);assert.equal(s.peak,2);
  if(mode==='steady')assert.deepEqual([s.early,s.active,s.transitions],[87,87,87]);
  console.log(mode,JSON.stringify(s));
}
// Exhaustive tiny timelines. The lower and upper bounds match every
// placement of MVS work, including disjoint spans within a serial submit.
let count=0;
for(let duration=0;duration<=8;duration++)for(let m=0;m<=duration;m++)
  for(let lo=0;lo<=duration;lo++)for(let hi=lo;hi<=duration;hi++){
    const got=overlap([[0,0,0,0,duration,m]],lo,hi);
    const possible=[];
    for(let mask=0;mask<2**duration;mask++){
      const bits=Array.from({length:duration},(_,n)=>(mask>>n)&1);
      if(sum(bits)===m)possible.push(sum(bits.slice(lo,hi)));
    }
    assert.deepEqual([got.min,got.max],[Math.min(...possible),Math.max(...possible)]);count++;
  }
assert.deepEqual(depth([[0,0,0,0],[2,2,3,4],[3,4,4,5],[4,6,6,7]]),[2,3]);
assert.deepEqual(depth([[0,0,0,4],[4,4,4,5]]),[1,4]);
assert.deepEqual(depth([]),[0,0]);
const probe=main[0].cases[0];
for(const mutate of [
  c=>{c.inputs[1][3]=-1},c=>{c.inputs[2][1]=c.inputs[1][4]-1},
  c=>{c.inputs[2][5]=1e9},c=>{c.outputs[1][1]=0},c=>{c.outputs[1][9]=0},
  c=>{c.outputs[1][2]=0},c=>{c.outputs.pop()},c=>{c.inputs[2][4]=NaN}
]){
  const c=structuredClone(probe);mutate(c);assert.throws(()=>analyzeCase(c));
}
console.log('checked='+count+' malformed=8');

// Hold tab order and input traces constant within each adjacent pair.
// The summed durations exclude main output -> IPC post. Neither origin
// uses a wall-clock subtraction across machines.
const pairs=await read('paint-88-20');
for(const r of pairs)verify(r);
assert.equal(pairs.length,8);
for(let i=0;i<pairs.length;i+=2){
  const [x,y]=pairs.slice(i,i+2);
  assert.equal(x.mode,y.mode);
  assert.notEqual(x.option,y.option);
  assert.deepEqual(x.cases.map(c=>c.marker),y.cases.map(c=>c.marker));
}
function delivery(cases){
  const result=stats(cases);
  const frames=cases.flatMap(c=>c.outputs.map(([n,prior,,,,,,,,output],i)=>{
    if(n<=c.prefix)return null;
    const [,ipc,draw,hidden]=c.paints[i],post=ipc+draw;
    return {post,hidden,ipc,draw,n,prior,newest:(output-c.inputs[n-1][0])/1000+post,
      oldest:(output-c.inputs[prior][0])/1000+post,final:n===c.inputs.length};
  }).filter(Boolean));
  const quant=(k,a=frames)=>[median(a.map(f=>f[k])),pct95(a.map(f=>f[k]))].map(v=>Number(v.toFixed(2)));
  const last=frames.filter(f=>f.final);
  assert.equal(last.length,cases.length);
  return {outputs:result.outputs,early:sum(cases.map(c=>c.early)),inBackground:sum(frames.map(r=>r.hidden)),
    wait:result.wait,depth:result.peak,grant:result.nextGrant,post:quant('post'),ipc:quant('ipc'),draw:quant('draw'),
    oldest:quant('oldest'),newest:quant('newest'),final:quant('newest',last),
    individual:cases.map(c=>[c.marker,c.outputs.length,Number(((c.outputs.at(-1)[9]-c.inputs.at(-1)[0])/1000+
      c.paints.at(-1)[1]+c.paints.at(-1)[2]).toFixed(2))])};
}
for(const mode of ['steady','switch'])for(const option of ['normal','ahead']){
  const cases=take(pairs,mode,option);
  assert.equal(cases.length,4);
  console.log(mode,option,JSON.stringify(delivery(cases)));
}
// Only count grants inside a provably hidden interval. The fixture releases
// the second half after hiding the tab, and reselects it after final decode.
// A prior outstanding grant is allowed to finish and update the baseline.
function hidden(cases){
  const extra=[],draws=[];
  for(const c of cases){
    const mid=c.prefix+Math.floor((c.inputs.length-c.prefix)/2);
    const from=c.inputs[mid][0],until=c.inputs.at(-1)[4];
    assert(until>from&&c.background!==null);
    const grants=c.outputs.filter(o=>o[10]>=from&&o[10]<until);
    extra.push(grants.length);
    draws.push(c.paints.filter(p=>p[3]).length);
  }
  return {tabs:cases.length,extra,draws};
}
const previous=hidden(take(pairs,'switch','ahead'));
assert.deepEqual(previous.extra,[1,1,1,1]);
assert.deepEqual(previous.draws,[2,2,2,2]);
const fixed=await read('visibility-88-20');
assert.equal(fixed.length,8);
for(const r of fixed)verify(r);
const after=hidden(take(fixed,'switch','ahead'));
assert.equal(after.tabs,8);
assert(after.extra.every(v=>v===0));
assert(after.draws.every(v=>v<=1));
for(const runs of [fixed,pairs]){
  const ordinary=hidden(take(runs,'switch','normal'));
  assert.equal(ordinary.tabs,4);
  assert(ordinary.extra.every(v=>v===0));
}
assert.equal(take(fixed,'steady','ahead').length,4);
console.log('hidden',JSON.stringify({previous,after}));
const all=[...main,...pairs,...fixed];
const cases=all.flatMap(r=>r.cases);
console.log('runs='+all.length+' tabs='+cases.length+' finalChecks='+sum(cases.map(c=>c.checks.length))+
  ' inputs='+sum(cases.map(c=>c.inputs.length-c.prefix))+' total='+sum(cases.map(c=>c.inputs.length)));
