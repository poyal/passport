// Recreate class order and output boundaries from the two Q extremes.
// No captured frame or timing of individual network arrivals is available.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const d=JSON.parse(await readFile(new URL('./live-88-17.json',import.meta.url)))[2];
export const order=[0,50,90,90,50,0,50,0,90,90,0,50];
export function windowFor(marker){
  assert([28,44].includes(marker));
  const target=d.rows.find(r=>r.id===marker);
  const stop=d.creditRows.findIndex(x=>x[0]===target.credit[0]);
  const start=d.creditRows[stop-12][0];
  const groups=d.creditRows.slice(stop-11,stop+1).map(x=>[x[0]-start,x[9]]);
  const classify=([a,b,c,e,f,g])=>{
    assert(a+c===1&&e+f+g===0&&b===0);
    return c?'P':'L';
  };
  let offset=start-1;
  while(offset>0&&d.shapeRows[offset][2])offset--;
  const prefix=d.shapeRows.slice(offset,start).map(classify);
  assert(prefix[0]==='L');
  const seq=d.shapeRows.slice(start,target.credit[0]).map(classify);
  let prev=0;
  for(const [id,cost] of groups){
    assert.equal(d.shapeRows.slice(start+prev,start+id).reduce((s,r)=>s+r[6],0),cost);
    prev=id;
  }
  // For transitions inside this 12-output window, ui is grant - prior
  // output and [11] is grant - first input. This measures arrival only.
  const leads=d.creditRows.slice(stop-10,stop+1).map(r=>r[11]-r[2]);
  assert(leads.length===11&&leads.every(Number.isSafeInteger));
  return {marker,offset,start,prefix,seq,groups,leads};
}
// Prospective replay only. Archived costs are an offline label. They
// cannot enforce a latency limit or predict future input in a live viewer.
export function schedule(groups,capMs){
  const stops=[];
  for(let i=0;i<groups.length;i++){
    if(i+1<groups.length&&groups[i][1]+groups[i+1][1]<=capMs*1000)i++;
    stops.push(groups[i][0]);
  }
  return stops;
}
