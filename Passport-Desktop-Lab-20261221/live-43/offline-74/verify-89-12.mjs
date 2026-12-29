// Numeric regression. No executable is launched and no real screen data is used.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sum,median,pct95} from '../offline-61/replay.mjs';
import {plan,profiles,followup} from './continuous-89-12.mjs';
const load=name=>JSON.parse(readFileSync(new URL('./'+name+'.json',import.meta.url)));
const previous=load('continuous-89-11');
const pilots=load('sample-89-12'),first=load('spans-89-12'),second=load('ordered-89-12');
const reverse=load('reverse-89-12');
const round=n=>Number(n.toFixed(2));
const quant=a=>[median(a),pct95(a),Math.max(...a)].map(round);
const percent=(a,b)=>round(100*a/b);
const ms=a=>round(sum(a)/1000);

function verify(sample,name,k,order,d){
  assert.deepEqual([d.index,d.name,d.sample,d.order],[k,name,sample,order]);
  const rows=plan(k,name,sample);
  assert.equal(d.ns.length,rows.length);
  assert.equal(d.marks,sum(rows.map(r=>r.mark)));
  assert.equal(d.marks,sample?0:12);
  assert.equal(d.spans.length,3);assert.equal(d.counts.length,7);
  const [tiles,fresh,repeats,left,up,ac,groups]=d.counts;
  const [joined,h,v]=d.spans;
  assert([...d.counts,...d.spans].every(n=>Number.isSafeInteger(n)&&n>=0));
  assert(fresh&&ac&&tiles===fresh+repeats+left+up&&joined+h<=left&&v<=up);
  assert.equal(!joined,name==='spanOnly');
  const large=rows.filter(r=>r.kind===0);
  assert.equal(tiles,sum(large.map(({spec:[c,r]})=>c*r)));
  assert.equal(left+up,sum(large.map(r=>r.spec[2])));
  assert.equal(groups,sum(large.map(r=>r.spec[3])));
  if(name==='left'||name==='orderedLeft')assert.equal(up,0);
  return rows.map((r,i)=>{
    const pair=d.ns[i];
    assert(pair.length===2&&pair.every(x=>Number.isSafeInteger(x)&&x>0&&x<1e9));
    return {index:k,serial:r.i,kind:r.kind,mark:r.mark,actual:r.us/1000,
      old:previous[k].timingNs[r.i]/1e6,base:pair[0]/1e6,test:pair[1]/1e6,
      at:r.at/1000,burst:r.burst/1000};
  });
}
function summary(rows){
  const s=field=>rows.map(a=>a[field]);
  const b=s('base'),t=s('test');
  return {n:rows.length,times:['actual','old','base','test'].map(f=>ms(s(f))),
    gain:percent(sum(b)-sum(t),sum(b)),faster:t.filter((x,i)=>x<b[i]).length,
    base:quant(b),test:quant(t)};
}
const options=profiles.concat(followup);
assert.equal(pilots.length,options.length);
const results=pilots.map((d,i)=>{
  const rows=verify(true,options[i],0,(i<profiles.length?i:i-profiles.length)%2,d);
  return [d.name, ...summary(rows).times,summary(rows).gain];
});
console.log('pilot [name, real, prior, base, test, gain%]',JSON.stringify(results));
assert.deepEqual(pilots[0].counts,pilots[profiles.length].counts);
function validate(data,reverse,name=reverse?'ordered':'standard'){
  assert.equal(data.length,4);
  return data.map((d,k)=>verify(false,name,k,(k+reverse)%2,d));
}
const one=validate(first,0),two=validate(second,1),three=validate(reverse,0,'ordered');
for(let k=0;k<4;k++){
  assert.deepEqual(first[k].counts,second[k].counts);
  assert.deepEqual(second[k].counts,reverse[k].counts);
  assert.deepEqual(second[k].spans,reverse[k].spans);
}
const paired=two.map((set,i)=>set.map((r,j)=>{
  const t=three[i][j];
  assert.equal(r.serial,t.serial);
  return {...r,base:(r.base+t.base)/2,test:(r.test+t.test)/2};
}));
for(const change of [d=>d.pop(),d=>d[0].ns.pop(),d=>d[2].counts[0]++,d=>d[1].index++,
  d=>d[2].ns[29][1]=0,d=>d[2].marks--,d=>d[3].order^=1,d=>d[0].spans[0]=1e9]){
  const bad=structuredClone(second);change(bad);
  assert.throws(()=>validate(bad,1),assert.AssertionError);
}
for(const [name,sets] of [['immediate',one],['ordered',two],['reverse',three],['paired',paired]]){
  const all=sets.flat(),big=all.filter(r=>!r.kind);
  console.log(name,'all',JSON.stringify(summary(all)));
  console.log(name,'full',JSON.stringify(summary(big)));
  console.log(name,'partial',JSON.stringify(summary(all.filter(r=>r.kind===2))));
  console.log(name,'by run [gains% all, large / large totals s / P95 ms]',JSON.stringify(sets.map(rows=>{
    const a=summary(rows.filter(r=>!r.kind));
    return [summary(rows).gain,a.gain,a.times,a.base[1],a.test[1]];
  })));
  const other=big.filter(r=>r.index!==0);
  const bias=key=>percent(sum(other.map(r=>r[key])),sum(other.map(r=>r.actual)));
  const mae=key=>round(sum(other.map(r=>Math.abs(r[key]-r.actual)))/other.length);
  console.log(name,'holdout',JSON.stringify({large:summary(other),oldVsActual:bias('old'),vsActual:bias('base'),
    oldMae:mae('old'),mae:mae('base')}));
}
// Decoder-only schedule. Timings retain the real helper's downstream waits
// in one case and remove those waits deliberately for a stress case.
for(const key of ['at','burst']){
  const simulate=field=>paired.flatMap(rows=>{
    let done=0;
    return rows.flatMap(r=>{
      done=Math.max(done,r[key])+r[field];
      return r.mark?[done-r[key]]:[];
    });
  });
  const s=a=>[a.filter(x=>x<=150).length,...quant(a)];
  console.log(key,'decoder only [within, median, P95, max]',JSON.stringify(['base','test'].map(f=>s(simulate(f)))));
}

// A sensitivity calculation on the real recordings, not a new Mac test.
// Upper bound on overlapping large MVS work per marker. All other durations
// and update group boundaries are held fixed. Exclude future updates.
const markers=two.map((_,k)=>{
  const {progressRows:p,handoffRows:h,shapeRows:s,rows:marks}=load('live-89-9-'+(k+1));
  const enter=i=>p[i][3]+h[i][5];
  return marks.filter(r=>r.id%16>=10).map(r=>{
    const end=r.credit[0]-1,until=p[end][4];
    const start=p[end][1]-Math.round(1000*(r.timing.toHeader+r.timing.assembly))-3000;
    let total=0,part=0;
    for(let j=end;j>=0;j--){
      const stop=j===end?until:enter(j+1);
      if(stop<=start)break;
      const [full,small,partial,,,,us]=s[j];
      assert(enter(j)+us<=stop);
      if(full&&!small)total+=Math.min(us,stop-Math.max(start,enter(j)));
      if(partial)part+=Math.min(us,stop-Math.max(start,enter(j)));
    }
    assert(total>=0&&part>=0&&total+part<=until-start);
    return {ms:r.ms,large:total/1000,partial:part/1000};
  });
});
for(const pair of [[0,3],[1,2]]){
  const a=pair.flatMap(i=>markers[i]);
  assert.equal(a.length,24);
  const estimate=(factor,partial=0)=>{
    const values=a.map(m=>Math.max(0,m.ms-factor*m.large-partial*m.partial));
    return [values.filter(x=>x<=150).length,...quant(values)];
  };
  console.log('fixed schedule',pair.map(i=>i+1),'actual, half large, all large, half both',
    JSON.stringify([estimate(0),estimate(.5),estimate(1),estimate(.5,.5)]));
}
