import assert from 'node:assert/strict';
import {mixedCases} from './mix-89-2.mjs';

// Only the fixture knows when motion ends. No deadlines or future sequence
// numbers are communicated to the receiver. Each stop is followed by enough
// silence for independent pixel comparison before a one-pixel edit.
export function readyCases(d,first){
  assert(first===10||first===44);
  const source=mixedCases(d),events=[[0,0]],runs=[];
  const cases=[[44,37],[10,21],[44,36],[10,11],[44,33],[44,37]];
  const schedule=cases.map(([id,n],i)=>[id,n,!!(i%2)]);
  schedule.push(...schedule.map(([id,n,t])=>[id,n,!t]).reverse());
  if(first===10)schedule.unshift(...schedule.splice(1,6));
  assert.equal(schedule[0][0],first);
  for(const [id,n,tiny] of schedule){
    const g=source.runs.find(g=>g.paced&&g.id===id);
    const begin=events.length,due=1000000+runs.length*1650000;
    assert(n<=g.end-g.begin);
    for(const [k,t] of source.events.slice(g.begin,g.begin+n)){
      events.push([k,due+t-source.events[g.begin][1]]);
    }
    if(tiny){
      const tail=events.at(-1)[1];
      events.push([15,tail+100],[16,tail+200]);
    }
    const end=events.length;
    events.push([14,due+1100000]);
    runs.push({id,n,tiny,begin,end,idle:events.length});
  }
  return {events,runs};
}

export function expectedBytes(kind,sizes){
  return kind===14?44:kind>=15?84:sizes[kind]+68;
}

// Read back only generated frames in the disposable app. Compare the whole
// canvas and, independently, all pixels except the first sequence pixel.
export async function inspectReady(canvas,runs,check){
  const hashes=[],bodies=[],edits=[];
  for(const g of runs){
    const pair=[];
    for(const id of [g.end,g.idle]){
      await check(id);
      const result=await canvas.evaluate(async (el,{id,end,tiny})=>{
        if(el.width!==2560||el.height!==1440||Number(el.dataset.frame)!==id)throw Error('stop');
        const bytes=el.getContext('2d').getImageData(0,0,el.width,el.height).data;
        const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),
          n=>n.toString(16).padStart(2,'0')).join('');
        try{
          const colors=[255,id&255,0,255];
          if(tiny)colors.push(17,(end-1)&255,76,255,17,end&255,76,255);
          if(!colors.every((v,i)=>bytes[i]===v))throw Error('edit mismatch at '+id);
          return [await digest(bytes),await digest(bytes.subarray(4)),colors.length/4];
        }finally{bytes.fill(0);}
      },{id,end:g.end,tiny:g.tiny});
      hashes.push(result[0]);pair.push(result[1]);edits.push(result[2]);
    }
    assert.equal(pair[0],pair[1],'idle update changed surrounding pixels');
    bodies.push(...pair);
  }
  return {hashes,bodies,edits};
}
