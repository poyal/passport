import assert from 'node:assert/strict';
import {Assemblies,Baselines,unpackRgb} from './app/compact.ts';
const unit=262144,total=4*unit;
const bytes=(n=unit,f=5)=>new Uint8Array(n).fill(f);
const part=(offset,sequence=1,rgba=bytes())=>({sequence,total,offset,rgba});
const a=new Assemblies();
for(const id of ['a','b','c','d'])a.push(id,part(0));
assert.throws(()=>a.push('e',part(0)));
for(const id of ['b','d','c','a']){
  const fill=id.charCodeAt(0);
  a.push(id,part(unit,1,bytes(unit,fill)));
  a.push(id,part(2*unit,1,bytes(unit,fill+1)));
  const {data}=a.finish(id,1,total,bytes(unit,fill+2));
  assert.deepEqual(data,new Uint8Array(Buffer.concat([bytes(),bytes(unit,fill),bytes(unit,fill+1),bytes(unit,fill+2)])));
}
let invalid=1;
for(const bad of [
  p=>p.sequence=0,p=>p.sequence=2,p=>p.offset=unit+1,p=>p.offset=0,p=>p.offset=3*unit,
  p=>p.total++,p=>p.total=5120*2880*4+1,p=>p.rgba=bytes(unit/2),p=>p.rgba=bytes(2*unit),
  p=>p.offset=NaN,p=>p.total=Infinity,p=>p.rgba=new Uint16Array(unit)
]){
  a.push('x',part(0));
  const p=part(unit);
  bad(p);assert.throws(()=>a.push('x',p));invalid++;
  a.forget('x');
}
assert.throws(()=>a.push('x',part(unit)));invalid++;
for(const action of [()=>a.finish('x',1,total,bytes()),()=>a.finish('x',1,total,bytes(3*unit)),
    ()=>a.finish('x',2,total,bytes()),()=>a.finish('x',1,total+1,bytes())]){
  a.push('x',part(0));assert.throws(action);invalid++;a.forget('x');
}
for(const close of [()=>a.forget('x'),()=>a.clear()]){
  a.push('x',part(0));close();
  assert.throws(()=>a.finish('x',1,total,bytes()));invalid++;
}
for(const n of [unit,unit*2,unit*4]){
  const len=n*5+16,original=bytes(len,7);
  for(let i=0;i<n*5;i+=n)a.push('x',{sequence:7,total:len,offset:i,rgba:original.subarray(i,i+n)});
  assert.deepEqual(a.finish('x',7,len,original.subarray(n*5)).data,original);
}
// A discarded fragment must leave the last displayed baseline intact.
const base=new Baselines();
const old=base.expand('x',1,bytes(total,12),total);
a.push('x',part(0,2));a.forget('x');
assert.equal(base.expand('x',2,bytes(total/128,0),total),old);
assert(old.every(v=>v===12));
console.log('fragments rejected='+invalid+' simultaneous=4 closed=2 lengths=3');
const rgb=new Uint8Array(total*3/4),view=new Uint8Array(total);
const colors=new Uint32Array(view.buffer);
for(let pass=0;pass<64;pass++){
  const ref=pass*colors.length;
  for(let i=0;i<colors.length;i++){
    const v=ref+i;
    rgb[3*i]=v;rgb[3*i+1]=v>>>8;rgb[3*i+2]=v>>>16;
  }
  assert.equal(unpackRgb(rgb,total,false,view),view);
  for(let i=0;i<colors.length;i++)if(colors[i]!==0xff000000+ref+i)throw Error('RGB color');
}
const alpha=new Baselines();
alpha.expand('t',1,view,total);
assert.equal(alpha.destination('t',1,total),view);
for(const id of ['t','other'])for(const kind of [0,1,2,3,4]){
  if(id!=='t'||kind!==1)assert.equal(alpha.destination(id,kind,total),undefined);
}
assert.equal(alpha.destination('t',1,total+8),undefined);
const mask=bytes(2*total/128,170),delta=new Uint8Array(Buffer.concat([mask,rgb]));
const decoded=unpackRgb(delta,total*2,true);
assert.deepEqual(decoded.subarray(0,mask.length),mask);
assert.deepEqual(decoded.subarray(mask.length),view);
const malformed=[
  ()=>unpackRgb(rgb.subarray(1),total,false),()=>unpackRgb(rgb.subarray(12),total,false),
  ()=>unpackRgb(delta,total*2,true,view),()=>unpackRgb(rgb,total,true),
  ()=>unpackRgb(rgb,total,false,bytes(1)),()=>unpackRgb(rgb,total*2,false),
  ()=>unpackRgb(view.subarray(0,rgb.length),total,false,view),
  ()=>unpackRgb(delta,Number.MAX_SAFE_INTEGER,true),()=>unpackRgb(mask,total*2,true)
];
for(const test of malformed)assert.throws(test);
alpha.forget('t');assert.equal(alpha.destination('t',1,total),undefined);
console.log('restoredColors='+colors.length*64+' invalidRgb='+malformed.length);
