// Recheck arrival, write and display order without opening a desktop.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {collectHandoff} from './app/handoff-89.mjs';
import {targetBytes} from './app/sized-89-3.mjs';
import {readyCases,expectedBytes} from './app/ready-89-7.mjs';

const read=async file=>JSON.parse(await readFile(new URL(file,import.meta.url)));
const source=await read('slot-88-24.json');
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const ms=n=>Number((n/1000).toFixed(2));
const q=a=>a.length?[ms(median(a)),ms(pct95(a)),ms(Math.max(...a))]:[];
const blocks=process.argv[2]==='--blocks';
const levels=blocks?['latest','blocks']:['observe','latest'];
function transport(t,shown){
  assert.equal(t.transport.length,shown.length);
  for(const [i,r] of t.transport.entries()){
    assert(r.length===9&&r.every(valid));
    const [id,indexed,original,size,codec,,,start,end]=r;
    assert.equal(id,shown[i]);
    const row=t.rows[id-1];
    assert(row[10]<=start&&start<=end&&end<=row[11]);
    assert(indexed<=1&&codec<=4&&original<=2560*1440*4);
    if(t.arm==='color'&&original>=1048576&&[0,1,3].includes(codec)){
      assert(!indexed&&original%16===0&&4*size===3*original);
    }else if(!indexed)assert.equal(size,original);
    else{
      assert.equal(t.mode,'blocks');
      assert(original>=1048576&&original%4===0&&size<original);
      const prefix=original%32;
      const entries=(size-8-prefix-(original-prefix)/8)/16;
      assert(Number.isInteger(entries)&&entries>0&&entries<=Math.min(32768,(original-prefix)/64));
    }
  }
}
const sizes=[...targetBytes(source),...Array(9).fill(82566)];
export function verify(t,ref,plan){
  const {mode,order,rows,grants,decisions,hashes,bodies,edits,report}=t;
  assert(levels.includes(mode));
  assert.equal(order,ref.order);
  assert.equal(t.ended,1);assert.equal(t.maps,0);assert.equal(t.alive,0);
  const {runs,events}=plan??readyCases(source,order);
  assert.equal(runs.length,12);assert.equal(rows.length,plan?.items?913:plan?493:375);assert.equal(rows.length,events.length);
  assert.deepEqual(t.sizes,plan?.sizes??sizes);
  assert.deepEqual(edits,runs.flatMap(g=>g.tiny?[3,3]:[1,1]));
  for(const k of ['hashes','bodies']){
    assert(t[k].length===24&&t[k].every(v=>/^[0-9a-f]{64}$/.test(v)));
    assert.deepEqual(t[k],ref[k]);
  }
  for(let i=0;i<24;i+=2){
    assert.notEqual(hashes[i],hashes[i+1]);
    assert.equal(bodies[i],bodies[i+1]);
  }
  let prev=0,completed=0,lastAck=0;
  const transfer=[],shown=[];
  for(const [i,row] of rows.entries()){
    assert(row.length===13&&row.every(valid));
    const [start,end,written,flushed,read,input,sent,enter,done,mvs,out,ack,prior]=row;
    const [kind,due]=events[i];
    assert(start>=due&&start<=end&&done>=enter+mvs&&enter>=completed);
    assert((plan?plan.sizes[i]+68:expectedBytes(kind,sizes))<=1048576);
    if(kind>=14)assert.equal(mvs,0);
    if(i)assert(start>=rows[i-1][3]&&input>=rows[i-1][6]);
    completed=done;
    if(out){
      assert.equal(prior,prev);
      assert(out>=done-1&&ack>=out&&ack>=lastAck);
      const entry=grants[shown.length];
      assert(Array.isArray(entry)&&entry.length===3,'missing grant');
      const [id,tick,after]=entry;
      assert.equal(id,i+1);
      const early=plan?.lookahead===true;
      // Early native grant is safe only once the previous slot has been
      // privately copied. Renderer delivery still waits for the earlier ack.
      const safe=early&&prev?rows[prev-1][10]:lastAck;
      assert(valid(tick)&&valid(after)&&prev<=after&&after<=id&&tick<=out&&tick>=safe);
      if(early)assert(out>=lastAck);
      if(after)assert(tick>=rows[after-1][5]);
      if(after<rows.length)assert(tick<=rows[after][5]);
      shown.push(id);
      lastAck=ack;prev=id;
    }else assert.equal(ack+prior,0);
    transfer.push([i+1,end,written,flushed,read,input,sent,enter]);
  }
  assert.equal(grants.length,shown.length);
  if(blocks||plan)transport(t,shown);
  assert.equal(prev,events.length);
  const n=rows.length;
  const summary={last:n,retained:n,first:1,evicted:0,late:0,invalid:0,
    all:{...report.counts,serials:n,submitted:n,presented:shown.length,mvsUs:sum(rows.map(a=>a[9])),
      missing:0,incomplete:0,incompletePresent:0}};
  assert.deepEqual(collectHandoff(1).capture({summary,rows:transfer},true),report);
  let lastTarget=0;
  for(const decision of decisions){
    assert(decision.length===5&&decision.every(valid));
    const [id,asked,grant,after,shift]=decision;
    assert(id>lastTarget&&id<=n);
    lastTarget=id;
    const row=rows[id-1];
    assert.equal(shift,Number(mode!=='observe'));
    assert(row[4]<=asked&&asked<=row[5]&&asked<=grant);
    assert.equal(after,id-1+shift);
    const g=grants.find(a=>a[1]===grant&&a[2]===after);
    assert(g);
    if(shift)assert(row[5]<=grant&&grant<=row[6]&&g[0]>=id);
    else assert(grant<=row[5]);
  }
  return runs.map((g,k)=>{
    const {begin,end,idle}=g;
    const final=rows[end-1],small=rows[idle-1];
    assert(final[11]>0&&final[11]<events[idle-1][1]);
    assert(small[11]>0&&small[12]===end&&(idle===n||small[11]<events[idle][1]));
    assert.equal(events[idle-1][0],14);
    const picture=rows.slice(begin,end).filter(r=>r[11]);
    const previous=rows[final[12]-1][11];
    const lag=final[11]-events[end-1][1],tinyLag=small[11]-events[idle-1][1];
    const overlap=Math.max(0,previous-final[8]);
    const moves=decisions.filter(([id])=>id>begin&&id<=end);
    const gaps=[];
    let last=events[begin][1];
    for(const r of picture){gaps.push(r[11]-last);last=r[11];}
    return {mode,order,k,id:g.id,n:g.n,edits:g.tiny,lag,tinyLag,overlap,
      startDelay:final[0]-events[end-1][1],toDecode:final[8]-final[0],
      priorGap:end-final[12],handoff:final[10]-Math.max(previous,final[8]),
      after:final[11]-final[8],draw:final[11]-final[10],outputs:picture.length,
      positions:shown.filter(i=>i>begin&&i<=end).map(i=>i-begin).join(','),
      peak:Math.max(...gaps),requests:moves.map(a=>a[2]-a[1]),tail:moves.some(a=>a[0]===end)};
  });
}
function stats(a){
  const field=k=>q(a.map(g=>g[k]));
  const requests=a.flatMap(g=>g.requests);
  return {n:a.length,ms:field('lag'),within:a.filter(g=>g.lag<=150000).length,
    idle:field('tinyLag'),after:field('after'),draw:field('draw'),overlap:a.filter(g=>g.overlap>0).length,
    outputs:sum(a.map(g=>g.outputs)),peak:field('peak'),requests:requests.length,
    shift:q(requests),tail:a.filter(g=>g.tail).length};
}
function paired(pairs){
  const diff=pairs.map(([a,b])=>b.lag-a.lag);
  return [diff.length,diff.filter(v=>v<0).length,diff.length?ms(median(diff)):null];
}
function compare(data,orders){
  const pairs=[];
  if(blocks)orders=orders.map(([a,b,n])=>[a==='observe'?levels[0]:levels[1],b==='observe'?levels[0]:levels[1],n]);
  assert.deepEqual(data.map(t=>[t.mode,t.order]),orders.flatMap(([a,b,n])=>[[a,n],[b,n]]));
  for(let i=0;i<data.length;i+=2){
    const [a,b]=levels.map(mode=>data.slice(i,i+2).find(t=>t.mode===mode));
    const x=verify(a,data.find(t=>t.order===a.order)),y=verify(b,a);
    for(let j=0;j<x.length;j++)pairs.push([x[j],y[j]]);
  }
  for(const mutate of [t=>t.rows.pop(),t=>t.rows[2][1]=0,t=>t.rows[10][8]=0,
    t=>t.rows.at(-1)[11]=0,t=>t.report.us.wait++,t=>t.maps++,t=>t.edits.pop(),
    t=>t.bodies[2]=t.hashes[2],t=>t.hashes[0]=t.hashes[1],t=>t.grants.pop(),
    ...(blocks?[t=>t.transport.pop(),t=>t.transport[0][3]++,t=>t.transport[0][7]=0,
      t=>t.transport[0][1]=2,t=>t.transport[0][2]=0]:[]),
    t=>t.decisions[0][4]^=1,t=>t.decisions[0][1]=0,t=>t.grants[4][0]++]){
    const bad=structuredClone(data[0]);mutate(bad);
    assert.throws(()=>verify(bad,data[0]),assert.AssertionError);
  }
  return pairs;
}
function summarize(name,pairs){
  console.log(name,'pairs, faster, median delta',paired(pairs));
  for(const [i,mode] of levels.entries())console.log(name,mode,JSON.stringify(stats(pairs.map(p=>p[i]))));
  for(const [label,g] of Object.entries({
    'output -':pairs.filter(([a,b])=>a.outputs>b.outputs),
    'output =':pairs.filter(([a,b])=>a.outputs===b.outputs),
    'output +':pairs.filter(([a,b])=>a.outputs<b.outputs),
    'same sequence':pairs.filter(([a,b])=>a.positions===b.positions),
    'latest tail ready':pairs.filter(([,b])=>b.tail),
    'motion stop':pairs.filter(([a])=>!a.edits),
    'with edits':pairs.filter(([a])=>a.edits),
    '10':pairs.filter(([a])=>a.id===10),
    '44':pairs.filter(([a])=>a.id===44)
  }))console.log(name,label,paired(g));
  for(const k of ['tinyLag','peak','after']){
    const changes=pairs.map(([a,b])=>b[k]-a[k]);
    console.log(name,k,'faster and median delta',changes.filter(v=>v<0).length,ms(median(changes)));
  }
  console.log(name,'paired medians per session',
    Array.from({length:pairs.length/12},(_,i)=>paired(pairs.slice(12*i,12*i+12))[2]).join(','));
}
function delivery(data){
  for(const mode of levels){
    const all=data.filter(t=>t.mode===mode).flatMap(t=>t.transport);
    const large=all.filter(r=>r[2]>=1048576);
    const indexed=large.filter(r=>r[1]);
    const bytes=(rows,k)=>sum(rows.map(r=>r[k]));
    const ratio=a=>+(100*bytes(a,3)/bytes(a,2)).toFixed(2);
    console.log('transport',mode,JSON.stringify({frames:all.length,large:large.length,indexed:indexed.length,
      original:bytes(all,2),sent:bytes(all,3),pct:ratio(all),largePct:ratio(large),
      post:q(large.map(r=>r[8]-r[7])),expand:q(large.map(r=>r[5])),draw:q(large.map(r=>r[6]))}));
  }
}
if(import.meta.main)await replay();
async function replay(){
const {closed,normal}=await read(blocks?'close-89-8.json':'close-89-7.json');
assert.deepEqual(closed.map(r=>r.order),[44,10]);
for(const r of closed){
  assert.equal(r.mode,levels[1]);
  assert(r.before>=6&&r.before<=r.last&&r.last<375&&r.checked>0&&r.checked<=r.last);
  assert(valid(r.closeMs)&&r.closeMs>0&&r.ended===1);
  assert.equal(r.workers+r.helpers+r.maps+r.closedNext,0);
}
assert.equal(normal.inputs,233);
assert.equal(normal.mode,'one');assert.equal(normal.order,44);
assert.equal(normal.ended,1);assert.equal(normal.alive+normal.maps,0);
const history=await read('sized-89-3.json');
assert.equal(normal.hashes.length,8);
assert(history.some(t=>t.order===44));
for(const t of history.filter(t=>t.order===44))assert.deepEqual(normal.hashes,t.hashes);
const loaded=await read(blocks?'loaded-89-8.json':'loaded-89-7.json');
const active=compare(loaded,[['observe','latest',44],['latest','observe',10],['latest','observe',44],['observe','latest',10]]);
summarize('loaded',active);
if(process.argv.length===2||blocks){
  const solo=await read(blocks?'solo-89-8.json':'solo-89-7.json');
  const alone=compare(solo,[['latest','observe',10],['observe','latest',44],['observe','latest',10],['latest','observe',44]]);
  for(const t of solo)assert.deepEqual(t.hashes,loaded.find(r=>r.order===t.order).hashes);
  summarize('solo',alone);
  const all=[...active,...alone];
  summarize('combined',all);
  if(blocks){
    assert.deepEqual(process.argv.slice(2),['--blocks']);
    const {preview,frames,checks}=await read('checks-89-8.json');
    assert.equal(preview.length,3);
    for(const t of preview){
      assert.deepEqual(t.previewReport,{live:false,delivered:72,ended:1,helpers:0,alive:0});
      assert.equal(t.timedFrames,72);
      if(t.blocks)assert.equal(t.blocks.sent,t.localTransfer.mappedBytes);
    }
    const [refView,large,small]=preview;
    assert.match(refView.offlineHash,/^[0-9a-f]{64}$/);
    assert.equal(refView.offlineHash,large.offlineHash);
    assert.equal(large.blocks.original,refView.localTransfer.mappedBytes);
    assert(large.blocks.indexed>0&&large.blocks.sent<large.blocks.original);
    assert.equal(small.blocks.indexed,0);
    assert.equal(small.blocks.sent,small.blocks.original);
    assert.deepEqual(frames.map(r=>r[2]),[1,1,1,0,0,0,1,0]);
    assert.equal(frames[2][1],2);
    for(const [,,indexed,original,sent] of frames)assert(indexed?sent<original:sent===original);
    assert.deepEqual(checks,['validPrefixes=8 rejected=20 active=0','slotRejected=335 cycles=32 active=0']);
    const ref=await read('solo-89-7.json');
    for(const t of [...loaded,...solo]){
      const old=ref.find(v=>v.mode==='latest'&&v.order===t.order);
      assert.deepEqual(t.hashes,old.hashes);
      assert.deepEqual(t.bodies,old.bodies);
    }
    delivery([...loaded,...solo]);
    const late=all.map(([,g])=>g).filter(g=>g.lag>150000);
    if(late.length){
      const mean=k=>ms(sum(late.map(g=>g[k]))/late.length);
      console.log('late in blocks',late.length,'previous within three',late.filter(g=>g.priorGap<=3).length,
        'mean start/decode/overlap/handoff/draw ms',
        ['startDelay','toDecode','overlap','handoff','draw'].map(mean));
    }
    for(const id of [10,44])for(const [i,mode] of levels.entries())
      console.log('pattern',id,mode,JSON.stringify(stats(all.map(p=>p[i]).filter(g=>g.id===id))));
  }
  console.log('sessions',loaded.length+solo.length,'inputs',sum([...loaded,...solo].map(r=>r.rows.length)),
    'stops',2*all.length,'hashes',4*all.length);
}else assert.deepEqual(process.argv.slice(2),['--loaded']);
}
