// Attribute a late picture once, to its earliest persistent square.
// All times come from a single local clock after alignment in the harness.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {windowFor} from './bursts-88-19.mjs';
import {analyzeCase} from './queue-88-20.mjs';
const ms=v=>Number((v/1000).toFixed(2));
export function attribute(c){
  analyzeCase(c);
  const ids=windowFor(c.marker).groups.map(([n])=>c.prefix+n);
  const rows=[];
  for(const [j,[id,prev,snap,,,,,packed,,out,grant]] of c.outputs.entries()){
    if(id<=c.prefix)continue;
    const p=c.transfer[j],ack=p[17],before=c.transfer[j-1][17];
    assert.equal(c.paints[j][0],id);
    const match=ids.filter(i=>i>prev&&i<=id);
    if(c.paints[j].length===6)assert.equal(c.paints[j][4],ids.filter(i=>i<=id).length);
    if(!match.length)continue;
    const [input,,,,decoded]=c.inputs[match[0]-1];
    const t=[input,decoded,Math.max(decoded,Math.min(before,grant)),Math.max(decoded,grant),
      snap,packed,out,p[15],p[16],ack];
    assert(t.every((v,k)=>Number.isSafeInteger(v)&&(!k||v>=t[k-1]-1)));
    const parts=t.slice(1).map((v,i)=>v-t[i]);
    assert.equal(sum(parts),ack-input);
    rows.push({id,match,age:ack-input,parts,bytes:p[0],late:match.filter(i=>ack-c.inputs[i-1][0]>150000).length});
  }
  assert.deepEqual(rows.flatMap(r=>r.match),ids);
  return rows;
}
export function stats(rows){
  assert(rows.length);
  const avg=fn=>ms(sum(rows.map(fn))/rows.length);
  const parts=rows[0].parts.map((_,i)=>avg(x=>x.parts[i]));
  return {pictures:rows.length,marks:sum(rows.map(r=>r.match.length)),late:sum(rows.map(r=>r.late)),
    age:[median(rows.map(x=>x.age)),pct95(rows.map(x=>x.age))].map(ms),avg:avg(r=>r.age),parts};
}
if(import.meta.main){
const read=async name=>JSON.parse(await readFile(new URL(name+'.json',import.meta.url)));
const data=[...await read('marks-88-22'),...await read('warm-88-22')];
assert.equal(data.length,16);
const all=new Map(),pair=new Map();
for(const t of data){
  const key=[t.mode,t.strip,t.rgb?'rgb':'plain'].join('-');
  if(!all.has(key))all.set(key,[]);
  for(const c of t.cases){
    const rows=attribute(c);
    all.get(key).push(...rows);
    for(const r of rows)for(const i of r.match){
      const k=[t.mode,t.strip,t.cases[0].marker,c.marker,i].join('/');
      if(!pair.has(k))pair.set(k,[]);
      const a=pair.get(k);
      const rgb=+!!t.rgb;
      assert.equal(a[rgb],undefined);
      a[rgb]=r.age-(c.inputs[i-1][0]-c.inputs[r.match[0]-1][0]);
    }
  }
}
assert.equal(pair.size,192);
for(const r of pair.values())assert(r.length===2&&r.every(v=>Number.isFinite(v)&&v>=0));
for(const [k,rows] of all){
  const late=rows.filter(x=>x.late);
  console.log(k,JSON.stringify(stats(rows)),JSON.stringify(stats(late)));
}
console.log('pairs='+pair.size+' pictures='+sum(Array.from(all.values(),r=>r.length)));
}
