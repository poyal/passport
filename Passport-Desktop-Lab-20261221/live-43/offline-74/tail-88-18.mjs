// Bounds from archived, serial submit durations. Collapse gaps outside MVS,
// preserving the order of work, then look backwards from the previous submit.
// Due to rounding and non-MVS work the offset at the first header is unknown.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {sum,median} from '../offline-61/replay.mjs';
const round=v=>Number(v.toFixed(3));
const ms=v=>round(v/1000);

export function range(parts,lower,upper,offset,kind){
  assert(0<=lower&&lower<=upper&&offset>=0);
  const total=parts.at(-1).end;
  assert(total>=upper);
  function extreme(length,best,initial){
    const maxStart=Math.min(offset,total-length);
    const points=[0,maxStart];
    // Sliding intersection is linear between crossings of either edge.
    for(const {end} of parts){
      for(const x of [end,end-length])if(x>0&&x<maxStart)points.push(x);
    }
    let result=initial;
    for(const x of points){
      let overlap=0;
      for(const p of parts)if(p.kind===kind)
        overlap+=Math.max(0,Math.min(p.end,x+length)-Math.max(p.start,x));
      result=best(result,overlap);
    }
    return result;
  }
  return [extreme(lower,Math.min,Infinity),extreme(upper,Math.max,0)];
}
function stop(d,r){
  const n=r.credit[0]-r.batch.count;
  const j=d.creditRows.findIndex(a=>a[0]===r.credit[0]);
  assert.equal(d.creditRows[j-1][0],n);
  const {intervalUs,mvsMinUs:lo,mvsMaxUs:hi}=r.priorSplit;
  const overrun=r.queue.priorDecodeOverlapMs;
  assert(Number.isInteger(overrun)&&overrun>=0&&hi<=intervalUs);
  // done is floor(doneUs / 1000), begin is already the millisecond
  // boundary used by priorSplit. At most 999 more us can follow that cut.
  const offset=overrun*1000+999;
  let end=0;
  const parts=[];
  for(let i=n-1;i>=0&&end<offset+hi;i--){
    const [full,small,partial,quant,raw,,us]=d.shapeRows[i];
    assert(full+partial+quant+raw===1&&small<=full&&us>=0);
    if(!us)continue;
    const kind=full&&!small?'large':partial?'partial':'other';
    parts.push({kind,start:end,end:end+us});
    end+=us;
  }
  assert(end>=offset+hi);
  const bounds=k=>range(parts,lo,hi,offset,k).map(ms);
  const before=ms(intervalUs),after=round(r.ms-before);
  assert(Math.abs(before-r.activity.intervalMs)<.052);
  return {id:r.id,ms:r.ms,before,after,allowance:round(150-after),prior:[ms(lo),ms(hi)],
    large:bounds('large'),partial:bounds('partial'),other:bounds('other'),canvas:r.joined.toCanvas};
}
function group(runs){
  const rows=runs.flatMap(d=>d.rows.filter(r=>r.id%16===12).map(r=>stop(d,r)));
  assert.equal(rows.length,8);
  const med=k=>round(median(rows.map(r=>r[k])));
  const total=k=>round(sum(rows.map(r=>r[k])));
  const bounds=k=>[0,1].map(i=>round(sum(rows.map(r=>r[k][i]))));
  // Arithmetic screen only. Hold other stages fixed and credit every us
  // saved here. Feedback, scheduling and changes to future batches are unknown.
  const budget=(key,fraction)=>[0,1].map(i=>
    rows.filter(r=>r.ms-r[key][i]*fraction<=150).length);
  return {rows,summary:{timely:rows.filter(r=>r.ms<=150).length,
    medianMs:med('ms'),beforeMs:med('before'),afterMs:med('after'),canvasMs:med('canvas'),
    beforeTotal:total('before'),prior:bounds('prior'),large:bounds('large'),partial:bounds('partial'),other:bounds('other'),
    priorMinPct:round(100*bounds('prior')[0]/total('before')),
    ifLargeFree:budget('large',1),ifPartialFree:budget('partial',1),
    ifHalf:budget('prior',.5),ifQuarter:budget('prior',.75),
    wireMiB:round(sum(runs.map(d=>d.traffic.wire))/1048576)}};
}
export async function analyze(){
  const all=JSON.parse(await readFile(new URL('./live-88-17.json',import.meta.url)));
  assert.deepEqual(all.map(d=>d.complete),[true,true,true,false,true]);
  assert.equal(all[3].watch.tailMs,21938);
  const base=group([all[0],all[4]]),q=group([all[1],all[2]]);
  return {base,q};
}
