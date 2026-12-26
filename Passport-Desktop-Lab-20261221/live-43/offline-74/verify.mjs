import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const load=async name=>JSON.parse(await readFile(new URL(name,import.meta.url),'utf8'));
const p=await load('performance.json');
const eq=assert.equal;
const list=assert.deepEqual;
const order=[10,15,30];
const sample=r=>{
  assert(Number.isFinite(r.maxMs)&&r.p50Ms>=0&&r.p50Ms<=r.p95Ms&&r.p95Ms<=r.maxMs);
};
function frame(r,soak=false){
  eq(r.warmup,36);eq(r.frames,soak?216000:120);
  eq(r.frames+r.warmup,r.lastSerial);
  eq(r.frames,r.draws+r.unchanged+r.merged);
  eq(r.hidden*10,r.frames);eq(r.rectangles*4,r.frames*5);
  assert(r.overlap>=11&&r.merged>0&&r.bytes>=0&&r.snapshotBytes>=0);
  if(soak){
    eq(r.seconds,7200);eq(r.width,1280);eq(r.half,1);
    assert(r.elapsedMs>=7199900&&r.draws>0&&r.unchanged>0);
    assert(r.growthBytes<32*1024**2&&r.handleDelta<=2);
    assert(r.bytes<r.frames*r.width*720);
  }
}
function protocol(r){
  eq(r.rejected,16);
  list(r.fallback,{cells:600,output:1,identical:true});
  list(r.odd.map(e=>e.half),[0,1]);
  for(const f of r.odd){
    eq(f.hidden,241);eq(f.merged,240);
    assert(f.sparse>0&&f.sparse<f.full/20);eq(f.duplicate,0);list(f.cadence,[4,8,16]);
  }
  pipe(r.pipe);
}
function pipe(r){
  list([r.width,r.height,r.outputWidth,r.outputHeight],[5120,2880,2560,1440]);
  eq(r.fullBytes,14745600);
  for(const m of [r.mixed,r.corner]){eq(m.n,60);sample(m);}
  eq(r.burst.updates,30);eq(r.burst.draws,1);
  assert(r.corner.bytes<r.mixed.bytes);
}
function tabs(r,long=false){
  eq(r.started,7);eq(r.ended,7);eq(r.alive,0);eq(r.peak,5);
  assert(r.rejected>=2);eq(r.crossWindowRejected,1);
  eq(r.helpersStarted,r.apple?7:0);eq(r.helpers,0);
  eq(r.delivered,r.full+r.sparse+r.empty);
  assert(r.full>=6&&r.sparse&&r.bytes<r.fullBytes&&r.merged>0);
  eq(r.hidden.mode,'hidden');eq(r.hidden.created,2);eq(r.hidden.shown,0);eq(r.hidden.focused,0);
  eq(r.sshSessions,1);eq(r.crash,1);eq(r.reload,1);
  const checks=long?75:0;
  eq(r.switches,36+3*checks);eq(r.samples,20+2*checks);
  eq(r.sftpListings,14+checks);eq(r.fileRevisits,12+checks);eq(r.minuteChecks,checks);
  if(long){
    assert(r.holdMs>=4500000);
    eq(r.memoryKiB.length,15);
    assert(r.memoryKiB.every(x=>Number.isFinite(x)&&x>0));
  }
  if(!r.apple){
    eq(r.rfb.started,7);eq(r.rfb.ended,7);eq(r.rfb.errors,0);
    assert(r.rfb.zlib>0&&r.rfb.mvs>0&&r.rfb.raw>0&&r.rfb.fragmented>0);
  }
}
function pace(rows){
  list(rows.map(r=>r.hz),order);
  for(const r of rows){
    eq(r.total,90);eq(r.last,90);eq(r.delivered+r.merged,90);
    eq(r.fromScheduled.n,r.delivered);eq(r.fromWrite.n,r.delivered);eq(r.writeDrift.n,90);
    for(const a of [r.fromScheduled,r.fromWrite,r.writeDrift])sample(a);
    assert(r.finalMs>0);
  }
}
function motion(rows,stages=true){
  list(rows.map(r=>r.hz),order);
  for(const r of rows){
    eq(r.updates,90);eq(r.commits+r.merged,90);
    eq(r.pixelChecks,r.commits+1);eq(r.extraCommits,0);eq(r.idleMs,1200);
    sample(r.fromScheduled);sample(r.fromSocketWrite);
    if(stages)for(const m of [r.beforeIpc,r.ipc,r.draw])sample(m);
  }
}
list(p.branches.map(x=>x.trial),[74,75,76,77]);
list(p.copyBarriers,{identical:24,rejected:24});
list(p.viewer,{tests:57,intervals:10000,stressEdges:157601,nativeSessions:2,raw:64,zlib:64,mvsFull:132,mvsPartial:4,invalid:2});
for(const row of p.branches)assert.match(row.commit,/^[a-f0-9]{40}$/);
eq(p.reference.length,2);
for(const ref of p.reference)list(ref,{frames:751,states:60,cacheWrites:70656,invalid:12});
for(const rows of [p.burst74,p.burst76]){
  list(rows.map(r=>[r.width,r.half]),[[1280,0],[1280,1],[5120,0],[5120,1]]);
  for(const r of rows)frame(r);
}
for(const r of p.macBursts)frame(r);
for(const r of [p.worker76,...p.macWorkers])protocol(r);
list(p.windowsPairs.map(r=>r.version),[1,2,2,1,2,1,1,2]);
for(const r of p.windowsPairs)pipe(r);
for(const r of [p.paced75,p.paced76]){pace(r['5120']);pace(r.motion);}
pace(p.macPaced76);
motion(p.windowsCanvas76,false);motion(p.windowsCanvas77);motion(p.macCanvas77);
list(p.windowsAhead.map(r=>r.ahead),[0,1,1,0,1,0,0,1]);
for(const r of p.windowsAhead)motion(r.trials);
for(const r of [...p.windowsE2E,...p.macE2E])tabs(r);
eq(p.windowsE2E.filter(r=>r.apple).length,1);
eq(p.macE2E.length,2);eq(p.windowsE2E.length,3);
eq(p.automaticClose.live,false);eq(p.automaticClose.ended,1);
eq(p.automaticClose.helpers,0);eq(p.automaticClose.alive,0);
assert(p.automaticClose.delivered>0);
if(!process.argv.includes('--short')){
  const s=await load('stability.json');
  const b=s.bulk;
  eq(b.bulk,true);eq(b.frames,216000);eq(b.syncs,1800);eq(b.isolatedFailures,3);
  eq(b.cacheChecks,54000);assert(b.elapsedMs>=7199900&&b.handleDelta<=2);
  eq(s.engines.length,3);
  for(const r of s.engines)frame(r,true);
  eq(s.windows.length,3);eq(s.mac.length,2);
  for(const r of [...s.windows,...s.mac])tabs(r,true);
  eq(s.memory.length,8);eq(s.rapid.length,2);
  eq(s.profile.profileRounds,75);eq(s.profile.alive,0);
  for(const r of s.rapidRuns){
    eq(r.profileRounds,75);eq(r.alive,0);eq(r.ended,8);eq(r.started,8);
    eq(r.rfb.errors,0);eq(r.samples,171);
  }
  const [silent,echo]=s.rapid;
  for(const rows of s.rapid){
    eq(rows.length,9);
    eq(rows[5].stage,'round-75');eq(rows[6].stage,'hidden-60s');
    eq(rows[7].stage,'closed-before-reload');
    eq(rows[7].attached.screen,0);
    assert(rows.slice(0,7).every(r=>r.attached.screen===7));
    eq(rows[5].dom.nodes,rows[6].dom.nodes);
  }
  eq(silent[1].dom.nodes,silent[5].dom.nodes);
  eq(silent[0].attached.terminal,silent[5].attached.terminal);
  assert(echo[5].attached.terminal>echo[0].attached.terminal);
  eq(s.memory[5].heap.backingStorageSize,s.memory[6].heap.backingStorageSize);
  list(s.controls.map(c=>c.screens),[0,4]);
  for(const c of s.controls){
    eq(c.cycles,75);eq(c.workers,0);eq(c.sshSessions,1);
    assert(c.holdMs>=450000&&c.holdMs<455000);
    eq(c.readings.length,7);eq(c.readings.at(-1).label,'after-60s');
    eq(c.delivered>0,c.screens===4);
    for(const e of c.readings)assert(e.usedSize>0&&e.nodes>0&&e.usage.Tab.privateKiB>0);
  }
  motion(s.soloWindows);
}
console.log(process.argv.includes('--short')?'short=verified':'short=verified stability=verified');
