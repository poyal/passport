// Validate the diagnostic receiver on known synthetic inputs, or just the
// counters and parser when invoked without a native executable.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {TrialHistory} from './app/history.ts';
import {pathSummary} from './app/load-stats.mjs';
import {make,pack} from '../offline-63/patterns.mjs';

const h=new TrialHistory(false);
h.line('paths 1 8 7 5 4 8 12 4 7 6 5 2','worker');
h.record(1,{mvsUs:10,fullRects:1,partialRects:1,smallRects:0});
const rows=Object.fromEntries(h.rows);
const m=pathSummary(rows,[{id:12,credit:[1],batch:{count:1}}]);
assert.deepEqual(m.all,m.moving);
assert.equal(m.all.unitHits,4);
assert.throws(()=>pathSummary({1:{...rows[1],mvsUs:6}}));
assert.throws(()=>pathSummary({1:{...rows[1],unitHits:undefined}}));
assert.equal(h.summary().invalid,0);
for(const s of ['8 7 5 6 8 12 4 7 6 5 2','8 7 5 4 108 12 4 7 6 5 2',
  '8 7 5 4 8 12 3 7 6 5 2','8 7 5 4 8 12 8 7 6 5 2','8 7 5 4 8 12 4 7 8 5 2',
  '8 7 5 4 8 12 4 7 6 5 -2','8 7 5 4 8 12 4 7 6 5','8 7 5 4 8 12 4 7 6 5 2 1']){
  h.line('paths 2 '+s,'worker');
}
assert.equal(h.summary().invalid,8);
assert.equal(h.rows.size,1);
console.log('invalid=8 bounds=2');
if(process.argv[2]){
  const w=5120,height=2880,tiles=w*height/64,keep=w/8*9;
  const bits='00'.repeat(keep)+('0100000000'+'00'.repeat(8)).repeat((tiles-keep)/9);
  const sparse=Buffer.concat([Buffer.from([1,0,0]),pack(bits+'011011010111011001110011')]);
  const word=(...xs)=>{const b=Buffer.alloc(4*xs.length);xs.forEach((v,i)=>b.writeUInt32LE(v,i*4));return b;};
  const body=[make('mixed',w,height,886),make('texture',w,height,886),sparse,
    make('mono',w,height),make('repeat',w,height),make('partial',w,height)];
  const input=Buffer.concat([word(0x34375250,w,height,1),...body.flatMap(b=>[word(1,0,0,w,height,1011,b.length),b])]);
  const env={SystemRoot:process.env.SystemRoot};
  for(const flag of ['TUNED','LEAN','STAGES','CREDITS','SHAPES','PACKED','SPARSE','PATHS'])env['PASSPORT_LAB_'+flag]='1';
  const job=spawnSync(process.argv[2],[],{input,env,windowsHide:true,timeout:30000});
  if(job.error)throw job.error;
  assert.equal(job.status,0,String(job.stderr));assert.equal(job.stdout.length,0);
  const history=new TrialHistory(false);
  for(const line of String(job.stderr).trim().split(/\r?\n/))history.line(line,'worker');
  assert.equal(history.summary().invalid,0);
  const t=Object.fromEntries(history.rows);
  const summary=pathSummary(t,[{id:10,batch:{count:3},credit:[3]}]);
  assert.equal(summary.all.inputs,6);assert.equal(summary.moving.inputs,3);
  assert.equal(t[1].unitHits,tiles*4/5);assert.equal(t[2].unitHits,tiles);
  assert(t[1].acBlocks>0&&t[2].acBlocks>t[1].acBlocks);
  assert.equal(t[3].narrow,(tiles-keep)/9);
  assert.equal(t[3].refined+t[3].skipped,tiles);
  assert.equal(t[4].parsed,0);assert.equal(t[5].parsed,1);
  assert.equal(t[6].refined,tiles*3/4);assert.equal(t[6].narrow,0);
  for(const [i,r] of Object.entries(t)){
    console.log('input',i,JSON.stringify({dc:r.dcReads,hits:r.unitHits,blocks:r.acBlocks,
      skipped:r.skipped,narrow:r.narrow,refined:r.refined,wait:r.spaceUs,finish:r.joinUs}));
  }
}
