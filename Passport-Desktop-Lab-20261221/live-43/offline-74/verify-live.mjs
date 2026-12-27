// Offline only. Do not launch the app or contact a host from this check.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {report,checkTarget,batchWindow,batchQueue,priorActivity} from './app/observe.mjs';

const names=['toHeader','assembly','toMain','toWorker','decode','ready','toApp','paint'];
const exact=(o,keys)=>assert.deepEqual(Object.keys(o).sort(),[...keys].sort());
function checkRun(r,n){
  assert.equal(r.trial,n);
  const traced=r.timedFrames!==undefined;
  exact(r,['trial','preview','clock','valid','rows','summary',...(traced?['timedFrames']:[])]);
  const {preview:p,clock:c,rows}=r;
  exact(p,['live','delivered','ended','helpers','alive']);
  assert(p.live&&Number.isInteger(p.delivered)&&p.delivered>0);
  assert.deepEqual([p.ended,p.helpers,p.alive],[1,0,0]);
  exact(c,['startRtt','endRtt','skew']);
  assert(r.valid&&Math.abs(c.skew)<15&&[c.startRtt,c.endRtt].every(v=>v>=0&&v<25));
  assert.equal(rows.length,48);
  for(const [i,row] of rows.entries()){
    const {id,ms,source,timing}=row;
    exact(row,['id','source','ms',...(timing?['timing']:[])]);
    assert.equal(id,16*Math.floor(i/12)+i%12+1);
    assert.equal(typeof source,'boolean');
    assert(ms===null||Number.isFinite(ms)&&ms>=0);
    if(!timing)continue;
    assert(traced&&ms!==null);
    exact(timing,[...names,'merged','queueLowerMs']);
    assert(Object.values(timing).every(Number.isFinite));
    assert(Number.isInteger(timing.merged)&&timing.merged>=0&&timing.queueLowerMs>=-1);
    assert(Math.abs(names.reduce((sum,key)=>sum+timing[key],0)-ms)<0.11);
  }
  assert.deepEqual(report(rows),r.summary);
  if(traced)assert(Number.isInteger(r.timedFrames)&&r.timedFrames>0&&rows.some(row=>row.timing));
}
const target='hostname 192.0.2.1\r\nuser lab\r\n';
checkTarget(target,'192.0.2.1','lab');
assert.throws(()=>checkTarget(target,'192.0.2.2','lab'));
assert.throws(()=>checkTarget(target,'192.0.2.1','another'));
const edge=report([{id:10,source:true,ms:849.9},{id:11,source:true,ms:850},
  {id:12,source:false,ms:1},{id:17,source:true,ms:null}]);
assert.deepEqual(edge.all,{total:4,confirmed:3,shown:2,timely:1,p50:850,p95:850,max:850});
assert.equal(edge.transition.p50,null);
const batch={
  1:{begin:0,received:1,input:2,start:3,done:6,prior:0},
  2:{begin:6,received:7,input:8,start:9,done:18},
  3:{begin:19,received:20,input:21,start:22,done:27,prior:1}
};
assert.deepEqual(batchWindow(batch,3),{count:2,beginSpan:13,decodeSpan:18,decodeWork:14});
assert.deepEqual(batchWindow(batch,1),{count:1,beginSpan:0,decodeSpan:3,decodeWork:3});
assert.equal(batchWindow({3:batch[3]},3),null);
assert.equal(batchWindow({1:{...batch[1],prior:1}},1),null);
assert.deepEqual(batchQueue(batch,1),{known:0,maximum:null,firstLowerMs:null,priorDecodeOverlapMs:null});
assert.deepEqual(batchQueue({...batch,2:{...batch[2],queued:-1},3:{...batch[3],queued:17}},3),
  {known:1,maximum:17,firstLowerMs:null,priorDecodeOverlapMs:0});
assert.deepEqual(batchQueue({...batch,1:{...batch[1],done:11},2:{...batch[2],queued:23},3:{...batch[3],queued:0}},3),
  {known:2,maximum:23,firstLowerMs:23,priorDecodeOverlapMs:5});
assert.equal(batchQueue({3:batch[3]},3),null);
const history={...batch,3:{...batch[3],prior:2}};
assert.deepEqual(priorActivity(history,3,4),{intervalMs:15,priorSubmitMs:11,count:2});
assert.deepEqual(priorActivity({...history,2:{...batch[2],done:21}},3,15.5),
  {intervalMs:3.5,priorSubmitMs:3.5,count:1});
assert.deepEqual(priorActivity(history,3,18),{intervalMs:1,priorSubmitMs:0,count:0});
assert.equal(priorActivity(history,3,20),null);
assert.equal(priorActivity({...history,1:{...batch[1],done:10}},3,4),null);
assert.equal(priorActivity({3:history[3]},3,4),null);
for(const n of [79,80]){
  const row=JSON.parse(await readFile(new URL('live-'+n+'.json',import.meta.url),'utf8'));
  checkRun(row,n);
  const invalid=structuredClone(row);
  invalid.rows[0].id=2;
  assert.throws(()=>checkRun(invalid,n));
  const {all,still,sustained}=row.summary;
  assert.equal(all.timely,48);
  const motion=row.rows.filter(x=>x.id%16>=10);
  assert(motion.every(x=>x.ms>150));
  if(n===80){
    assert.equal(row.rows.filter(r=>r.timing).length,48);
    assert(motion.every(x=>x.timing.merged>0));
    const metric=fn=>report(motion.map(x=>({...x,ms:fn(x)}))).all;
    assert.equal(metric(x=>x.timing.paint).p50,11.9);
    assert.equal(metric(x=>x.ms-x.timing.paint).p50,526.4);
    assert.equal(metric(x=>x.ms-x.timing.toHeader).p50,84.4);
    assert.equal(metric(x=>x.timing.toHeader).p50,445.8);
    assert.equal(metric(x=>x.timing.merged).max,38);
    invalid.rows[0].id=1;
    invalid.rows[1].timing.decode+=1;
    assert.throws(()=>checkRun(invalid,n));
  }
  console.log(n,'shown',all.shown,'timely',all.timely,'still P50',still.p50,
    'motion P50/P95',sustained.p50,sustained.p95,'timed',row.rows.filter(r=>r.timing).length);
}
