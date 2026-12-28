// Offline numeric checks. No endpoint, authentication or display required.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {windowFor} from './bursts-88-19.mjs';
import {analyzeCase} from './queue-88-20.mjs';
const read=async f=>JSON.parse(await readFile(new URL('./'+f+'.json',import.meta.url)));
const reference=await read('bursts-88-19');
const trials=[...await read('slices-88-21'),...await read('opaque-88-21')];
const fixed=await read('fixed-88-21');
const method=t=>t.reuse?'reuse':t.rgb?'rgb':t.split?String(t.split):'plain';
const ms=v=>Number((v/1000).toFixed(2));
const quant=values=>[median(values),pct95(values)].map(ms);
const ordered=a=>a.every((v,i)=>Number.isSafeInteger(v)&&v>=0&&(!i||v>=a[i-1]));
function checkBytes(size,original,rgb,codec,parts,step){
  assert(size>=0&&size<=original&&original<=14745600&&codec>=0&&codec<=4);
  assert(rgb===0||rgb===1);
  if(rgb){
    const mask=4*size-3*original;
    assert(original>=1048576&&mask>=0&&mask<=115200&&mask%4===0);
    assert([2,4].includes(codec)?mask>0:mask===0);
    assert((original-mask)%16===0&&(size-mask)%12===0);
  }else assert.equal(size,original);
  assert.equal(parts,step&&size>=1048576?Math.ceil(size/(step*1024))-1:0);
}
function moving(t){
  assert.deepEqual([t.option,t.cases.length,t.started,t.ended,t.delivered+t.merged],['normal',2,2,2,209]);
  assert.deepEqual(t.cases.map(c=>c.marker).sort(),[28,44]);
  assert.equal(sum(t.cases.map(c=>c.outputs.length)),t.delivered);
  return t.cases.flatMap(c=>{
    const {prefix,seq}=windowFor(c.marker);
    assert.equal(c.prefix,prefix.length);
    assert.deepEqual(c.inputs.map(i=>i[6]?'L':'P'),prefix.concat(seq));
    const hash=reference.find(r=>r.marker===c.marker&&r.cap===0).out.at(-1)[3];
    assert.deepEqual(c.checks,[hash,hash,hash]);
    assert.equal(c.early,0);
    if(t.mode==='switch'){
      const mid=c.prefix+Math.floor(seq.length/2);
      const from=c.inputs[mid][0],until=c.inputs.at(-1)[4];
      assert(until>from&&c.background>=c.prefix&&c.background<c.inputs.length);
      assert(c.outputs.every(o=>o[10]<from||o[10]>=until));
    }else assert(t.mode==='steady'&&c.background===null);
    analyzeCase(c);
    assert.equal(c.transfer.length,c.outputs.length);
    assert.deepEqual(c.paints.map(p=>p[0]),c.outputs.map(o=>o[0]));
    return c.outputs.flatMap(([n,prior,snap,,,scale,scaled,packed,flush,out],i)=>{
      const r=c.transfer[i];
      assert.equal(r.length,t.reuse?21:t.rgb?20:18);
      assert(r.every(v=>Number.isSafeInteger(v)&&v>=0));
      const [size,codec,parts,reads,wait,copy,own,pieces,join,expand,draw,first,header,start,body,post,end,ack,
        original=size,rgb=0,reused=0]=r;
      checkBytes(size,original,rgb,codec,parts,t.split);
      assert(reused===0||reused===1&&codec===1&&rgb===1&&prior>0);
      assert(ordered([packed,first,header,start,body,out,post,end,ack]));
      assert(wait+copy+pieces<=out-start);
      if(!parts)assert.equal(pieces+join,0);
      if(n<=c.prefix)return [];
      const newest=c.inputs[n-1][0];
      return [{size,original,rgb,reused,reads,wait,copy,own,join,expand,draw,parts,
        first:first-packed,body:out-start,main:out-packed,post:pieces+end-post,
        pack:packed-scaled,prepare:ack-scaled,transfer:ack-packed,
        last:n===c.inputs.length,newest:ack-newest,oldest:ack-c.inputs[prior][0]}];
    });
  });
}
function report(rows){
  const q=k=>quant(rows.map(x=>x[k]));
  const total=k=>sum(rows.map(x=>x[k]));
  return {outputs:rows.length,reused:total('reused'),reduced:total('rgb'),
    savedPct:Number((100*(1-total('size')/total('original'))).toFixed(2)),
    first:q('first'),wait:q('wait'),copy:q('copy'),post:q('post'),join:q('join'),expand:q('expand'),draw:q('draw'),
    main:q('main'),ready:q('transfer'),pack:q('pack'),inclPack:q('prepare'),newest:q('newest'),
    last:quant(rows.filter(x=>x.last).map(x=>x.newest))};
}
const buckets=new Map();
assert.equal(trials.length,24);
for(const t of trials){
  const key=t.mode+'-'+method(t);
  if(!buckets.has(key))buckets.set(key,[]);
  buckets.get(key).push(...moving(t));
}
for(const [k,v] of buckets)console.log(k,JSON.stringify(report(v)));
// In these two sessions the first request preceded the first complete
// input. Keep the negative times. Credits after the first stay ordered.
assert.equal(trials.flatMap(t=>t.cases).filter(c=>c.outputs[0][10]<0).length,2);
const final=await read('confirm-88-21');
assert.deepEqual(final.map(t=>[t.mode,t.cases[0].marker,method(t)]),[
  ['switch',28,'plain'],['switch',28,'rgb'],['switch',44,'rgb'],['switch',44,'plain'],
  ['steady',44,'rgb'],['steady',44,'plain'],['steady',28,'plain'],['steady',28,'rgb']
]);
const groups2=new Map();
for(const r of final){
  const key='repeat-'+r.mode+'-'+method(r);
  if(!groups2.has(key))groups2.set(key,[]);
  const values=moving(r);
  groups2.get(key).push(...values);
  console.log('last',key,r.cases[0].marker,values.filter(x=>x.last).map(x=>ms(x.newest)));
}
for(const [k,v] of groups2)console.log(k,JSON.stringify(report(v)));
// A coalesced update may never have been visible by itself. Measure when
// the canvas first acknowledged its sequence number or a later one.
function coverage(t){
  return t.cases.flatMap(c=>{
    let j=0;
    return c.inputs.slice(c.prefix).map(([at],i)=>{
      const id=c.prefix+i+1;
      while(j<c.outputs.length&&c.outputs[j][0]<id)j++;
      assert(j<c.outputs.length);
      const [last,prior]=c.outputs[j],ack=c.transfer[j][17];
      assert(prior<id&&id<=last&&at<=ack);
      return {key:[c.marker,id],age:ack-at,direct:last===id};
    });
  });
}
function compare(pairs){
  const both=pairs.flatMap(([a,b])=>{
    const plain=method(a)==='plain'?a:b,rgb=plain===a?b:a;
    assert.equal(plain.mode,rgb.mode);
    assert.deepEqual([method(plain),method(rgb)],['plain','rgb']);
    const old=coverage(plain),next=coverage(rgb);
    assert.deepEqual(old.map(r=>r.key),next.map(r=>r.key));
    assert.equal(old.length,205);
    return old.map((r,i)=>[r,next[i]]);
  });
  const shared=both.filter(([a,b])=>a.direct&&b.direct);
  const stats=i=>{
    const ages=both.map(p=>p[i].age);
    return {all:quant(ages),within150:ages.filter(x=>x<=150000).length,
      direct:both.filter(p=>p[i].direct).length,shared:quant(shared.map(p=>p[i].age))};
  };
  console.log('paired',pairs[0][0].mode,JSON.stringify({inputs:both.length,plain:stats(0),rgb:stats(1),
    shared:shared.length,difference:quant(both.map(([a,b])=>b.age-a.age)),
    faster:both.filter(([a,b])=>b.age<a.age).length}));
}
for(const i of [0,4])compare([[final[i],final[i+1]],[final[i+2],final[i+3]]]);
assert.equal(fixed.length,10);
const groups={};
for(const t of fixed){
  assert.deepEqual(t.areas,[0,1,2,3,4,4,3,2,1,1,2,3,4,4,3,2,1,4]);
  assert.equal(t.rows.length,18);
  for(const [i,row] of t.rows.entries()){
    assert(row.length===18&&row.every(v=>Number.isSafeInteger(v)&&v>=0));
    const [size,original,rgb,codec,parts,reads,first,main,ack,wait,copy,post,join,finalPost,expand,draw,pack,total]=row;
    const label=t.areas[i];
    assert.equal(original,[14745600,262144,1048576,4194304,14745600][label]);
    checkBytes(size,original,rgb,codec,parts,t.name==='split'?1024:0);
    assert.equal(rgb,Number(['rgb','reuse'].includes(t.name)&&label!==1));
    assert(ordered([first,main,ack,total])&&wait+copy+post<=main&&main+finalPost<=ack);
    if(!label)continue;
    const key=t.name+'-'+label;
    (groups[key]??=[]).push([ack+pack,main,wait,copy,expand,total]);
  }
}
for(const [key,r] of Object.entries(groups)){
  const q=i=>quant(r.map(a=>a[i]));
  console.log(key,r.length,JSON.stringify([q(0),q(1)[0],q(2)[0],q(3)[0],q(4)[0],q(5)]));
}
const all=[...trials,...final];
console.log('runs='+all.length+' checks='+sum(all.flatMap(t=>t.cases.map(c=>c.checks.length)))+
  ' fixed='+sum(fixed.map(t=>t.rows.length))+' inputs='+sum(all.flatMap(t=>t.cases.map(c=>c.inputs.length-c.prefix))));
