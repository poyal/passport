// Numeric records only. A single serial server estimates the decoder backlog.
// It excludes transport, UI scheduling, surface copies and monitor latency.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runs} from './continuous-89-11.mjs';
import {sum,median,pct95} from '../offline-61/replay.mjs';
const records=JSON.parse(await readFile(new URL('./continuous-89-11.json',import.meta.url)));
function rebuild(data){
  assert.equal(data.length,4);
  return runs.map(({rows,measured},k)=>{
    const {timingNs,checkedArea}=data[k];
    assert.equal(timingNs.length,rows.length);assert.equal(checkedArea.length,rows.length);
    const enriched=rows.map((r,i)=>{
      const n=r.n,a=checkedArea[i],ns=timingNs[i];
      assert(Number.isSafeInteger(ns)&&ns>0&&ns<1000000000);
      const cols=n<80?4:r.kind===1?16:n<3000?64:640;
      const tiles=r.kind===2?2.77*(n-6):n<80?2*(n-11):4*n;
      const high=r.kind===1?255:360,low=r.kind===0?Math.ceil(4096/cols):1;
      const height=Math.max(low,Math.min(high,Math.floor(tiles/cols)));
      assert.equal(a,cols*height*64);
      if(i)assert(r.at>=rows[i-1].at&&r.burst>=rows[i-1].burst);
      return {...r,area:a,synth:ns/1000};
    });
    assert.equal(enriched.filter(r=>r.mark).length,12);
    assert.equal(enriched.at(-1).mark,1);
    return {rows:enriched,measured};
  });
}
const sets=rebuild(records),all=sets.flatMap(g=>g.rows);
for(const alter of [a=>a.pop(),a=>a[0].timingNs.pop(),a=>a[1].timingNs[0]=-1,
  a=>a[2].checkedArea[5]+=64,a=>a[3].checkedArea.shift()]){
  const test=structuredClone(records);alter(test);assert.throws(()=>rebuild(test),assert.AssertionError);
}
const ms=us=>Number((us/1000).toFixed(2));
const stats=v=>[median(v),pct95(v),Math.max(...v)].map(ms);
for(const [name,group] of Object.entries({all,large:all.filter(r=>r.kind===0),small:all.filter(r=>r.kind===1),
  partial:all.filter(r=>r.kind===2),short:all.filter(r=>r.n<80)})){
  const live=group.map(r=>r.us),test=group.map(r=>r.synth);
  console.log(name,JSON.stringify({n:group.length,bytes:sum(group.map(r=>r.n)),
    liveMs:ms(sum(live)),testMs:ms(sum(test)),live:stats(live),test:stats(test)}));
}
const solidSuffix=all.filter(r=>r.kind===0&&r.area/64>4*r.n);
assert.equal(solidSuffix.length,41);
const delta=r=>r.us-r.synth;
const large=all.filter(r=>r.kind===0);
const percent=(part,total)=>Number((100*part/total).toFixed(2));
console.log('test vs live %, large vs live %, large share of gap %',
  percent(sum(all.map(r=>r.synth)),sum(all.map(r=>r.us))),
  percent(sum(large.map(r=>r.synth)),sum(large.map(r=>r.us))),
  percent(sum(large.map(delta)),sum(all.map(delta))));
assert.equal(all.filter(r=>r.n<80).length,167);
assert(Math.max(...all.filter(r=>r.kind===2).map(r=>r.area))<=5120*2304);
function simulate({rows,measured},clock,work){
  let done=0,index=0;
  const out=[];
  for(const [i,r] of rows.entries()){
    const wait=Math.max(0,done-r[clock]);
    done=r[clock]+wait+r[work];
    if(!r.mark)continue;
    let tail=0;
    for(const t of rows.slice(i-39,i+1))tail=Math.max(tail,t[clock])+t[work];
    const extra=done-tail;
    assert(extra>=-0.001);
    out.push({wait,extra,cost:done-r[clock],late:measured[index++].late});
  }
  return out;
}
for(const clock of ['at','burst'])for(const work of ['us','synth']){
  const m=sets.flatMap(g=>simulate(g,clock,work));
  const costs=a=>stats(a.map(r=>r.cost));
  console.log(clock,work,JSON.stringify({n:m.length,wait:stats(m.map(r=>r.wait)),cost:costs(m),
    over150:m.filter(r=>r.cost>150000).length,extraOver1:m.filter(r=>r.extra>1000).length,
    extra:stats(m.map(r=>r.extra)),late:costs(m.filter(r=>r.late)),onTime:costs(m.filter(r=>!r.late))}));
}
