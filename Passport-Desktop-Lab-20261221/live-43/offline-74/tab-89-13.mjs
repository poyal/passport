// Same sequence in all three arms. Only the offline helper knows the deadlines.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {plan} from './continuous-89-12.mjs';

export function schedule(order,stress){
  assert(Number.isInteger(order)&&order>=1&&order<=4);
  const rows=plan(order-1,'ordered'),runs=[],events=[[0,0]],sizes=[268460],items=[];
  let start=1250000;
  const clock=stress?'burst':'at';
  for(const [i,r] of rows.entries()){
    if(!r.mark)continue;
    const group=rows.slice(i-74,i+1);
    assert.equal(group.length,75);
    const begin=events.length;
    for(const x of group){
      items.push(x);sizes.push(x.n);
      events.push([[0,1,5][x.kind],start+x[clock]-group[0][clock]]);
    }
    const end=events.length;
    const last=events.at(-1)[1];
    events.push([14,last+1300000]);sizes.push(0);
    runs.push({begin,end,idle:end+1,tiny:false});
    start=last+1750000;
  }
  assert(runs.length===12&&events.length===913&&items.length===900);
  assert(events.at(-1)[1]<90000000);
  return {runs,events,sizes,items};
}
function generate(exe,items,option){
  assert.match(exe,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f0-9]{8}[/\\]bin[/\\]partial-89-13.exe$/);
  const input=items.length+'\n'+items.map(r=>[r.kind,r.n,...r.spec].join(' ')).join('\n')+'\n';
  const result=spawnSync(exe,[option],{input,timeout:150000,windowsHide:true,maxBuffer:62000000});
  if(result.error)throw result.error;
  assert.equal(result.status,0,String(result.stderr));
  return result.stdout;
}
export function materializeTab(root,{items,events,sizes}){
  const out=generate(resolve(root,'bin/partial-89-13.exe'),items,'--emit');
  let pos=0;
  const read=()=>{const v=out.readUInt32LE(pos);pos+=4;return v;};
  const images=[],dimensions=[];
  for(const [i,[kind]] of events.entries()){
    if(kind===14){images.push(Buffer.alloc(0));dimensions.push([0,0]);continue;}
    const w=read(),h=read(),n=read();
    assert(w>0&&h>0&&w%8===0&&h%8===0&&w<=5120&&h<=2880);
    assert(n===sizes[i]&&pos+n<=out.length&&out[pos]===Number(kind===5));
    if(kind!==5)assert.equal(w*h<512*512,kind===1);
    images.push(out.subarray(pos,pos+n));dimensions.push([w,h]);pos+=n;
  }
  assert.equal(pos,out.length);
  return {images,dimensions};
}
export function verifyDecoder(order,data){
  const {items}=schedule(order,false);
  assert.equal(data.length,items.length);
  for(const [i,r] of items.entries()){
    const a=data[i];
    assert(a.length===5&&a.every(Number.isSafeInteger));
    assert.deepEqual(a.slice(0,3),[i+1,r.kind,r.n]);
    assert(a[3]>0&&a[4]>0);
  }
}
if(import.meta.main){
  const [exe,which,mode='--check']=process.argv.slice(2),order=Number(which);
  assert(['--check','--stages','--rapid','--prefix'].includes(mode));
  const {items}=schedule(order,false);
  const data=String(generate(exe,items,mode)).trim().split(/\r?\n/).map(s=>s.split(' ').map(Number));
  verifyDecoder(order,data);
  console.log(JSON.stringify(data));
}
