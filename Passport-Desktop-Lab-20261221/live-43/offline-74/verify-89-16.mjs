// No app launch or device access. Timings are on the Windows performance
// counter. Only compare like-for-like schedules and identical canvas hashes.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {schedule} from './tab-89-13.mjs';
import {analyze} from './verify-89-15.mjs';
const read=(key,round=16)=>JSON.parse(readFileSync(new URL('./'+key+'-89-'+round+'.json',import.meta.url)));
const limit=150000;
const ms=t=>Number((t/1000).toFixed(2));
const q=v=>[median(v),pct95(v),Math.max(...v)].map(ms);
const byOrder=(a,b)=>a.order-b.order||a.k-b.k;
export function measure(t,reference){
  const {arm,rows,transport,relay}=t;
  const measured=['counted','vector','overlap','wide','split','dense','paint','band','adaptive'].includes(arm);
  const separate=measured||['dedicated','views','rapid','slim','color','prefix'].includes(arm);
  assert(separate||arm==='fused');
  if(arm==='views'){
    assert.equal(t.views.length,rows.length);
    assert(t.views.every(n=>Number.isSafeInteger(n)&&n>=1&&n<=16));
    assert(t.views.some(n=>n>1));
  }else assert.equal(t.views,undefined);
  const checked=analyze(t,reference);
  const plan=schedule(t.order,t.burst??false,measured);
  if(separate)assert.equal(relay.length,transport.length);
  else assert.equal(relay,undefined);
  const posts=transport.map(([id,,,,,,,start,end],i)=>{
    const r=rows[id-1];
    if(i)assert(start>=transport[i-1][8]);
    let delivery=0,copy=0;
    if(separate){
      const v=relay[i];
      assert.equal(v.length,3);assert.equal(v[0],id);
      assert(v.every(Number.isSafeInteger)&&t.phases[id-1][7]<=v[1]&&v[1]<=v[2]&&v[2]<=r[10]);
      delivery=v[2]-v[1];copy=r[10]-v[2];
    }
    return {id,start,end,delivery,copy};
  });
  return checked.map((g,k)=>{
    const {begin,end}=plan.runs[k];
    const due=plan.events[end-1][1];
    const outputs=posts.filter(p=>p.id>begin&&p.id<=end);
    assert.equal(outputs.length,g.shown);
    let overlap=0,wait=0,progress=0;
    for(let i=begin;i<end;i++){
      const prev=rows[i-1],r=rows[i];
      // Only count idle work AFTER the decoder finished the prior input
      // and the next message was already completely assembled.
      const a=Math.max(due,prev[8],r[4]),b=prev[6];
      wait+=Math.max(0,b-a);
      for(const p of outputs){
        overlap+=Math.max(0,Math.min(b,p.end)-Math.max(a,p.start));
        if(r[5]>p.start&&r[5]<p.end)progress++;
      }
    }
    assert.equal(wait,g.gapsByStage[2]);
    assert(overlap<=wait);
    return {...g,wait,overlap,progress,post:sum(outputs.map(p=>p.end-p.start)),
      delivery:outputs.map(p=>p.delivery),copy:outputs.map(p=>p.copy)};
  });
}
function stats(a){
  const mean=key=>ms(sum(a.map(x=>x[key]))/a.length);
  return {n:a.length,lag:q(a.map(x=>x.lag)),pass:a.filter(g=>g.lag<=limit).length,
    small:q(a.map(g=>g.small)),gaps:q(a.flatMap(g=>g.gaps)),shown:sum(a.map(g=>g.shown)),
    wait:mean('wait'),overlap:mean('overlap'),progress:sum(a.map(g=>g.progress)),
    meanPost:mean('post'),delivery:q(a.flatMap(g=>g.delivery)),copy:q(a.flatMap(g=>g.copy))};
}
if(import.meta.main){
const historical=[...read('first',15),...read('second',15)].filter(t=>t.arm==='fused').flatMap(measure).sort(byOrder);
assert.equal(historical.length,48);
const late=historical.map(g=>g.lag>limit);
const original=historical.filter((_,i)=>late[i]);
assert.equal(original.length,13);
console.log('historical',JSON.stringify(stats(original)));
function compare(name,data,first='fused',second='dedicated'){
  const arm=key=>data.filter(t=>t.arm===key).flatMap(measure).sort(byOrder);
  const a=arm(first),b=arm(second);
  assert.deepEqual(a.map(g=>[g.order,g.k]),b.map(g=>[g.order,g.k]));
  for(const [label,items] of [[first,a],[second,b]]){
    console.log(name,label,JSON.stringify(stats(items)));
    if(items.length===48){
      console.log('previously late',label,JSON.stringify(stats(items.filter((g,i)=>late[i]))));
      console.log('half',label,JSON.stringify([0,24].map(i=>{
        const s=stats(items.slice(i,i+24));return [s.pass,...s.lag];
      })));
    }
  }
  console.log(name,'paired',JSON.stringify({median:ms(median(a.map((g,i)=>g.lag-b[i].lag))),
    faster:b.filter((g,i)=>g.lag<a[i].lag).length,
    gained:b.filter((g,i)=>g.lag<=limit&&a[i].lag>limit).length,
    lost:b.filter((g,i)=>g.lag>limit&&a[i].lag<=limit).length}));
}

function gaps(data){
  for(const arm of new Set(data.map(d=>d.arm))){
    const bucket=[];
    for(const t of data.filter(x=>x.arm===arm)){
      const {events,runs}=schedule(t.order,!!t.burst);
      for(const {begin,end} of runs){
        let previous=null;
        for(let i=begin;i<end;i++)if(t.rows[i][11]){
          if(previous!==null){
            const last=t.rows[previous][11],ack=t.rows[i][11],interval=ack-last;
            const due=events[previous+1][1],idle=Math.max(0,due-last);
            const ready=t.rows[previous+1][8];
            const pending=Math.max(0,ack-Math.max(ready,last));
            bucket.push({interval,idle,pending,adjusted:interval-idle,order:t.order});
          }
          previous=i;
        }
      }
    }
    const show=v=>({n:v.length,raw:q(v.map(x=>x.interval)),idleAdjusted:q(v.map(x=>x.adjusted)),
      waitingForPaint:q(v.map(x=>x.pending)),over100:v.filter(x=>x.interval>100000).length,
      adjustedOver100:v.filter(x=>x.adjusted>100000).length});
    console.log('intervals',arm,JSON.stringify(show(bucket)));
    if(bucket.some(x=>x.order===2))console.log('second set',arm,JSON.stringify(show(bucket.filter(x=>x.order===2))));
  }
}
const pair=read('pair'),balance=read('balance'),timed=read('timed'),views=read('views');
const stress=pair.concat(balance);
assert.deepEqual([pair.length,balance.length,timed.length,views.length],[2,6,4,4]);
const sessions=[...stress,...timed,...views];
assert.deepEqual(sessions.map(t=>[t.order,t.arm,t.burst??false]),[[1,"dedicated",true],[1,"fused",true],[2,"fused",true],[2,"dedicated",true],[3,"fused",true],[3,"dedicated",true],[4,"dedicated",true],[4,"fused",true],[1,"fused",false],[1,"dedicated",false],[4,"dedicated",false],[4,"fused",false],[1,"views",true],[2,"views",true],[4,"views",true],[3,"views",true]]);
compare('burst',stress);
compare('recorded',timed);
compare('scatter',stress.concat(views),'dedicated','views');
gaps(stress);gaps(timed);gaps(views);
const failed=stress.filter(t=>t.arm==='dedicated').flatMap(measure).filter(g=>g.lag>limit);
console.log('misses',failed.map(g=>[g.order,g.k+1,...[g.lag,g.active,g.admit,g.queue,g.tail].map(ms)]));
const pieces=views.flatMap(t=>t.views.map((count,i)=>({count,size:t.sizes[i]+(t.sizes[i]?68:44)})));
const avoided=pieces.filter(p=>p.count>1&&p.count<16);
console.log('input views',JSON.stringify({max:Math.max(...pieces.map(g=>g.count)),
  messages:avoided.length,bytes:sum(avoided.map(p=>p.size)),total:sum(pieces.map(p=>p.size))}));
function validateTabs(t){
  assert.deepEqual(t.snapshots,[[1,0,1,1,1],[2,0,2,2,2],[3,0,3,3,3],[4,0,4,4,4],
      [4,1,3,3,3],[5,1,4,4,4],[5,2,3,3,3],[5,3,2,2,2],[5,4,1,1,1],[5,5,0,0,0]]);
  assert.deepEqual(t.checks.map(c=>c[0]),[4,1,3,2,5,2,1,4,5]);
  assert.equal(t.rejected,0);assert.equal(t.peak,4);
  const prior=new Map();
  for(const [tab,id,hash] of t.checks){
    assert(Number.isSafeInteger(id)&&id>=76&&id<=913&&id%76<=1&&id>(prior.get(tab)??0));
    prior.set(tab,id);
    assert.equal(hash,pair[0].hashes[2*(Math.floor(id/76)-1)+id%76]);
  }
}
const tabs=read('tabs');
assert.equal(tabs.length,2);
tabs.forEach(validateTabs);
for(const edit of [x=>x.relay.pop(),x=>x.relay[0][1]=0,x=>x.relay[0][2]=x.rows[0][10]+1,
  x=>x.relay[11][0]++,x=>x.views[10]=17,x=>x.views.pop(),x=>x.rows[6][6]=0,
  x=>x.maps=1,x=>x.hashes[7]=x.hashes[8],x=>x.transport[0][7]=0]){
  const x=structuredClone(views[0]);edit(x);
  assert.throws(()=>measure(x),assert.AssertionError);
}
for(const edit of [x=>x.checks[3][0]=1,x=>x.checks[4][2]='',x=>x.snapshots[9][4]=1]){
  const x=structuredClone(tabs[0]);edit(x);assert.throws(()=>validateTabs(x),assert.AssertionError);
}

const again=read('repeat');
assert.deepEqual(again.map(t=>[t.order,t.arm,t.burst]),[[4,'dedicated',true],[1,'dedicated',true]]);
const repeated=again.flatMap(measure);
const originals=stress.filter(t=>t.arm==='dedicated'&&[1,4].includes(t.order)).flatMap(measure);
console.log('before repeat',JSON.stringify(stats(originals)));
console.log('repeated',JSON.stringify(stats(repeated)));
for(const g of repeated.filter(g=>g.lag>limit))
  console.log('repeat over limit',g.order,g.k+1,[g.lag,g.active,g.admit,g.queue,g.tail,g.wait].map(ms));
for(const t of [...stress,...views,...again].filter(x=>x.order===4)){
  const g=measure(t)[6],plan=schedule(4,true),r=plan.runs[6];
  console.log('group 4-7',t.arm,JSON.stringify({ms:[g.lag,g.active,g.admit,g.queue,g.tail,g.wait].map(ms),
    span:ms(plan.events[r.end-1][1]-plan.events[r.begin][1])}));
}

const complete=sessions.concat(again);
console.log('sessions',complete.length,'updates',sum(complete.map(t=>t.rows.length)),
  'hashes',sum(complete.map(t=>t.hashes.length)),'tab checks',sum(tabs.map(t=>t.checks.length)),
  'malformed rejected',13);
}
