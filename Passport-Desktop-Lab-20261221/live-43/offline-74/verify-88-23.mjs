// Recheck all output boundaries and the first appearance of each square.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {windowFor} from './bursts-88-19.mjs';
import {attribute,stats} from './latency-88-23.mjs';
const read=async name=>JSON.parse(await readFile(new URL(name+'.json',import.meta.url)));
const refs=new Map((await read('warm-88-22'))[0].cases.map(c=>[c.marker,c.checks[0]]));
const ms=v=>Number((v/1000).toFixed(2));
const q=a=>[median(a),pct95(a)].map(ms);
function check(c,slot,hidden,observed,post=false){
  const s=windowFor(c.marker),prefix=s.prefix.length;
  assert.equal(prefix,c.prefix);
  assert.deepEqual(c.inputs.map(i=>i[6]?'L':'P'),s.prefix.concat(s.seq));
  assert.deepEqual(c.checks,Array(3).fill(refs.get(c.marker)));
  if(post)assert(c.early>0&&c.early<c.outputs.length);
  else assert.equal(c.early,0);
  assert.equal(c.outputs.length,c.paints.length);
  assert.equal(c.transfer.length,c.paints.length);
  const rows=attribute(c),mid=prefix+Math.floor(s.seq.length/2);
  if(hidden){
    assert(c.background>=prefix&&c.background<c.inputs.length);
    assert(c.outputs.every(o=>o[10]<c.inputs[mid][0]||o[10]>=c.inputs.at(-1)[4]));
  }else assert.equal(c.background,null);
  const marks=[],frames=[];
  for(const [j,out] of c.outputs.entries()){
    const [id,prior,,,,,,packed,,done]=out;
    if(j)assert(out[10]>=c.transfer[j-1][16]);
    const p=c.paints[j],f=c.transfer[j];
    assert(p.length===(observed?6:4)&&p.every(n=>Number.isSafeInteger(n)&&n>=0));
    assert([0,1].includes(p[3])&&(id<=prefix||hidden||!p[3]));
    assert(f.length===18&&f.every(n=>Number.isSafeInteger(n)&&n>=0));
    const [size,kind,parts,reads,wait,copy,,,,,,first,header,start,body,post,end,ack]=f;
    assert(size<=14745600&&kind<=4&&parts===0);
    if(slot)assert(reads===0&&wait===0);
    else if(size>=1048576)assert(reads>0);
    const order=[packed,first,header,start,body,done,post,end,ack];
    assert(order.every((n,k)=>!k||n>=order[k-1]-(k===1?1:0)));
    assert(wait+copy<=done-start&&f[7]===0&&f[8]===0);
    if(id<=prefix)continue;
    frames.push({pipe:done-packed,ipc:ack-done,total:ack-packed,latest:ack-c.inputs[id-1][0],size});
    for(const [n] of s.groups){
      const k=n+prefix;
      if(k<=prior||k>id)continue;
      marks.push({key:[c.marker,k],age:ack-c.inputs[k-1][0],hidden:!!p[3],background:hidden&&k>mid,
        last:k===c.inputs.length});
    }
  }
  assert.equal(marks.length,12);
  assert.equal(rows.reduce((s,r)=>s+r.late,0),marks.filter(m=>m.age>150000).length);
  return {rows,marks,frames};
}
function report(data){
  const a=data.flatMap(x=>x.marks),f=data.flatMap(x=>x.frames),r=data.flatMap(x=>x.rows);
  const delays=a.filter(m=>!m.hidden&&!m.background).map(m=>m.age);
  const late=r.filter(x=>x.late);
  return {marks:a.length,hidden:a.filter(m=>m.hidden).length,background:a.filter(m=>m.background).length,
    visible:delays.length,age:q(delays),within:delays.filter(n=>n<=150000).length,
    final:q(a.filter(m=>m.last).map(m=>m.age)),outputs:f.length,pipe:q(f.map(x=>x.pipe)),ipc:q(f.map(x=>x.ipc)),
    total:q(f.map(x=>x.total)),latest:q(f.map(x=>x.latest)),MiB:Math.round(sum(f.map(x=>x.size))/1048576),
    late:late.length?stats(late):null};
}
const trials=await read('slot-88-23');
const order=[[28,1],[28,0],[44,0],[44,1],[28,0],[28,1],[44,1],[44,0],
 [44,0],[44,1],[28,1],[28,0],[44,1],[44,0],[28,0],[28,1]];
assert.equal(trials.length,order.length);
const groups=new Map(),pairs=[];
for(const [i,t] of trials.entries()){
  const [first,mapped]=order[i],hidden=i>=8&&i<12,observed=i<12;
  assert.deepEqual([t.started,t.ended,t.delivered+t.merged,t.mode,t.strip,t.option,t.split,!!t.rgb,!!t.mapped,t.cases.map(c=>c.marker)],
    [2,2,209,hidden?'switch':'steady',observed?'warm':'skip','normal',0,false,!!mapped,[first,72-first]]);
  assert.equal(t.delivered,sum(t.cases.map(c=>c.outputs.length)));
  if(observed)assert(t.warm.length===2&&t.warm.every(a=>a.length===2&&a.every(n=>Number.isSafeInteger(n)&&n>=0)));
  const results=t.cases.map(c=>check(c,!!mapped,hidden,observed));
  const key=[t.mode,t.strip,mapped?'slot':'pipe'].join('-');
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(...results);
  if(i<8)(pairs[Math.floor(i/2)]??=[])[mapped]=results.flatMap(x=>x.marks);
}
for(const [label,data] of groups)console.log(label,JSON.stringify(report(data)));
const diffs=pairs.flatMap(([a,b])=>{
  assert.deepEqual(a.map(x=>x.key),b.map(x=>x.key));
  console.log('matched',q(a.map(m=>m.age)),q(b.map(m=>m.age)),a.filter(m=>m.age<=150000).length,b.filter(m=>m.age<=150000).length);
  return b.map((x,i)=>x.age-a[i].age);
});
assert.equal(diffs.length,96);
console.log('paired',q(diffs),'faster',diffs.filter(n=>n<0).length);
const example=trials[0].cases[0];
for(const change of [c=>c.checks[1]='',c=>c.outputs.pop(),c=>c.paints[1][4]++,c=>c.transfer[0][3]++,
  c=>c.transfer[0][17]=0,c=>c.transfer.pop(),c=>c.early++,c=>c.inputs[0][6]^=1]){
  const c=structuredClone(example);
  change(c);assert.throws(()=>check(c,true,false,true));
}
console.log('runs='+trials.length+' inputs='+trials.length*205+' verifiedMarks='+12*24+' hashes='+trials.length*6+' invalid=8');
const more=await read('post-88-23');
assert.equal(more.length,6);
const byPost=new Map();
for(const [i,t] of more.entries()){
  const hidden=i>=4,post=i!==0&&i!==3,first=[28,28,44,44,44,28][i];
  assert.deepEqual([t.mode,t.strip,t.cases.map(c=>c.marker),!!t.mapped,!!t.postGrant,t.started,t.ended,t.delivered+t.merged],
    [hidden?'switch':'steady','warm',[first,72-first],true,post,2,2,209]);
  assert.equal(t.delivered,sum(t.cases.map(c=>c.outputs.length)));
  const key=t.mode+(post?'-post':'-normal');
  if(!byPost.has(key))byPost.set(key,[]);
  byPost.get(key).push(...t.cases.map(c=>check(c,true,hidden,true,post)));
}
for(const [key,data] of byPost)console.log(key,JSON.stringify(report(data)));
const proof=await read('integrity-88-23');
assert.deepEqual([proof.rejected,proof.cycles,proof.active,proof.tabs.length,proof.fixtures.length],[335,32,0,2,2]);
for(const [i,t] of proof.tabs.entries()){
  const n=i?24:8;
  assert.deepEqual([t.started,t.ended,t.delivered,t.merged,t.peak,t.checks,t.cycles,t.mode],
    [n,n,6*n,0,4,6*n,n/4,'partial']);
  assert.deepEqual([t.failedStreams,t.survivors,t.paint.blank,t.paint.resizes],[i?0:2,i?0:4,0,0]);
  assert(t.paint.frames>0&&t.privateKiB.at(-1)[4]===0);
  if(i)assert.equal(t.slotCycles,t.cycles);
}
for(const [i,t] of proof.fixtures.entries()){
  assert.deepEqual([t.live,t.delivered,t.ended,t.helpers,t.alive],[false,72,1,0,0]);
  assert.deepEqual([t.watch.reads,t.watch.deltas,t.watch.enables],[72,71,2]);
  assert.deepEqual([t.aligned.missing,t.aligned.alignedBack],[0,0]);
  assert.deepEqual([t.transfer.pipeBytes,t.transfer.mappedBytes??0],i?[0,529184]:[529184,0]);
}
const first=await read('tabs-88-23'),repeat=await read('close-88-23');
for(const [label,rows] of Object.entries({initial:first,...repeat.suites})){
  assert.deepEqual(rows.map(r=>r.wide),[true,false]);
  for(const t of rows){
    assert.deepEqual([t.started,t.ended,t.alive,t.slotsAfterClose,t.rfb.errors,t.peak],[7,7,0,0,0,5]);
    assert.deepEqual([t.switches,t.sshSessions,t.sftpListings,t.fileRevisits,t.crossWindowRejected,
      t.crash,t.reload,t.samples,t.hidden.shown,t.hidden.focused],[36,1,14,12,1,1,1,20,0,0]);
    assert.equal(t.rejected,label==='initial'||label==='race'?3:2);
    if(label==='initial')continue;
    assert.deepEqual([t.limit,t.foreignStop,t.unknownNext,t.closedNext,t.closedStop,t.invalidCommand],
      [1,1,0,Number(label==='race'),0,0]);
    assert.equal(!!t.race,['race','fix'].includes(label));
  }
}
assert.deepEqual(Object.keys(repeat.suites),['why','race','fix','regular']);
assert.equal(repeat.previews.length,2);
for(const p of repeat.previews)assert.deepEqual([p.live,p.ended,p.helpers,p.alive,p.delivered],[false,1,0,0,72]);
console.log('totalRuns=22 inputs=4510 verifiedMarks=432 hashes=132 fourTabChecks=192 fixtureFrames=288 tabSuites=10');
