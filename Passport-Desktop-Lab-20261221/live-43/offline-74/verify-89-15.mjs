// Read-only checks over the synthetic tab trials and the standalone decoder.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {verify} from './verify-89-7.mjs';
import {schedule,verifyDecoder} from './tab-89-13.mjs';
import {checkProfile} from './phase-89-15.mjs';

const read=(name,round=15)=>JSON.parse(readFileSync(new URL('./'+name+'-89-'+round+'.json',import.meta.url)));
const baseline=read('stress',13).filter(t=>t.arm==='both');
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const round=n=>Number(n.toFixed(2)),ms=n=>round(n/1000);
const q=a=>a.length?[median(a),pct95(a),Math.max(...a)].map(ms):[];
const limit=150000;

export function analyze(t,reference){
  const {order,arm,rows,phases}=t,control=arm==='control';
  const lookahead=['overlap','wide','split','dense','paint','adaptive'].includes(arm);
  const measured=lookahead||['counted','vector','band'].includes(arm);
  const plan=schedule(order,t.burst??false,measured);
  plan.lookahead=lookahead;
  const ref=measured?reference:baseline.find(r=>r.order===order);
  if(measured)assert.equal(ref.arm,'counted');
  assert.equal(t.mode,'observe');
  const intervals=verify(t,ref,plan);
  assert.equal(phases.length,rows.length);
  if(control){
    assert.deepEqual(t.grants.map(g=>g[0]),[1,...plan.runs.flatMap(r=>[r.end,r.idle])]);
    assert.equal(t.decisions.length,0);
  }
  let writes=0;
  for(const [i,p] of phases.entries()){
    const r=rows[i];
    assert(p.every(valid)&&p.length===(r[10]?9:2));
    assert(p[0]+p[1]+r[9]<=r[8]-r[7]);
    if(p.length===9){
      for(let j=3;j<p.length;++j)assert(p[j]>=p[j-1]);
      // Submit completion is stamped just after unlocking the framebuffer.
      assert(p[2]>=r[7]+p[0]+p[1]+r[9]&&p[8]<=r[11]);
      writes+=p[8]-p[7];
    }
  }
  assert.equal(writes,t.report.counts.writeUs);
  return intervals.map((g,k)=>{
    const {begin,end,idle}=plan.runs[k];
    const due=plan.events[end-1][1],last=rows[end-1];
    const range=rows.slice(begin,end);
    const shown=range.filter(r=>r[11]).map(r=>r[11]);
    const gaps=shown.slice(1).map((v,i)=>v-shown[i]);
    assert(last[11]<plan.events[idle-1][1]);
    // Split time on the native input thread after the last scheduled update.
    // Scan and copy run on the display thread and may overlap these intervals.
    const span=(a,b)=>Math.max(0,Math.min(last[8],b)-Math.max(a,due));
    const gapsByStage=[0,0,0,0,0];
    let admit=0,queue=0,active=0,scan=0,copy=0,reduce=0;
    for(let i=begin;i<end;i++){
      const r=rows[i],p=phases[i],locked=r[7]+p[0],start=locked+p[1];
      // Locate the next input while the serial worker has no active submit.
      // Its pipe callbacks can arrive after a reader starts, so use milestones.
      let cursor=Math.max(due,i===begin?due:rows[i-1][8]);
      const previousSent=rows[i-1][6];
      assert(previousSent<=r[5]);
      for(const [j,point] of [r[0],r[4],previousSent,r[5],r[7]].entries()){
        gapsByStage[j]+=Math.max(0,point-cursor);
        cursor=Math.max(cursor,point);
      }
      admit+=span(r[7],start);
      active+=span(start,r[8]);
      if(p.length===9&&i<end-1){
        scan+=p[3]-p[2];copy+=p[4]-p[3];reduce+=p[6]-p[5];
      }
    }
    queue=last[8]-due-active-admit;
    assert.equal(sum(gapsByStage),queue);
    const tail=last[11]-last[8];
    assert(queue>=0&&tail>=0&&active+admit+queue+tail===g.lag);
    return {order,k,lag:g.lag,active,admit,queue,tail,scan,copy,reduce,gaps,gapsByStage,
      shown:shown.length,small:g.tinyLag,work:sum(range.map(r=>r[9]))};
  });
}

function summarize(data){
  const mean=(a,k)=>ms(sum(a.map(g=>g[k]))/a.length);
  const stats=a=>{
    const late=a.filter(g=>g.lag>limit);
    const describe=g=>['active','admit','queue','tail'].map(k=>mean(g,k));
    const gaps=a.flatMap(g=>g.gaps);
    return {n:a.length,within:a.length-late.length,lag:q(a.map(g=>g.lag)),
      onTimeByOrder:[1,2,3,4].map(i=>a.filter(g=>g.order===i&&g.lag<=limit).length),
      small:q(a.map(g=>g.small)),displayed:sum(a.map(g=>g.shown)),gaps:q(gaps),
      stages:describe(a),late:late.length?describe(late):[],
      lateGaps:late.length?[0,1,2,3,4].map(i=>ms(sum(late.map(g=>g.gapsByStage[i]))/late.length)):[],
      total:['work','scan','copy','reduce'].map(k=>ms(sum(a.map(g=>g[k])))),
      meanMiddle:['scan','copy','reduce'].map(k=>gaps.length?ms(sum(a.map(g=>g[k]))/gaps.length):0)};
  };
  const groups={};
  for(const t of data)(groups[t.arm]??=[]).push(...analyze(t));
  for(const [arm,a] of Object.entries(groups)){
    a.sort((x,y)=>x.order-y.order||x.k-y.k);
    console.log(arm,JSON.stringify(stats(a)));
    if(a.length===48)console.log('split',arm,JSON.stringify([0,24].map(i=>{
      const s=stats(a.slice(i,i+24));return [s.within,...s.lag];
    })));
  }
  for(const [base,alt] of [['both','fast'],['fast','fused'],['both','fused'],['both','control']]){
    const a=groups[base],b=groups[alt];
    if(!a||!b)continue;
    assert.deepEqual(a.map(g=>[g.order,g.k]),b.map(g=>[g.order,g.k]));
    const delta=b.map((g,i)=>a[i].lag-g.lag);
    console.log(base,alt,JSON.stringify({faster:delta.filter(n=>n>0).length,median:ms(median(delta)),
      gained:b.filter((g,i)=>g.lag<=limit&&a[i].lag>limit).length,
      lost:b.filter((g,i)=>g.lag>limit&&a[i].lag<=limit).length}));
  }
}
const phase=(data,where)=>{
  assert.equal(data.length,4);
  data.forEach((r,i)=>checkProfile(i+1,r));
  for(const kind of [0,1,2]){
    const matches=data.flat().filter(r=>r[1]===kind);
    const total=i=>sum(matches.map(a=>a[i]));
    const per=(i,n)=>total(n)?round(total(i)/total(n)):null;
    console.log(where,kind,JSON.stringify({n:matches.length,elapsed:[3,4,5,6].map(i=>round(total(i)/1e6)),
      counts:[7,8,11,12].map(total),ns:[per(9,8),per(10,8),per(13,12),per(14,12)]}));
  }
};
if(import.meta.main)verifyTrials();
function verifyTrials(){
for(const name of ['profile','optimized'])phase(read(name),name);
const edges=read('edges');
assert.deepEqual(edges,{planes:65536,valid:35812,rejected:50204,snapshots:198,fused:68});
console.log('edges',JSON.stringify(edges));
for(const key of ['native','repeat']){
  const native=read(key);
  assert.equal(native.length,4);
  native.forEach((d,i)=>verifyDecoder(i+1,d));
  for(const kind of [-1,0,1,2]){
    const matches=native.flat().filter(r=>kind===-1||r[1]===kind);
    const ns=i=>sum(matches.map(r=>r[i]));
    console.log(key,kind,JSON.stringify({n:matches.length,ms:[3,4].map(i=>round(ns(i)/1e6)),
      faster:matches.filter(r=>r[4]<r[3]).length,gain:round(100*(1-ns(4)/ns(3)))}));
  }
}
const first=read('first'),second=read('second'),timed=read('timed');
const sequence=[[1,"both",true],[1,"fast",true],[1,"control",true],[2,"control",true],[2,"fast",true],[2,"both",true],[2,"fused",true],[1,"fused",true],[3,"fast",true],[3,"fused",true],[3,"both",true],[3,"control",true],[4,"control",true],[4,"both",true],[4,"fused",true],[4,"fast",true],[1,"both",false],[1,"fused",false],[4,"fused",false],[4,"both",false]];
const all=[...first,...second,...timed];
assert.deepEqual([first.length,second.length,timed.length],[6,10,4]);
assert.deepEqual(all.map(t=>[t.order,t.arm,t.burst??false]),sequence);
summarize([...first,...second]);
summarize(timed);
for(const edit of [
  t=>t.phases.pop(),t=>t.phases[75].pop(),t=>t.phases[74][0]+=1000000,
  t=>t.phases[0][8]++,t=>t.phases[75][2]=0,t=>t.phases[0][4]=1,
  t=>t.rows[32][7]=0,t=>t.rows[75][11]=0,t=>t.grants.shift(),
  t=>t.hashes[0]=t.hashes[1],t=>t.bodies.pop(),t=>t.ended=0,t=>t.alive=1,t=>t.maps=1]){
  const bad=structuredClone(second[0]);edit(bad);
  assert.throws(()=>analyze(bad),assert.AssertionError);
}
console.log('sessions',all.length,'updates',sum(all.map(t=>t.rows.length)),
  'hashes',sum(all.map(t=>t.hashes.length)),'malformed rejected',14);
}
