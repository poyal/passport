// All rows are session-local, in microseconds. Arrival is when the
// main process writes a complete update. It excludes any upstream buffer.
import assert from 'node:assert/strict';
import {median,pct95,sum} from '../offline-61/replay.mjs';
const ms=v=>Number((v/1000).toFixed(3));
function ordered(a){
  return a.every((v,i)=>Number.isSafeInteger(v)&&v>=0&&(!i||v>=a[i-1]));
}
export function depth(inputs){
  // Intervals [arrival, admission). A completed wait leaves before another
  // arrival at exactly the same tick. Count excludes work in progress.
  let peak=0,oldest=0,front=0;
  for(const [i,a] of inputs.entries()){
    assert(a[3]>=a[0]&&(!i||inputs[i-1][0]<=a[0]&&inputs[i-1][3]<=a[3]));
    while(front<=i&&inputs[front][3]<=a[0])front++;
    peak=Math.max(peak,i+1-front);oldest=Math.max(oldest,a[3]-a[0]);
  }
  return [peak,oldest];
}
// Work already admitted can run concurrently with assembly and delivery
// of the preceding output. Intersect only the next group's serial submits.
// The MVS call need not fill the entire admission-to-completion interval.
export function overlap(rows,lo,hi){
  assert(ordered([lo,hi])&&rows.length);
  let min=0,max=0,active=0,count=0,end=0;
  for(const [input,enter,locked,begin,done,mvs] of rows){
    assert(ordered([input,enter,locked,begin,done])&&enter>=end&&mvs>=0&&mvs<=done-begin);
    end=done;
    const w=Math.max(0,Math.min(hi,done)-Math.max(lo,begin));
    min+=Math.max(0,mvs-(done-begin-w));max+=Math.min(mvs,w);
    active+=w;if(w)count++;
  }
  return {min,max,active,count};
}
export function analyzeCase(c){
  const {inputs,outputs,prefix}=c;
  assert(inputs[0][0]===0&&prefix>=1&&prefix<inputs.length&&outputs.length);
  for(const [i,a] of inputs.entries()){
    const [start,enter,lock,begin,end,mvs,full]=a;
    assert(a.length===7&&a.every(Number.isSafeInteger)&&ordered([start,enter,lock,begin,end]));
    assert((!i||start>=inputs[i-1][0]&&enter>=inputs[i-1][4])&&mvs>=0&&mvs<=end-begin&&[0,1].includes(full));
  }
  const timed=inputs.slice(prefix);
  const waits=timed.map(([i,e,l,a,d,m])=>[a-i,e-i,l-e,a-l,d-a,m]);
  const groups=[],edges=[];
  for(const [j,out] of outputs.entries()){
    const [id,prior,snap,copy,copied,scale,scaled,packed,flush,done,grant]=out;
    const prev=outputs[j-1];
    assert(out.length===11&&out.every(Number.isSafeInteger));
    assert(id<=inputs.length&&id>prior&&prior===(prev?.[0]??0));
    assert(ordered([snap,copy,copied,scale,scaled,packed,flush]));
    // Zero is the first complete input. The UI may request its initial
    // picture earlier. All later credits still follow the preceding output.
    assert(inputs[id-1][4]<=snap+1&&packed<=done+1&&grant<=snap+1&&(!prev||grant>=prev[9]));
    if(id<=prefix)continue;
    assert(prior>=prefix);
    const rows=inputs.slice(prior,id);
    const first=rows[0][0],last=rows.at(-1)[0];
    groups.push([id-prior,done-first,done-last,done-snap,copied-copy,scaled-scale,packed-scaled,done-packed,done-inputs[id-1][4]]);
    if(prior===prefix)continue;
    const left=prev[2],right=prev[9],u=overlap(rows,left,right);
    const transfer=overlap(rows,prev[7],right);
    edges.push({early:first<right,admitted:rows[0][3]<right,min:u.min,max:u.max,
      window:right-left,transfer:right-prev[7],transferMin:transfer.min,transferMax:transfer.max,
      priorToGrant:grant-right});
  }
  assert.equal(outputs.at(-1)[0],inputs.length);
  assert(groups.length&&groups.length===edges.length+1);
  return {waits,groups,edges,peak:depth(timed)};
}
const quant=a=>[median(a),pct95(a),Math.max(...a)].map(ms);
const cols=(rows,n)=>quant(rows.map(row=>row[n]));
export function stats(cases){
  const all=cases.map(analyzeCase),waits=all.flatMap(x=>x.waits),g=all.flatMap(x=>x.groups);
  const edges=all.flatMap(x=>x.edges);
  const total=k=>sum(edges.map(e=>e[k]));
  const active=edges.filter(e=>e.min>0).length;
  assert(edges.every(e=>e.min<=e.max&&e.max<=e.window&&e.transferMin<=e.transferMax&&e.transferMax<=e.transfer));
  return {inputs:waits.length,outputs:g.length,peak:Math.max(...all.map(x=>x.peak[0])),
    wait:cols(waits,0),mainToWorker:cols(waits,1),lock:cols(waits,2),gate:cols(waits,3),
    work:cols(waits,4),mvs:cols(waits,5),oldest:cols(g,1),newest:cols(g,2),delivery:cols(g,3),
    copy:cols(g,4),scale:cols(g,5),pack:cols(g,6),pipe:cols(g,7),readyToMain:cols(g,8),
    last:cols(all.map(x=>x.groups.at(-1)),2),transitions:edges.length,
    early:edges.filter(e=>e.early).length,admitted:edges.filter(e=>e.admitted).length,active,
    priorOutputMs:['window','min','max'].map(k=>ms(total(k))),
    pipeOverlapMs:['transfer','transferMin','transferMax'].map(k=>ms(total(k))),
    nextGrant:quant(edges.map(e=>e.priorToGrant))};
}
