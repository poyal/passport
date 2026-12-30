// Reconstruct relative clocks from archived short trials, not from the 15-minute run.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {TrialHistory} from './app/history.ts';
import {markerCollector,markerSplit,readMarkerStages} from './app/observe.mjs';
import {paintCheckpoints} from './app/checkpoint-89.mjs';
import {median,pct95,idAt,phase} from '../offline-61/replay.mjs';

const runs=[1,2,3].map(n=>JSON.parse(readFileSync(new URL('./live-89-21-'+n+'.json',import.meta.url))));
const ledger=new TrialHistory(true);
const offset=1234567000;
ledger.offsetUs=offset;
const sandbox={desktopLabTrace:ledger,setTimeout};
const read=runInNewContext('('+readMarkerStages.toString()+')',sandbox);
let calls=0;
const app={async evaluate(fn,ids){
  assert.equal(fn,readMarkerStages);
  assert(ids.length<=12);
  calls++;
  return structuredClone(await read({},ids));
}};
const first=2000000;
const durations=['toHeader','assembly','toMain','toWorker','decode','ready','toApp','paint'];
const total=a=>a.reduce((s,n)=>s+n,0);
let serial=0,count=0;
for(let round=0;round<120;round++){
  const run=runs[round%runs.length],hits=[];
  const {stages,collect}=markerCollector(app,paintCheckpoints());
  for(let i=0;i<4;i++){
    const marked=[],paints=[];
    for(const row of run.rows.slice(12*i,12*i+12)){
      // About 6,000 inputs per round. Force eviction of early chart rows
      // before joining them with the observed Mac timestamp at the end.
      for(let j=0;j<124;j++)ledger.record(++serial,{input:0});
      serial++;
      const t=row.timing,del=row.delivery;
      const wanted=[...durations.map(k=>t[k]),del.ipcMs,del.drawMs];
      const a=first+serial*100;
      const [begin,received,input,start,done,packed,output]=Array.from({length:7},(_,j)=>a+total(wanted.slice(1,j+1)));
      const tick=n=>n*1000-offset;
      ledger.record(serial,{begin:begin-6,received:received-3,input:input-2,start,done,packed,output:output+4,
        beginTick:tick(begin),endTick:tick(received),inputTick:tick(input),outputTick:tick(output)});
      const when=output+t.paint,drawn=Math.floor(when);
      const hit={serial,when,drawn,received:drawn-del.drawMs,posted:drawn-del.drawMs-del.ipcMs};
      hits.push({hit,origin:a-t.toHeader,wanted,ms:row.ms});
      marked.push(serial);
      paints.push([serial,del.ipcMs+del.drawMs]);
    }
    await collect({sequence:i+1,paints,omitted:0,marked});
  }
  await collect({sequence:5,paints:[],omitted:0,marked:[]},true);
  assert(!ledger.rows.has(hits[0].hit.serial));
  assert.equal(Object.keys(stages).length,48);
  for(const {hit,origin,wanted,ms} of hits){
    const split=markerSplit(stages,hit,origin);
    assert.deepEqual(split,wanted);
    assert(Math.abs(total(split.slice(0,8))-ms)<.11);
    count++;
  }
}
assert.equal(calls,480);
assert.equal(count,5760);
assert.equal(ledger.rows.size,4096);
const ids=[1,serial-1,serial];
const last=await app.evaluate(readMarkerStages,ids);
assert.deepEqual(Object.keys(last),[String(serial)]);
assert.deepEqual(ledger.aligned(ids)[serial],ledger.aligned()[serial]);
assert.equal(markerSplit(last,{serial:1},42),null);
assert.equal(markerSplit(last,{serial,when:42,drawn:42,received:44,posted:40},0),null);
assert.equal(markerSplit(last,undefined,0),null);
ledger.offsetUs=null;
assert.deepEqual(await app.evaluate(readMarkerStages,[serial]),{});
for(const marked of [[2],[1,1],Array(49).fill(1)]){
  const {collect}=markerCollector(app,paintCheckpoints());
  await assert.rejects(()=>collect({sequence:1,paints:[[1,1]],omitted:0,marked}),assert.AssertionError);
}
console.log('short trial measurements',144,'replayed marks',count,'inputs',serial,'retained',ledger.rows.size);

// Compare like-for-like IDs. The long trial contains totals, not per-marker stages.
const long=JSON.parse(readFileSync(new URL('./live-89-22.json',import.meta.url)));
assert(long.rounds.every(r=>r.reason==='complete'&&!r.splits));
const same=runs.filter(d=>d.arm==='band');
const minute=long.result.inputs*60000/long.result.durationMs;
const short=total(same.map(r=>r.history.last))*60000/total(same.map(r=>r.traffic.ms));
console.log('inputs/min',short.toFixed(1),minute.toFixed(1),'ratio',(minute/short).toFixed(2));
const sustained=long.rounds.flatMap(t=>t.ms.map((ms,i)=>({ms,id:idAt(i)}))).filter(t=>phase(t.id)==='sustained');
const focus=[10,28,44];
for(const id of focus){
  const brief=same.flatMap(d=>d.rows.filter(t=>t.id===id));
  const seen=sustained.filter(t=>t.id===id).map(t=>t.ms);
  console.log('mark',id,'brief',brief.map(t=>t.ms),'long',median(seen),pct95(seen),seen.filter(v=>v>150).length);
}
const repeated=sustained.filter(t=>focus.includes(t.id)),other=sustained.filter(t=>!focus.includes(t.id));
const sizes=rows=>[rows.length,rows.filter(t=>t.ms>150).length];
assert.deepEqual([sizes(repeated),sizes(other)],[[45,10],[135,2]]);
console.log('late in target group',sizes(repeated),'others',sizes(other));
