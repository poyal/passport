// Synthetic data only. Durations are in microseconds on the same monotonic clock.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {mixedCases,fixedCases} from './app/mix-89-2.mjs';
import {collectHandoff} from './app/handoff-89.mjs';
import {targetBytes} from './app/sized-89-3.mjs';
const fixed=process.argv[2]==='--fixed';
const sized=fixed||process.argv[2]==='--sized';
assert.deepEqual(process.argv.slice(2),fixed?['--fixed']:sized?['--sized']:[]);
const read=async f=>JSON.parse(await readFile(new URL(f,import.meta.url)));
const source=await read('slot-88-24.json');
const tests=await read(fixed?'fixed-89-6.json':sized?'sized-89-3.json':'mixed-89-2.json');
const ms=x=>Number((x/1000).toFixed(2));
const q=a=>[median(a),pct95(a)].map(ms);
function verify(t,ref){
  const {mode,order,rows,hashes,report,sizes}=t;
  const {runs,events,points}=fixed?fixedCases(source,order):mixedCases(source,order===44);
  assert.equal(rows.length,fixed?297:233);assert.equal(rows.length,events.length);
  if(fixed){
    assert.deepEqual(rows.flatMap((r,i)=>r[11]?[i+1]:[]),points);
    for(const index of points.slice(0,-1))assert(rows[index][5]>=rows[index-1][10]);
  }
  assert.equal(t.ended,1);assert.equal(t.alive+t.maps,0);
  assert.equal(hashes.length,runs.length);
  assert(hashes.every(s=>/^[a-f0-9]{64}$/.test(s)));
  assert.deepEqual(hashes,ref.hashes);
  assert.deepEqual(sizes,ref.sizes);assert.equal(sizes.length,14);
  assert(sizes.every((s,i)=>Number.isSafeInteger(s)&&s>0&&s+68<=2097152&&((s+68>1048576)===(!sized&&i<5))));
  if(sized)assert.deepEqual(sizes.slice(0,5),targetBytes(source));
  const prefetch=mode==='wide'?2097152:1048576;
  let prev=0,completed=0,lastAck=0,concurrent=0;
  const transfer=[],measurements=[];
  for(const [i,row] of rows.entries()){
    assert.equal(row.length,13);assert(row.every(n=>Number.isSafeInteger(n)&&n>=0));
    const [start,end,written,flushed,read,input,sent,enter,done,mvs,out,ack,prior]=row;
    assert(start>=events[i][1]&&start<=end&&done>=enter+mvs&&enter>=completed);
    if(i){
      assert(start>=rows[i-1][3]);
      if(sizes[events[i][0]]+68>prefetch)assert(read>=rows[i-1][6]);
      if(mode==='serial')assert(read>=rows[i-1][6]);
      if(input<rows[i-1][6])concurrent++;
    }
    completed=done;
    if(out){
      assert.equal(prior,prev);
      assert(out>=done-1&&ack>=out&&ack>=lastAck);
      lastAck=ack;prev=i+1;
    }else assert.equal(ack+prior,0);
    transfer.push([i+1,end,written,flushed,read,input,sent,enter]);
    measurements.push({delay:start-events[i][1],commit:flushed-end,pipe:flushed-written,assembly:read-written,
      wait:input-read,toDecoder:enter-input,decode:done-enter,other:done-enter-mvs,
      mvs,work:done-events[i][1],elapsed:enter-end,large:events[i][0]<5});
  }
  const n=rows.length,presented=rows.filter(a=>a[10]).length;
  const summary={last:n,retained:n,first:1,evicted:0,late:0,invalid:0,
    all:{...report.counts,serials:n,submitted:n,presented,mvsUs:sum(rows.map(a=>a[9])),
      missing:0,incomplete:0,incompletePresent:0}};
  assert.equal(concurrent>0,mode==='two');
  assert.deepEqual(collectHandoff(mode==='two'?2:1).capture({summary,rows:transfer},true),report);
  return runs.map(({id,paced,begin,end,previous})=>{
    const a=measurements.slice(begin,end),endAt=events[end-1][1];
    const last=rows[end-1],ack=last[11];
    assert(ack>0&&(end===n||ack<events[end][1]));
    // For merged frames, only measure the newest synthetic serial drawn.
    // Do not infer that skipped pictures reached the screen.
    const outputs=rows.slice(begin,end).filter(r=>r[11]).length;
    if(fixed){
      assert.equal(outputs,6);
      assert.equal(last[12],begin+previous);
      assert.deepEqual(rows.slice(begin,end).flatMap((r,i)=>r[11]?[i+1]:[]),[1,2,7,18,previous,37]);
    }
    if(sized){
      const marker=source.rows.find(r=>r.id===id);
      const bytes=events.slice(end-2,end).map(([k])=>sizes[k]);
      assert.equal(sum(bytes),marker.pressure.mvsBytes);
      assert.equal(sum(bytes.filter(b=>b>262144)),marker.pressure.savedBytes);
    }
    const prevAck=rows[last[12]-1][11];
    assert(prevAck>0&&prevAck<=last[10]);
    const overlap=Math.max(0,prevAck-last[8]);
    const final={ack:ack-endAt,decode:last[8]-endAt,after:ack-last[8],
      overlap,remaining:last[10]-last[8]-overlap,draw:ack-last[10]};
    assert.equal(final.after,final.overlap+final.remaining+final.draw);
    assert(final.ack>=0&&final.after>=0);
    return {id,paced,mode,order,outputs,final,a,previous};
  });
}
if(fixed){
  assert.deepEqual(tests.map(t=>[t.mode,t.order]),[['one',30],['two',30],['two',36],['one',36],
    ['two',30],['one',30],['one',36],['two',36]]);
  for(const t of tests)assert.deepEqual(t.hashes,tests[0].hashes);
}else if(sized){
  const orders=[['one','serial','two'],['two','serial','one'],['serial','two','one'],
    ['one','two','serial'],['two','one','serial'],['serial','one','two']];
  assert.deepEqual(tests.map(t=>[t.mode,t.order]),orders.flatMap((g,i)=>g.map(m=>[m,i%2?44:10])));
}else assert.deepEqual(tests.map(t=>[t.mode,t.order]),[['base',10],['wide',10],['wide',44],['base',44],
  ['wide',10],['base',10],['base',44],['wide',44]]);
const cases=tests.map(t=>verify(t,tests.find(r=>r.order===t.order)));
const trials=cases.flat();
function stats(groups){
  const all=groups.flatMap(r=>r.a);
  const large=all.filter(r=>r.large),partial=all.filter(r=>!r.large);
  const stages=a=>Object.fromEntries(['delay','pipe','assembly','wait','toDecoder','elapsed','mvs','other','work'].map(
    k=>[k,q(a.map(r=>r[k]))]));
  return {groups:groups.length,inputs:all.length,outputs:sum(groups.map(g=>g.outputs)),
    last:q(groups.map(g=>g.final.ack)),within:groups.filter(g=>g.final.ack<=150000).length,
    decode:q(groups.map(g=>g.final.decode)),after:q(groups.map(g=>g.final.after)),
    large:stages(large),partial:stages(partial)};
}
if(fixed){
  for(const mode of ['one','two'])for(const previous of [30,36]){
    const a=trials.filter(g=>g.mode===mode&&g.previous===previous);
    assert.equal(a.length,16);
    console.log(mode,previous,'within',a.filter(g=>g.final.ack<=150000).length,
      'overlap',a.filter(g=>g.final.overlap>0).length,
      Object.fromEntries(['ack','decode','after','overlap','remaining','draw'].map(k=>[k,q(a.map(g=>g.final[k]))])));
  }
  for(const previous of [30,36]){
    const changes=[];
    for(let i=0;i<cases.length;i+=2){
      const pair=cases.slice(i,i+2);
      const base=pair.find(b=>b[0].mode==='one'),two=pair.find(b=>b[0].mode==='two');
      for(const [j,a] of base.entries()){
        assert.equal(a.previous,two[j].previous);
        if(a.previous===previous)changes.push(two[j].final.ack-a.final.ack);
      }
    }
    console.log('two minus one',previous,changes.filter(v=>v<0).length,changes.length,ms(median(changes)));
  }
  const allAfter=[];
  for(const mode of ['one','two']){
    const change=[],after=[];
    for(const block of cases.filter(c=>c[0].mode===mode)){
      for(let i=0;i<block.length;i+=2){
        const [early,late]=block.slice(i,i+2).sort((a,b)=>a.previous-b.previous);
        assert.equal(early.previous,30);assert.equal(late.previous,36);
        change.push(late.final.ack-early.final.ack);
        after.push(late.final.after-early.final.after);
      }
    }
    console.log('36 minus 30',mode,change.filter(v=>v>0).length,change.length,ms(median(change)));
    console.log('after decode',mode,after.filter(v=>v>0).length,after.length,ms(median(after)));
    allAfter.push(...after);
  }
  console.log('after decode both',allAfter.filter(v=>v>0).length,allAfter.length,ms(median(allAfter)));
}
for(const mode of fixed?[]:sized?['one','serial','two']:['base','wide']){
  const group=trials.filter(t=>t.mode===mode);
  console.log(mode,JSON.stringify(stats(group)));
  const timed=stats(group.filter(t=>t.paced));
  console.log('timed',mode,timed.groups,timed.within,timed.last,timed.decode,timed.after);
  for(const paced of [true,false])for(const id of [10,44]){
    const subset=group.filter(t=>t.paced===paced&&t.id===id);
    if(paced)console.log('overlap',mode,id,subset.filter(t=>t.final.overlap>0).length,
      ...['overlap','remaining','draw'].map(k=>ms(median(subset.map(t=>t.final[k])))));
    const x=stats(subset);
    console.log([mode,paced,id,x.last,x.within,x.decode,x.after,x.outputs].join(' '));
  }
}
for(const option of fixed?[]:sized?['serial','two']:['wide']){
  const diff=[],groupSize=sized?3:2;
  for(let i=0;i<cases.length;i+=groupSize){
    const group=cases.slice(i,i+groupSize);
    const base=group.find(g=>g[0].mode===(sized?'one':'base')),wide=group.find(g=>g[0].mode===option);
    for(const [k,a] of base.entries()){
      const b=wide[k];
      assert.deepEqual([b.id,b.paced,b.order],[a.id,a.paced,a.order]);
      diff.push({id:a.id,paced:a.paced,ms:b.final.ack-a.final.ack,count:b.outputs-a.outputs});
    }
  }
  for(const subset of [diff,diff.filter(r=>r.paced),diff.filter(r=>!r.paced)]){
    console.log('paired',option,subset.length,subset.filter(r=>r.ms<0).length,ms(median(subset.map(r=>r.ms))));
  }
  for(const sign of [-1,0,1]){
    const subset=diff.filter(r=>r.paced&&Math.sign(r.count)===sign);
    if(subset.length)console.log('paced-count',option,sign,subset.length,subset.filter(r=>r.ms<0).length,
      ms(median(subset.map(r=>r.ms))));
  }
}
for(const change of [d=>d.rows.pop(),d=>d.rows[2][1]=0,d=>d.rows[5][4]=0,d=>d.rows[4][8]=0,
  d=>d.rows.at(-1)[11]=0,d=>d.report.us.wait++,d=>d.hashes[1]=d.hashes[2],d=>d.maps++]){
  const copy=structuredClone(tests[0]);change(copy);
  assert.throws(()=>verify(copy,tests[0]),assert.AssertionError);
}
console.log('sessions='+tests.length+' groups='+trials.length+' inputs='+sum(trials.map(t=>t.a.length))+' hashes='+trials.length+' invalid=8');
