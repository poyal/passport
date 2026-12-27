// The C# helper, Electron main and native worker share the Windows performance
// counter. Retain the wall timestamps so a mismatched origin stays visible.
export function clockCheck(timeline){
  let inputs=0,outputs=0,rawBack=0,alignedBack=0,missing=0,minRawMs=0,minAlignedMs=0,skewMs=0;
  for(const v of Object.values(timeline)){
    const hasOut=v.output!==undefined||v.packed!==undefined;
    const pairs=[[v.wallInput-v.wallReceived,v.input-v.received],
      [v.start-v.wallInput,v.start-v.input]];
    if(hasOut)pairs.push([v.wallOutput-v.packed,v.output-v.packed]);
    if(pairs.some(p=>!p.every(Number.isFinite))){missing++;continue;}
    inputs++;if(hasOut)outputs++;
    if(pairs.some(([a])=>a<0))rawBack++;
    if(pairs.some(([,b])=>b<0))alignedBack++;
    for(const [a,b] of pairs){
      minRawMs=Math.min(minRawMs,a);minAlignedMs=Math.min(minAlignedMs,b);
      skewMs=Math.max(skewMs,Math.abs(a-b));
    }
  }
  return {inputs,outputs,missing,rawBack,alignedBack,minRawMs,minAlignedMs,skewMs};
}
// Use the last completed input, even when several inputs share a display.
export function finalPressure(timeline,last){
  const v=timeline[last];
  if(!v)throw Error('Missing final input');
  const {pauses,blockedUs,resumeUs,longestUs,mvsBytes,savedBytes}=v;
  const result={pauses,blockedUs,resumeUs,longestUs,mvsBytes,savedBytes};
  if(!Object.values(result).every(n=>Number.isSafeInteger(n)&&n>=0)||longestUs>blockedUs||savedBytes>mvsBytes)
    throw Error('Invalid pressure counters');
  return result;
}
// Consecutive presented serials bound the interval between helper commits.
// A window can end during a pause. Counter differences include that portion only.
export function batchPressure(timeline,id){
  const v=timeline[id];
  if(!v||!Number.isSafeInteger(v.prior)||v.prior<0||v.prior>=id)return null;
  const prev=timeline[v.prior];
  if(!prev||!Number.isFinite(prev.endTick)||!Number.isFinite(v.endTick)||v.endTick<prev.endTick)return null;
  const diff={intervalUs:v.endTick-prev.endTick};
  for(const key of ['pauses','blockedUs','resumeUs','mvsBytes','savedBytes']){
    if(!Number.isSafeInteger(v[key])||!Number.isSafeInteger(prev[key])||v[key]<prev[key])return null;
    diff[key]=v[key]-prev[key];
  }
  return diff;
}
