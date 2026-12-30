// Offline verification of the two window trials. No device access.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sum,median,pct95,phase} from '../offline-61/replay.mjs';
import {verifyDelivery} from './verify-live-89-9.mjs';
const read=file=>JSON.parse(readFileSync(new URL(file,import.meta.url)));
const motion=d=>d.rows.filter(r=>phase(r.id)==='sustained');
const q=a=>[median(a),pct95(a),Math.max(...a)].map(x=>Number(x.toFixed(2)));
function verify(run,index){
  const {arm,...d}=run;
  assert.equal(d.round,index+1);
  assert.equal(arm,['prefix','slim'][index]);
  assert.equal(d.windowMode,Number(arm==='prefix'));
  assert.equal(d.focusable,1);
  const report=verifyDelivery(d,false);
  assert.equal(d.tileRows.length,d.history.last);
  let refined=0,reused=0;
  for(const [i,row] of d.tileRows.entries()){
    assert(row.length===2&&row.every(n=>Number.isSafeInteger(n)&&n>=0));
    const [n,hits]=row;
    assert(hits<=n&&n<=640*360);
    assert(!n||d.shapeRows[i][2]===1);
    if(!d.windowMode)assert.equal(hits,0);
    refined+=n;reused+=hits;
  }
  assert(refined>0);
  const moving=motion(d);
  const slow=moving.toSorted((a,b)=>b.ms-a.ms)[0];
  const {timing:t,joined:j,priorSplit:p}=slow;
  const partialUs=sum(d.shapeRows.map(r=>r[2]?r[6]:0));
  return {arm,inputs:report.inputs,outputs:report.outputs,all:report.all,still:report.still,
    motion:report.motion,stages:q(moving.map(r=>r.joined.toCanvas)),
    refined,reused,partialUs,usPerRefined:+(partialUs/refined).toFixed(4),
    worst:{id:slow.id,ms:slow.ms,parts:[t.toHeader,t.assembly,j.toDecoder,t.decode,t.ready,j.toCanvas],
      previous:p&&{overlap:p.mvsMinUs,breakdown:p.shapes}}};
}
const fixture=read('window-89-18.json');
assert.equal(fixture.length,2);
for(const [mode,f] of fixture.entries()){
  assert.equal(f.mode,mode);assert.equal(f.frames,72);assert.equal(f.draws,72);
  assert.deepEqual(f.summary,{live:false,delivered:72,ended:1,helpers:0,alive:0});
  assert.deepEqual(f.tiles,[[0,0],...Array(71).fill([1,0])]);
  assert.match(f.hash,/^[0-9a-f]{64}$/);
  assert.equal(f.hash,fixture[0].hash);
}
const data=[1,2].map(i=>read('live-89-18-'+i+'.json'));
const results=data.map(verify);
for(const [i,r] of results.entries()){
  console.log('connection',JSON.stringify(r));
  console.log('screening',r.arm,r.motion[1]<24?'insufficient samples':
    r.motion[0]>=23&&r.motion[3]<=150?'pass':'fail');
  assert.equal(data[i].tileRows.length,r.inputs);
}
const [a,b]=data.map(motion);
const changes=b.map((r,i)=>{
  assert.equal(r.id,a[i].id);return r.ms-a[i].ms;
});
console.log('same marker, second minus first',JSON.stringify({faster:changes.filter(x=>x<0).length,
  medianChange:+median(changes).toFixed(2),id44:changes[a.findIndex(r=>r.id===44)]}));
const edits=[
  d=>d.tileRows.pop(),d=>d.tileRows[0]=[1,0],d=>d.tileRows[1]=[0,1],d=>d.windowMode=0,
  d=>d.arm='slim',d=>d.focusable=0,d=>d.inputSizes[1]++,d=>d.handoffRows[1][3]++,
  d=>d.rows[0].glyph.diff++,d=>d.history.invalid++,d=>d.preview.alive++,d=>d.round++
];
for(const edit of edits){
  const d=structuredClone(data[0]);edit(d);
  assert.throws(()=>verify(d,0),assert.AssertionError);
}
console.log('rejected',edits.length);
