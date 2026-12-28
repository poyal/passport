// Windows-side time overlap from numeric records only. Published data can
// contain later updates. Never treat the last socket publication as arrival.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {phase,sum} from '../offline-61/replay.mjs';
import {deliveries} from './verify-live-88-4.mjs';

function overlaps(d){
  const {progressRows:progress}=d;
  const {out,marked}=deliveries(d);
  assert.equal(progress.length,d.history.last);
  assert.deepEqual(progress.flatMap((a,i)=>a[4]?[i+1]:[]),out.map(r=>r.id));
  for(const [i,a] of progress.entries()){
    const [,end,flushed,input,output]=a;
    assert(a.length===5&&a.every(Number.isSafeInteger));
    assert(end>0&&flushed>=end&&input>=end&&(!output||output>=input));
    if(i)assert(end>=progress[i-1][2]&&input>=progress[i-1][3]);
  }
  return marked.filter(r=>phase(r.marker)==='sustained').map(c=>{
    const r=d.rows.find(r=>r.id===c.marker);
    const {intervalUs:duration,mvsMinUs,mvsMaxUs}=r.priorSplit;
    assert(0<=mvsMinUs&&mvsMinUs<=mvsMaxUs&&mvsMaxUs<=duration);
    const [,end,,input,output]=progress[c.id-1];
    assert(Math.abs(input-end-1000*r.timing.toMain)<1000);
    // ms - paint = floored main output timestamp minus chart start.
    // Center the 1ms quantization and allow 0.1ms for two rounded splits,
    // plus margin. These bounds do not include Mac clock estimation error.
    const center=output-Math.round(1000*(r.ms-r.timing.paint))-500;
    const uncertainty=700;
    const first=c.id-c.count;
    const clip=(a,b)=>Math.max(0,Math.min(center+duration,b)-Math.max(center,a));
    const earlier=progress.slice(0,first);
    const logged=sum(earlier.map(([,e,f])=>clip(e,f)));
    // Clipping a union of nonoverlapping intervals to a sliding window
    // changes its duration by at most the distance of the shift.
    const min=Math.max(0,logged-uncertainty),max=Math.min(duration,logged+uncertainty);
    const jointMin=Math.max(0,min+mvsMinUs-duration),jointMax=Math.min(max,mvsMaxUs);
    assert(jointMin<=jointMax&&jointMax<=duration);
    return {id:r.id,ms:r.ms,duration,min,max,jointMin,jointMax,main:input-end,
      large:r.priorSplit.shapes.large[0],partial:r.priorSplit.shapes.partial[0]};
  });
}
const ms=v=>Number((v/1000).toFixed(2));
function stats(a){
  const mean=k=>ms(sum(a.map(r=>r[k]))/a.length);
  return {n:a.length,before:mean('duration'),helper:[mean('min'),mean('max')],
    simultaneous:[mean('jointMin'),mean('jointMax')],main:mean('main'),large:mean('large'),partial:mean('partial')};
}
for(const key of ['pipe','slot']){
  const d=JSON.parse(await readFile(new URL('./'+key+'-88-24.json',import.meta.url)));
  const motion=overlaps(d),late=motion.filter(r=>r.ms>150);
  assert.equal(motion.length,12);
  console.log(key,JSON.stringify({early:stats(motion.filter(r=>r.ms<=150)),late:stats(late),
    detail:late.map(r=>[r.id,ms(r.duration),ms(r.min),ms(r.max),ms(r.jointMin),ms(r.jointMax),ms(r.main)])}));
  for(const mutate of [d=>d.progressRows[2][1]=d.progressRows[1][2]-1,
    d=>d.progressRows[1][2]=0,d=>d.progressRows[0][4]=0,
    d=>d.rows[9].priorSplit.mvsMinUs=d.rows[9].priorSplit.intervalUs+1]){
    const b=structuredClone(d);mutate(b);assert.throws(()=>overlaps(b),assert.AssertionError);
  }
}
