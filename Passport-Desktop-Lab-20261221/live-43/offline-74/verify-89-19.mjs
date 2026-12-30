// Recompute 89-19 from timing/count records. No credentials, image or network access.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sum,median,pct95} from '../offline-61/replay.mjs';
import {schedule,verifyDecoder} from './tab-89-13.mjs';
import {measure} from './verify-89-16.mjs';
import {TrialHistory} from './app/history.ts';
const read=name=>JSON.parse(readFileSync(new URL('./'+name+'-89-19.json',import.meta.url)));
const ms=n=>+(n/1000).toFixed(2),q=v=>[median(v),pct95(v),Math.max(...v)].map(ms);
function compare(name,rows,a,b){
  const x=sum(rows.map(v=>v[a])),y=sum(rows.map(v=>v[b]));
  console.log(name,JSON.stringify({n:rows.length,ms:[x,y].map(n=>+(n/1e6).toFixed(2)),
    gain:+(100-100*y/x).toFixed(2),faster:rows.filter(v=>v[a]>v[b]).length}));
}
// Bound the first header by the previous flush and the end of assembly.
// Its wall clock value was rounded down to milliseconds. Only use decodes
// fully inside the interval for every possible phase of that rounding.
function previous(d,items,comparison){
  const r=d.rows.find(r=>r.id===44),k=r.credit[0]-r.batch.count;
  const lo=d.progressRows[k-1][2]-999,hi=d.progressRows[k][1];
  const enter=i=>d.progressRows[i][3]+d.handoffRows[i][5];
  const inside=items.flatMap((x,i)=>{
    const j=x.index-1;
    return x.marker===44&&j<k&&enter(j)>=hi-r.priorSplit.intervalUs&&enter(j+1)<=lo?[i]:[];
  });
  assert(inside.length&&hi>=lo);
  for(const kind of [0,2]){
    const ids=inside.filter(i=>items[i].kind===kind),field=kind?'partial':'large';
    const actual=sum(ids.map(i=>d.shapeRows[items[i].index-1][6]));
    assert(actual<=r.priorSplit.shapes[field][1]);
    console.log('44',d.arm,field,JSON.stringify({ids:ids.map(i=>items[i].index),us:actual,
      bytes:sum(ids.map(i=>items[i].n)),tiles:sum(ids.map(i=>items[i].refined)),bounds:r.priorSplit.shapes[field]}));
    compare('44 synthetic '+field,ids.map(i=>comparison[i]),3,4);
  }
}
const native=read('native');
assert.equal(native.length,2);
for(const order of [1,2]){
  const d=JSON.parse(readFileSync(new URL('./live-89-18-'+order+'.json',import.meta.url)));
  const rows=native[order-1];
  verifyDecoder(order,rows,true);
  const {items}=schedule(order,false,true);
  assert.equal(new Set(items.map(x=>x.index)).size,900);
  for(const [i,x] of items.entries()){
    assert.equal(x.index,d.rows.find(r=>r.id===x.marker).credit[0]+(i%75)-74);
    assert.equal(d.inputSizes[x.index-1],x.n+28);
    assert.equal(x.refined,d.tileRows[x.index-1][0]);
  }
  previous(d,items,rows);
}
compare('native',native.flat(),3,4);
for(const kind of [0,1,2])compare('native '+kind,native.flat().filter(r=>r[1]===kind),3,4);
console.log('tiles',sum(native.flat().map(r=>r[5])));
const density=read('density');
assert.equal(density.length,40);
for(const [i,r] of density.entries())assert(r.length===3&&r[0]===i%5&&r.slice(1).every(n=>Number.isSafeInteger(n)&&n>0));
for(const [i,p] of [0,2,10,50,100].entries())compare('density '+p,density.filter(r=>r[0]===i),1,2);
const first=read('pilot');
function summarize(data){
  const a=[],waits=[],partial=[],large=[];
  for(const t of data){
    const {runs,events,items}=schedule(t.order,!!t.burst,true);
    const ref=first.find(x=>x.order===t.order&&x.arm==='counted');
    const checked=measure(t,ref);
    for(const [k,{begin,end}] of runs.entries()){
      let prev=-1;
      for(let i=begin;i<end;i++){
        (events[i][0]===5?partial:large).push(t.rows[i][9]);
        if(!t.rows[i][11])continue;
        if(prev>=0)waits.push(t.rows[i][11]-Math.max(t.rows[prev][11],events[prev+1][1]));
        prev=i;
      }
      assert.equal(prev,end-1);
      a.push({...checked[k],id:items[k*75].marker});
    }
  }
  assert(waits.every(n=>n>=0));
  const mean=key=>ms(sum(a.map(x=>x[key]))/a.length);
  return {n:a.length,within120:a.filter(g=>g.lag<=120000).length,pass:a.filter(g=>g.lag<=150000).length,
    lag:q(a.map(g=>g.lag)),gap:q(a.flatMap(g=>g.gaps)),adjusted:q(waits),tiny:q(a.map(g=>g.small)),
    shown:sum(a.map(g=>g.shown)),partial:ms(sum(partial)),full:ms(sum(large)),
    mean:['active','admit','queue','tail'].map(mean),
    focus:a.filter(g=>g.id===44||g.lag>150000).map(g=>[g.order,g.id,...[g.lag,g.active,g.admit,g.queue,g.tail].map(ms)])};
}
function check(name,data,stress){
  assert.deepEqual(data.map(t=>t.order+t.arm).sort(),['1counted','1vector','2counted','2vector']);
  assert(data.every(t=>!!t.burst===stress));
  for(const arm of ['counted','vector'])console.log(name,arm,JSON.stringify(summarize(data.filter(t=>t.arm===arm))));
}
check('burst1',first,true);
const reverse=read('reverse');
assert.deepEqual(reverse.map(t=>t.order+t.arm),first.map(t=>t.order+t.arm).reverse());
check('burst2',reverse,true);
check('paced',read('paced'),false);
for(const arm of ['counted','vector']){
  console.log('both',arm,JSON.stringify(summarize([...first,...reverse].filter(t=>t.arm===arm))));
}
// The previous canvas acknowledgement can trail the final decode. Attribute
// only its overlap, without counting the post interval a second time.
for(const batch of [first,reverse,read('paced')]){
  const t=batch.find(t=>t.order===1&&t.arm==='vector');
  const {runs,items}=schedule(t.order,!!t.burst,true);
  const {end}=runs.find((r,k)=>items[k*75].marker===44);
  const row=t.rows[end-1],prior=t.rows[row[12]-1];
  const p=t.transport.find(r=>r[0]===end);
  const [done,,out,ack]=row.slice(8,12);
  const edge=Math.max(prior[11],done);
  const parts=[edge-done,out-edge,p[7]-out,p[8]-p[7],ack-p[8]];
  assert(parts.every(n=>n>=0)&&sum(parts)===ack-done);
  console.log('44 tail us',JSON.stringify({prior:row[12],end,parts,bytes:p[3]}));
}
const bad=[
  t=>t.rows.pop(),t=>t.sizes[21]++,t=>t.hashes[1]='0'.repeat(64),t=>t.bodies[6]='0'.repeat(64),
  t=>t.rows[75][11]=0,t=>t.grants.pop(),t=>t.alive++,t=>t.phases[13][0]+=1e6
];
for(const edit of bad){
  const t=structuredClone(first.find(x=>x.arm==='vector'));
  edit(t);assert.throws(()=>summarize([t]),assert.AssertionError);
}
for(const mode of [0,1,2,3]){
  const h=new TrialHistory(false);
  const message=s=>h.line(s,'worker');
  message('tileTotals 1 0 0 0');
  message('windowTrial 4');
  message('windowTrial '+mode);
  message('windowTrial '+mode);
  message('tileTotals 1 5 '+Number(mode===1)+' '+Number(mode>=2));
  assert.equal(h.summary().invalid,3);
  assert.deepEqual(h.rows.get(1),{refinedTotal:5,reusedTotal:Number(mode===1),groupedTotal:Number(mode>=2)});
  for(const tuple of ['1 0 2','0 1 0','1 1 1','-1 0 0','0 0','1 0 x','1 0 0 0',mode>=2?'2 1 0':'2 0 1']){
    message('tileTotals 2 '+tuple);
  }
  assert.equal(h.summary().invalid,11);
  message('bandTotals 1 1 2');
  message('bandTotals 1 7 3');
  assert.equal(h.summary().invalid,mode===3?12:13);
  assert.equal(h.rows.get(1).decodedBands,mode===3?3:undefined);
  assert.equal(h.rows.size,1);
}
console.log('malformed tab and counter checks passed');
const windows=read('window');
assert.deepEqual(windows.map(t=>t.mode),[0,2,1]);
const old=JSON.parse(readFileSync(new URL('./window-89-18.json',import.meta.url)));
for(const t of windows){
  assert.equal(t.frames,72);assert.equal(t.draws,72);
  assert.deepEqual(t.summary,{live:false,delivered:72,ended:1,helpers:0,alive:0});
  assert.deepEqual(t.tiles,[[0,0],...Array(71).fill([1,0])]);
  assert.deepEqual(t.groups,t.mode===2?[0,...Array(71).fill(1)]:undefined);
  assert.match(t.hash,/^[0-9a-f]{64}$/);
  assert.equal(t.hash,t.mode===1?old[1].hash:windows[0].hash);
}
assert.notEqual(windows[0].hash,windows[2].hash);
console.log('window draws',sum(windows.map(t=>t.draws)),'grouped',sum(windows[1].groups));
// Sensitivity only. Keep every decision, input and duration fixed. Shift
// snapshot-to-packed work up to the previous acknowledgement for free.
// Also test the more optimistic removal of the whole previous-ack overlap.
const model=[...first,...reverse].filter(t=>t.arm==='vector').flatMap(t=>{
  const {runs,events}=schedule(t.order,true,true);
  return runs.map(({end})=>{
    const row=t.rows[end-1],p=t.phases[end-1];
    const overlap=Math.max(0,t.rows[row[12]-1][11]-row[8]);
    const prep=p[7]-p[2],lag=row[11]-events[end-1][1];
    assert(prep>=0&&lag>=overlap);
    return [lag,lag-Math.min(overlap,prep),lag-overlap];
  });
});
assert.equal(model.length,48);
console.log('fixed timeline model',JSON.stringify({overlap:model.filter(r=>r[0]>r[2]).length,
  cases:[0,1,2].map(i=>({lag:q(model.map(r=>r[i])),within150:model.filter(r=>r[i]<=150000).length}))}));
