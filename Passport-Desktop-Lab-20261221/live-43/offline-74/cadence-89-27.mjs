// The measured shapes are counts and lengths. Generate every synthetic
// prediction chain in its new order. Never permute dependent MVS bytes.
import assert from 'node:assert/strict';
import {measuredRows} from './tab-89-13.mjs';
import {sum,pct95} from '../offline-61/replay.mjs';

export function cadence(order,pattern){
  assert([1,2].includes(order)&&/^(?:[rs][0369]|continuous)$/.test(pattern));
  const continuous=pattern==='continuous';
  const shift=continuous?0:Number(pattern[1]);
  const rows=measuredRows(order);
  const items=[],events=[[0,0]],sizes=[268460],runs=[];
  let start=1250000+(pattern.startsWith('s')?350000:0);
  for(let k=0;k<12;k++){
    const index=(k+shift)%12;
    const group=rows.slice(index*75,(index+1)*75);
    const begin=events.length;
    assert.equal(group.length,75);
    assert(group.every(t=>t.marker===group[0].marker));
    for(const [i,t] of group.entries()){
      const due=continuous?start+Math.round((events.length-1)*1e6/146):start+Math.round(i*1e6/144);
      events.push([[0,1,5][t.kind],due]);sizes.push(t.n);items.push(t);
    }
    const end=events.length,last=events.at(-1)[1];
    const idle=continuous&&k<11?start+Math.round((end-1)*1e6/146):last+1300000;
    events.push([14,idle]);sizes.push(0);
    if(!continuous||k===11)runs.push({begin:continuous?1:begin,end,idle:end+1,tiny:false});
    if(!continuous)start=last+1750000;
  }
  assert(events.length===913&&items.length===900&&sizes.length===events.length);
  return {items,events,sizes,runs,pattern,order};
}

export function evidence(plan,rows,inspection,report){
  const {order,pattern,items,events,runs}=plan;
  assert.equal(rows.length,913);
  assert.equal(report.last,913);
  const {hashes,bodies}=inspection;
  assert.equal(hashes.length,2*runs.length);
  const groups=runs.map(({begin,end,idle},i)=>{
    const scheduled=events[end-1][1],initial=events[begin][1];
    const r=rows[end-1],prior=rows[begin];
    const span=rows.slice(begin,end);
    const outputs=span.filter(t=>t[10]);
    assert(outputs.length>0&&outputs.at(-1)===r);
    assert(r[10]&&r[11]>=r[10]&&rows[idle-1][11]>r[11]);
    assert.equal(bodies[2*i],bodies[2*i+1]);
    const times=outputs.map(t=>t[11]);
    const gaps=times.slice(1).map((v,i)=>v-times[i]);
    const stage=[scheduled,r[0],r[3],r[5],r[7],r[8],r[10],r[11]];
    // The child can consume a packet before the writer returns from Flush.
    const split=stage.slice(1).map((v,i)=>v-stage[i]);
    const count=end-begin;
    return {id:items[(end/76)*75-1].marker,count,first:prior[0]-initial,
      span:scheduled-initial,lag:r[11]-scheduled,split,
      shown:outputs.length,gap95:pct95(gaps),gapMax:gaps.length?Math.max(...gaps):null,
      decode:sum(span.map(t=>t[9])),bytes:sum(plan.sizes.slice(begin,end)),
      hash:hashes[2*i],body:bodies[2*i]};
  });
  return {order,pattern,groups,displayed:rows.filter(r=>r[10]).length,
    inputs:report.last,bytes:sum(plan.sizes),end:hashes.at(-1)};
}
