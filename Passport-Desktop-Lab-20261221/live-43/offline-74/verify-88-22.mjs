// Only synthetic loopback trials. Pixel readback is a measurement, never a viewer setting.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {median,pct95,sum} from '../offline-61/replay.mjs';
import {windowFor} from './bursts-88-19.mjs';
import {analyzeCase} from './queue-88-20.mjs';
const load=async name=>JSON.parse(await readFile(new URL('./'+name+'-88-22.json',import.meta.url)));
const trials=[...await load('marks'),...await load('warm')];
const order=['28 read 0','28 read 1','28 skip 1','28 skip 0',
  '44 skip 0','44 skip 1','44 read 1','44 read 0',
  '28 read 0','28 read 1','44 read 1','44 read 0',
  '28 warm 0','28 warm 1','44 warm 1','44 warm 0'];
assert.equal(trials.length,order.length);
const ms=v=>Number((v/1000).toFixed(2));
const q=a=>[median(a),pct95(a)].map(ms);
const digests=new Map(),groups=new Map(),delays={warm:new Map(),read:new Map()};
const firstTwo=[],later=[],warmMotion=[];
const slow=[[],[]];
let reads=0,checked=0,outputs=0;
for(const [index,t] of trials.entries()){
  const read=t.strip!=='skip',switched=index>=8&&index<12,rgb=Number(!!t.rgb);
  if(t.strip==='warm'){
    assert.deepEqual(t.warm.map(a=>a.length),[2,2]);
    assert(t.warm.flat().every(v=>Number.isSafeInteger(v)&&v>=0));
  }else assert.equal(t.warm,undefined);
  const [first,strip,r]=order[index].split(' ');
  assert.deepEqual([t.mode,t.strip,rgb,t.option,t.split,t.started,t.ended,t.cases.map(c=>c.marker)],
    [switched?'switch':'steady',strip,+r,'normal',0,2,2,[+first,72-first]]);
  const label=[t.mode,t.strip,rgb?'rgb':'plain'].join('-');
  if(!groups.has(label))groups.set(label,{marks:[],foreground:[],after:[],readUs:[],newest:[],hidden:0,keys:[],last:[]});
  const g=groups.get(label);
  assert.equal(t.delivered+t.merged,209);
  assert.equal(t.delivered,sum(t.cases.map(c=>c.outputs.length)));
  for(const c of t.cases){
    const {marker,inputs,prefix,paints,transfer}=c;
    const w=windowFor(marker);
    assert.equal(prefix,w.prefix.length);
    const ids=w.groups.map(([id])=>prefix+id);
    assert.equal(ids.length,12);
    assert.equal(ids.at(-1),inputs.length);
    assert.deepEqual(inputs.map(i=>i[6]?'L':'P'),w.prefix.concat(w.seq));
    assert.equal(c.early,0);
    analyzeCase(c);
    assert.equal(transfer.length,c.outputs.length);
    assert.deepEqual(paints.map(p=>p[0]),c.outputs.map(o=>o[0]));
    if(!digests.has(marker))digests.set(marker,c.checks[0]);
    const hash=digests.get(marker);
    assert.match(hash,/^[0-9a-f]{64}$/);
    assert.deepEqual(c.checks,[hash,hash,hash]);
    const mid=prefix+Math.floor(w.seq.length/2);
    if(switched){
      assert(c.background>=prefix&&c.background<inputs.length);
      assert(c.outputs.every(o=>o[10]<inputs[mid][0]||o[10]>=inputs.at(-1)[4]));
    }else assert.equal(c.background,null);
    let reduced=0;
    for(const [j,p] of paints.entries()){
      assert(p.length===(read?6:4)&&p.every(x=>Number.isSafeInteger(x)&&x>=0));
      const [id,,,hidden,count,elapsed]=p;
      assert(hidden===0||hidden===1);
      if(!switched&&id>prefix)assert.equal(hidden,0);
      const row=transfer[j];
      assert.equal(row.length,rgb?20:18);
      assert(row.every(x=>Number.isSafeInteger(x)&&x>=0));
      assert(row[2]===0&&row[17]>=row[16]&&row[16]>=row[15]&&row[15]>=c.outputs[j][9]);
      if(rgb){
        assert([0,1].includes(row[19]));
        assert(row[19]?row[18]>row[0]:row[18]===row[0]);
        reduced+=row[19];
      }
      if(read){
        assert.equal(count,ids.filter(m=>m<=id).length);
        g.readUs.push(elapsed);
        if(strip==='read')(j<2?firstTwo:later).push(elapsed);
        if(strip==='warm'&&id>prefix)warmMotion.push(elapsed);
        reads++;
      }
      if(id>prefix)g.newest.push(row[17]-inputs[id-1][0]);
      outputs++;
    }
    assert.equal(Number(reduced>0),rgb);
    for(const [k,id] of ids.entries()){
      const j=paints.findIndex(p=>read?p[4]>=k+1:p[0]>=id);
      assert(j>=0&&paints[j][0]>=id&&(j===0||paints[j-1][0]<id));
      const age=transfer[j][17]-inputs[id-1][0];
      assert(age>=0);
      const key=[first,marker,id].join('/');
      assert(!g.keys.includes(key));
      g.keys.push(key);
      g.marks.push(age);
      if(k===11)g.last.push(age);
      if(paints[j][3])g.hidden++;
      if(switched&&id>mid)g.after.push(age);
      else if(!paints[j][3])g.foreground.push(age);
      if(read)checked++;
      if(strip==='warm'&&age>150000){
        const [start,,,,decoded]=inputs[id-1],snap=c.outputs[j][2],packed=c.outputs[j][7];
        const parts=[decoded-start,snap-decoded,packed-snap,transfer[j][17]-packed];
        assert(parts.every(x=>x>=-1)&&sum(parts)===age);
        slow[rgb].push(parts);
      }
      if(read&&!switched){
        if(!delays[strip].has(key))delays[strip].set(key,[]);
        delays[strip].get(key)[rgb]=age;
      }
    }
  }
}
assert.equal(new Set(digests.values()).size,2);
assert.equal(checked,288);
assert.equal(groups.size,8);
for(const [key,g] of groups){
  assert.equal(g.marks.length,48);
  const stats={ack:q(g.marks),within150:g.marks.filter(n=>n<=150000).length,last:q(g.last),
    newest:q(g.newest),outputs:g.newest.length,hidden:g.hidden,foreground:[g.foreground.length,...q(g.foreground)],
    after:g.after.length?[g.after.length,...q(g.after)]:[],reads:g.readUs.length,
    readUs:g.readUs.length?[median(g.readUs),pct95(g.readUs),Math.max(...g.readUs)]:[]};
  console.log(key,JSON.stringify(stats));
}
for(const [label,values] of Object.entries(delays)){
  assert.equal(values.size,48);
  const delta=Array.from(values.values(),([a,b])=>b-a);
  assert(delta.every(Number.isSafeInteger));
  console.log(label,'RGB minus plain',q(delta),'faster',delta.filter(x=>x<0).length);
}
for(const [label,a] of Object.entries({firstTwo,later,warmMotion}))
  console.log(label,a.length,'read µs min/median/max',Math.min(...a),median(a),Math.max(...a));
for(const [rgb,rows] of slow.entries()){
  const totals=[0,1,2,3].map(i=>sum(rows.map(r=>r[i])));
  console.log('late marks',rgb,rows.length,'mean ms',totals.map(x=>ms(x/rows.length)),
    'largest segment counts',totals.map((_,i)=>rows.filter(r=>r.indexOf(Math.max(...r))===i).length));
}
console.log({runs:trials.length,outputs,reads,checked,hashes:trials.length*6});
