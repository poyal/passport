// Recompute the offered schedule and receiver-to-canvas intervals.
// The 5K input consists of generated rectangles, not complete 5K frames.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cadence} from './cadence-89-27.mjs';
import {sum,median,pct95} from '../offline-61/replay.mjs';
const read=file=>JSON.parse(readFileSync(new URL(file,import.meta.url)));
const round=v=>Number(v.toFixed(3));
const means=rows=>rows[0].map((_,i)=>round(sum(rows.map(row=>row[i]))/rows.length/1000));
const stats=a=>[a.length,a.filter(v=>v<=120000).length,a.filter(v=>v<=150000).length,
  ...[median(a),pct95(a),Math.max(...a)].map(t=>round(t/1000))];
const show=(key,x)=>console.log(key,JSON.stringify(x));
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const plans=new Map();
const ref=read('pilot-89-19.json');
function check(all){
  assert.equal(all.length,20);
  const groups=[],long=[];
  for(const order of [1,2]){
    const trials=all.filter(t=>t.order===order);
    const base=ref.find(t=>t.order===order&&t.arm==='counted');
    assert.equal(trials.length,10);
    assert.deepEqual(trials.map(t=>t.pattern).sort(),
      ['continuous','continuous','r0','r3','r6','r9','s0','s3','s6','s9']);
    for(const t of trials){
      const key=order+'-'+t.pattern;
      if(!plans.has(key))plans.set(key,cadence(order,t.pattern));
      const {events,sizes,runs,items}=plans.get(key);
      assert.equal(t.inputs,913);
      assert.equal(t.bytes,sum(sizes));
      assert.equal(t.groups.length,runs.length);
      assert.equal(t.displayed,1+runs.length+sum(t.groups.map(g=>g.shown)));
      assert(digest(t.end));
      const continuous=t.pattern==='continuous';
      if(continuous||t.pattern.endsWith('0'))assert.equal(t.end,base.hashes.at(-1));
      for(const [i,g] of t.groups.entries()){
        const {begin,end}=runs[i];
        assert.equal(g.span,events[end-1][1]-events[begin][1]);
        assert.equal(g.bytes,sum(sizes.slice(begin,end)));
        assert.equal(g.count,end-begin);
        assert.equal(g.id,items[end/76*75-1].marker);
        assert(g.split.length===7&&g.split.every(Number.isSafeInteger)&&sum(g.split)===g.lag);
        for(const v of [g.first,g.lag,g.shown,g.decode,g.gap95,g.gapMax])assert(Number.isSafeInteger(v)&&v>=0);
        assert(g.gapMax>=g.gap95&&g.shown>1&&g.shown<=g.count);
        assert(digest(g.hash)&&digest(g.body));
        if(continuous||t.pattern.endsWith('0')){
          assert.equal(g.hash,base.hashes[continuous?22:i*2]);
          assert.equal(g.body,base.bodies[continuous?22:i*2]);
        }
        if(continuous){
          // 900 MVS updates, 11 internal raw-only separators. Exclude
          // the raw separators and count 899 intervals, through final ACK.
          const rate=round(899e6/(g.span+g.lag-g.first));
          long.push({order,rate,lag:round(g.lag/1000),gap95:round(g.gap95/1000),
            gapMax:round(g.gapMax/1000),shown:g.shown,decode:round(g.decode/1000)});
        }else{
          const pair=trials.find(v=>v.pattern===(t.pattern[0]==='r'?'s':'r')+t.pattern[1]);
          assert.equal(t.end,pair.end);
          assert.equal(g.hash,pair.groups[i].hash);
          assert.equal(g.body,pair.groups[i].body);
          groups.push({...g,order,pattern:t.pattern,op:i+1});
        }
      }
    }
  }
  return {groups,long};
}
function review(all){
  const {groups,long}=check(all);
  assert.equal(long.length,4);
  assert(long.every(t=>t.rate>=140&&t.lag<=120));
  assert.deepEqual(stats(groups.map(g=>g.lag)),[192,192,192,44.587,75.086,101.953]);
  show('continuous',long);
  assert.equal(groups.length,192);
  const describe=g=>({lag:stats(g.map(t=>t.lag)),split:means(g.map(t=>t.split)),
    maxGapMs:round(Math.max(...g.map(t=>t.gapMax))/1000),shown:sum(g.map(t=>t.shown))});
  show('all groups',describe(groups));
  for(const order of [1,2]){
    const subset=groups.filter(t=>t.order===order);
    const ids=[12,28,44,60];
    const table=ids.map(id=>[id,...ids.map((_,i)=>{
      const matched=subset.filter(t=>t.id===id&&t.op===3*(i+1));
      assert.equal(matched.length,2);
      return matched.map(v=>round(v.lag/1000));
    })]);
    show('id vs slot '+order,table);
  }
  for(const id of [12,28,44,60]){
    show('id '+id,describe(groups.filter(t=>t.id===id)));
  }
  for(const op of [3,6,9,12])show('slot '+op,describe(groups.filter(t=>t.op===op)));
  for(const k of ['r','s'])show('start '+k,describe(groups.filter(t=>t.pattern[0]===k)));
  show('worst',groups.toSorted((a,b)=>b.lag-a.lag).slice(0,5).map(t=>[t.order,t.pattern,t.id,t.op,t.lag,t.split]));
  return {groups,long};
}
if(import.meta.main){
  const all=read('cadence-89-27.json');
  review(all);
  for(const change of [
    a=>a.shift(),a=>a[0].inputs--,a=>a[0].groups[0].id++,
    a=>a[0].groups[0].split[0]++,a=>a[0].groups[0].span--,
    a=>a[0].groups[0].hash='0'.repeat(64),a=>a[1].end='1'.repeat(64),
    a=>a.find(t=>t.pattern==='r3').groups[3].body='2'.repeat(64)
  ]){
    const x=structuredClone(all);change(x);assert.throws(()=>check(x),assert.AssertionError);
  }
}
