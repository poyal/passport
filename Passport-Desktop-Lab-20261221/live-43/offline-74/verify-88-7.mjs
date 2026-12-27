// Offline numeric replay. No network, application or compiler.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,phase,sum} from '../offline-61/replay.mjs';
const read=async name=>JSON.parse(await readFile(new URL(name,import.meta.url),'utf8'));
const [live]=await read('live-88-6.json');
const {profiles,runs,tails,canvas,checks}=await read('single-88-7.json');
const sequence=live.shapeRows.slice(2).map(([a,b,c,q,r])=>{
  assert.equal(a+c,1);assert.equal(q+r,0);
  return c?'partial':b?'small':'large';
});
const observe=live.rows.filter(r=>phase(r.id)==='sustained').map(r=>r.credit[0]-2);
observe.push(sequence.length);
const size=sequence.length;
assert.equal(size,2382);assert.equal(observe.length,13);
const bounds=[];
for(let start=0;start<size;start++){
  if(sequence[start]!=='large')continue;
  const chain=sequence[start+1]==='large';
  let end=start+1;
  if(chain&&start&&sequence[start-1]==='large')continue;
  while(sequence[end]===(chain?'large':'partial'))end++;
  if(!chain&&![10,11].includes(end-start))continue;
  if(observe.some(i=>i>start&&i<end))continue;
  bounds.push([start+1,end]);
}
assert.equal(bounds.length,165);
assert.equal(bounds.filter(([i])=>sequence[i]==='large').length,13);
assert.deepEqual(bounds.toSorted((a,b)=>b[1]-b[0]-a[1]+a[0])[0],[545,562]);
const valid=a=>assert(a.every(v=>Number.isSafeInteger(v)&&v>=0));
const round=v=>Number(v.toFixed(3)),ms=us=>round(us/1000);
const quant=xs=>[median(xs),pct95(xs),Math.max(...xs)].map(ms);
function check(r,tail){
  const n=tail?7:13;
  assert.equal(r.matched,n);
  valid(r.times);valid(r.wall);
  assert.equal(r.wall.length,n);assert.equal(r.times.length,tail?7*18:size);
  let first=0;
  for(let j=0;j<n;j++){
    const end=tail?(j+1)*18:observe[j];
    assert(r.wall[j]>=sum(r.times.slice(first,end)));
    first=end;
  }
  if(!tail){
    assert.deepEqual(r.spans.map(([i,j])=>[i,j]),bounds);
    for(const [i,j,t] of r.spans){
      assert(Number.isSafeInteger(t)&&t>=sum(r.times.slice(i-1,j)));
    }
  }
}
assert.equal(profiles.length,2);
for(const [i,{timer,rows}] of profiles.entries()){
  assert(timer>=0&&timer<1000);assert.equal(rows.length,36);
  for(let k=0;k<3;k++){
    const part=rows.filter(r=>r[0]===k);
    assert.equal(part.length,12);
    for(const row of part){
      valid(row);assert.equal(row.length,8);
      assert.equal(row[2],[184320,230400,24960][k]);
      assert.equal(row[3],Math.ceil(row[2]/61));
      assert(row[6]+row[7]<=row[1]);
    }
    const avg=f=>round(sum(part.map(f))/part.length);
    console.log('profile',i,k,JSON.stringify({timer,totalMs:avg(r=>r[1]/1e6),
      bitsNs:avg(r=>r[4]/r[3]-timer),refNs:avg(r=>r[5]/r[3]-timer),
      waitMs:avg(r=>r[6]/1e6),finishMs:avg(r=>r[7]/1e6)}));
  }
}
for(const label of ['mixed','texture']){
  const rows=runs[label],tail=tails[label];
  assert.deepEqual(rows.map(r=>r.candidate),[false,true,true,false]);
  assert.deepEqual(tail.map(r=>r.candidate),[true,false,false,true]);
  rows.forEach(r=>check(r,false));tail.forEach(r=>check(r,true));
  const group=(list,chain)=>list.flatMap(r=>r.spans.filter(([i])=>(sequence[i]==='large')===chain).map(a=>a[2]));
  for(const candidate of [false,true]){
    const list=rows.filter(r=>r.candidate===candidate);
    const costs=type=>quant(list.flatMap(r=>r.times.filter((_,k)=>sequence[k]===type)));
    const longest=list.map(r=>{
      const [i,j,t]=r.spans.find(([i])=>i===545);
      return [ms(t),ms(sum(r.times.slice(i-1,j)))];
    });
    const warm=tail.filter(r=>r.candidate===candidate).flatMap(r=>r.wall.slice(1));
    console.log(label,candidate,JSON.stringify({large:costs('large'),partial:costs('partial'),small:costs('small'),
      chain:quant(group(list,true)),refinements:quant(group(list,false)),longest,repeat:quant(warm),
      wallMs:list.map(r=>ms(sum(r.wall))),windows:list.map(r=>quant(r.wall))}));
  }
  for(const [a,b] of [[0,1],[3,2]]){
    const pairs=rows[a].spans.map(([i,j,t],n)=>[sequence[i]==='large',rows[b].spans[n][2]<t]);
    console.log('faster',label,a,pairs.filter(([c,v])=>c&&v).length,pairs.filter(([c,v])=>!c&&v).length);
  }
  const copy=structuredClone(rows[0]);
  copy.spans[0][2]=0;assert.throws(()=>check(copy,false));
  assert.throws(()=>check({...rows[0],matched:0},false));
  assert.throws(()=>check({...rows[0],times:[]},false));
}
assert.equal(canvas.compared,canvas.draws*2560*1440*4);
assert.equal(canvas.draws,83);assert.equal(canvas.updates,120);assert.equal(canvas.rejected,12);
assert.deepEqual(checks,[131072,196608,8466,65600,106,16]);
console.log('verified',size*8,'inputs',13*8,'checkpoints',7*8,'tail checkpoints');
