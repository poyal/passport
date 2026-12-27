// Only synthetic in-memory updates. No sockets or displayed frames.
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {make,pack} from '../offline-63/patterns.mjs';
import {TrialHistory} from './app/history.ts';
import {detailReport,markerCheckpoint} from './app/load-stats.mjs';

const h=new TrialHistory(false);
const sample=[2,2,10000,1,3100,3800,4,3,2,12,10];
h.line('detail 1 '+sample.join(' '),'worker');
h.record(1,{fullTiles:8,partialTiles:5,refined:1,joinUs:4,mvsUs:10});
const row=h.rows.get(1);
assert.deepEqual(detailReport({1:row}).detailRows,[sample]);
for(const k of ['finishNs','directCount','waitNs','hits','longBits']){
  assert.throws(()=>detailReport({1:{...row,[k]:undefined}}));
}
for(const change of [{tileCopies:14},{joinUs:2},{mvsUs:9},{symbols:129},{endings:3}]){
  assert.throws(()=>detailReport({1:{...row,...change}}));
}
for(const [index,value] of [[0,1],[1,0],[2,5000],[3,3],[4,-1],[5,7100],[7,5],[8,5],[9,25],[10,0]]){
  h.line('detail 2 '+sample.with(index,value).join(' '),'worker');
}
for(const entry of [sample.slice(1),sample.concat(1),sample.with(0,'1e3')])
  h.line('detail 2 '+entry.join(' '),'worker');
h.line('detail 1 '+sample.join(' '),'worker');
assert.equal(h.summary().invalid,14);
assert.equal(h.rows.size,1);
console.log('detail parser invalid=14 cross-checks=10');
if(process.argv[2]){
  const w=512,n=w*w/64;
  const end='01101101',tag=pack('0'+'10100010'.repeat(n/2)+end);
  const prefix=Buffer.from([0,64,64,0,0,0]);
  prefix.writeUIntBE(6+tag.length,3,3);
  const copy=Buffer.concat([prefix,tag,pack('0100100010'.repeat(n/2)+end)]);
  // Each refinement has one 10-bit coefficient, then two end symbols.
  const long=Buffer.concat([Buffer.from([1,64,64]),
    pack('0100000001101000000101001010'.repeat(n)+'011011010111011001110011')]);
  const body=[make('mixed',w,w),long,copy,make('repeat',w,w),make('partial',w,w)];
  const word=(...v)=>{const b=Buffer.alloc(4*v.length);v.forEach((x,i)=>b.writeUInt32LE(x,i*4));return b;};
  const input=Buffer.concat([word(0x34375250,w,w,1),...body.flatMap(b=>[word(1,0,0,w,w,1011,b.length),b])]);
  const env={SystemRoot:process.env.SystemRoot};
  for(const f of ['TUNED','LEAN','STAGES','CREDITS','SHAPES','PACKED','SPARSE','PATHS','DETAIL'])
    env['PASSPORT_LAB_'+f]='1';
  const launch=(exe,flags={})=>{
    const r=spawnSync(exe,[],{input,env:{...env,...flags},windowsHide:true,timeout:30000});
    if(r.error)throw r.error;
    assert.equal(r.stdout.length,0);
    return r;
  };
  const job=launch(process.argv[2]);
  assert.equal(job.status,0,String(job.stderr));
  const trace=new TrialHistory(false);
  for(const line of String(job.stderr).trim().split(/\r?\n/))trace.line(line,'worker');
  assert.equal(trace.summary().invalid,0);
  const t=Object.fromEntries(trace.rows);
  const markers=[{id:12,credit:[3],batch:{count:2}}];
  const {detailRows,detailSummary:s}=detailReport(t,markers);
  assert.equal(detailRows.length,5);assert.equal(s.all.inputs,5);
  assert.equal(s.all.tileCopies,n/2);assert.equal(s.large.drains,n/2);
  assert.equal(s.large.directCount,n/2);
  assert.equal(s.partial.tileCopies,0);assert.equal(s.large.symbols,0);
  assert.equal(s.moving.inputs,2);
  assert.deepEqual(detailRows[1].slice(6),[3*n,2*n,2*n,8*n,10*n]);
  assert.equal(s.moving.longBits,10*n);
  assert.equal(t[4].tileCopies+t[4].drains+t[4].symbols,0);
  let bytes=0;
  body.forEach((b,i)=>t[i+1].mvsBytes=bytes+=b.length);
  const saved=markerCheckpoint(t,markers,true);
  assert.deepEqual(saved.detailRows,detailRows.slice(0,3));
  assert.deepEqual(saved.detailSummary.moving,s.moving);
  assert(!('detailRows' in markerCheckpoint(t,markers)));
  for(const [k,v] of [['DETAIL','0'],['PATHS','0'],['SPARSE','0'],['PRIORITY','1'],['CHROMA','1']])
    assert.equal(launch(process.argv[2],{['PASSPORT_LAB_'+k]:v}).status,2);
  for(const exe of process.argv.slice(3))assert.equal(launch(exe).status,2);
  console.log(JSON.stringify(s));
}
