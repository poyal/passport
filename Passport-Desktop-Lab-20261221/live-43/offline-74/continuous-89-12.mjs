// Offline only. Derive the generator from byte counts and a different session's
// tile statistics. No measured time or marker is used to choose a layout.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isAbsolute,basename} from 'node:path';
import {spawnSync} from 'node:child_process';
import {runs} from './continuous-89-11.mjs';
export {runs};
const [d]=JSON.parse(readFileSync(new URL('./live-88-13.json',import.meta.url)));
const donors=d.shapeRows.flatMap(([f,s],i)=>{
  if(!f||s)return [];
  const p=d.pathRows[i],q=d.detailRows[i];
  if(p[0]>80000)return [];
  let cols=Math.min(p[0],640);
  while(p[0]%cols)--cols;
  return [{cols,rows:p[0]/cols,n:p[11],fresh:p[1],copies:q[0],groups:q[3]}];
});
export const profiles=['standard','halfCopies','fewerDct','compact','left','above','spanOnly'];
export const followup=['ordered','orderedLeft','orderedAbove','varied'];
export function plan(index,name,sample=false,src=runs[index].rows){
  assert(profiles.includes(name)||followup.includes(name));
  const window=[];
  let count=0;
  return src.flatMap((r,i)=>{
    if(r.kind!==0)return sample?[]:[{...r,i,spec:[0,0,0,0,0,0]}];
    const n=r.n;
    window.push(n);if(window.length>16)window.shift();
    if(sample&&count++%6)return [];
    const ratio=n<30000?1:Math.max(...window)<160000?0.5:1;
    const candidates=donors.filter(a=>n<30000?a.n<30000:a.n>=30000);
    const t=candidates.reduce((a,b)=>Math.abs(a.n*ratio-n)<=Math.abs(b.n*ratio-n)?a:b);
    const cols=t.cols,rows=Math.max(Math.ceil(4096/cols),Math.round(t.rows*ratio*(name==='compact'?0.8:1)));
    const tiles=cols*rows;
    const coded=Math.min(3*n,tiles-1,Math.max(Math.ceil(n/7),
      tiles-Math.round(t.copies*ratio*(name==='halfCopies'?0.5:1))));
    const copies=tiles-coded;
    const groups=Math.max(1,Math.min(coded,copies,Math.floor(n/24),Math.round(t.groups*ratio)));
    const fresh=Math.min(coded,Math.max(Math.ceil(n/10),Math.round(t.fresh*n/t.n*(name==='fewerDct'?0.7:1))));
    const dir=name==='left'||name==='orderedLeft'?1:name==='above'||name==='orderedAbove'?2:0;
    return [{...r,i,spec:[cols,rows,copies,groups,fresh,dir]}];
  });
}
export function run(exe,index,name,sample,order){
  assert(isAbsolute(exe)&&basename(exe)==='continuous-89-12.exe');
  const input=plan(index,name,sample);
  const body=['1',[input.length,name==='spanOnly'?1:followup.includes(name)?3:2,order,Number(name==='varied')].join(' '),
    ...input.map(r=>[r.kind,r.n,r.mark,...r.spec].join(' '))].join('\n')+'\n';
  const result=spawnSync(exe,[],{input:body,encoding:'utf8',timeout:240000,windowsHide:true});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  const data=JSON.parse(result.stdout);
  assert.equal(data.ns.length,input.length);
  return {index,name,sample,order,...data};
}
if(import.meta.main){
  const [exe,mode,index,profile,order]=process.argv.slice(2);
  if(mode==='pilot'||mode==='extra'){
    for(const [k,name] of (mode==='pilot'?profiles:followup).entries())console.log(JSON.stringify(run(exe,0,name,true,k%2)));
  }else{
    assert(mode==='measure'&&/^[1-4]$/.test(index)&&/^[01]$/.test(order));
    console.log(JSON.stringify(run(exe,Number(index)-1,profile,false,+order)));
  }
}
