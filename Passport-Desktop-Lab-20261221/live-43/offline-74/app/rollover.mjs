// Hidden, offline, synthetic Apple helper. Two simultaneous sessions, then a new one.
import assert from 'node:assert/strict';
import {mkdtemp,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {_electron as electron,expect} from '@playwright/test';
import {batchWindow,stageBreakdown} from './observe.mjs';
import {collectHandoff,handoffSnapshot} from './handoff-89.mjs';
const slot=process.argv.includes('--slot'),handoff=process.argv.includes('--handoff');
assert.deepEqual(process.argv.slice(2),[...(handoff?['--handoff']:[]),...(slot?['--slot']:[])]);
assert(!slot||handoff);
const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const dir=await mkdtemp(join(root,'run-'));
const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),
  PASSPORT_E2E_WINDOW_MODE:'hidden',PASSPORT_DISABLE_UPDATE_CHECK:'1'};
for(const k of Object.keys(env))if(k.startsWith('PASSPORT_LAB_'))delete env[k];
delete env.ELECTRON_RUN_AS_NODE;delete env.PASSPORT_DEV_URL;
Object.assign(env,{PASSPORT_LAB_SOURCE:'apple-rollover',PASSPORT_LAB_PIPELINE:'1',PASSPORT_LAB_STAGES:'1'});
if(handoff)for(const k of ['HANDOFF','FLOW','COMPACT','REGIONS','STABLE','TUNED','LEAN','CREDITS','SHAPES','PARTIAL_COPIES'])
  env['PASSPORT_LAB_'+k]='1';
if(slot)env.PASSPORT_LAB_SLOT='1';
const app=await electron.launch({args:[root],env,timeout:25000});
console.log('appPid='+app.process().pid+' folder='+dir.split(/[/\\]/).at(-1));
try{
  const page=await app.firstWindow({timeout:15000});
  const errors=[],summaries=[],transfers=[];
  page.on('pageerror',e=>errors.push(e.name));
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:5000});
  const audit=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,workers:globalThis.desktopLabWorkers.size,
    hidden:globalThis.__passportE2EWindowAudit}));
  const histories=()=>app.evaluate(()=>[...globalThis.desktopLabWorkers.values()].map(w=>w.history.summary()));
  const checkEnd=async n=>{
    await click('원격 화면 '+n);
    const canvas=page.locator('canvas[aria-label="원격 화면 '+n+'"]');
    await expect(canvas).toHaveAttribute('data-frame','8200',{timeout:12000});
    const pixel=await canvas.evaluate(el=>Array.from(el.getContext('2d').getImageData(320,180,1,1).data));
    assert(pixel[0]===255&&pixel[3]===255&&(pixel[1]>>2)*32+(pixel[2]>>3)===(8200&2047));
  };
  for(const group of [[1,2],[3]]){
    for(const n of group)await click('시험 화면 열기');
    await expect.poll(async()=>(await audit()).workers,{timeout:9000}).toBe(group.length);
    const state=await app.evaluate(()=>{const w=[...globalThis.desktopLabWorkers.values()];
      return {pids:w.map(s=>s.child.pid),distinct:new Set(w.map(s=>s.history.rows)).size,
        last:w.map(s=>s.history.summary().last)};});
    console.log('workers='+state.pids.join(','));
    assert.equal(state.distinct,group.length);assert(state.last.every(n=>n<4105));
    if(handoff){
      const tracks=group.map(()=>collectHandoff());
      const poll=async final=>{
        const cursors=tracks.map((t,i)=>({pid:state.pids[i],last:t.after()}));
        const snapshots=await app.evaluate(handoffSnapshot,cursors);
        assert.equal(snapshots.length,tracks.length);
        for(const [i,s] of snapshots.entries()){
          const data=tracks[i].capture(s,final);
          if(final)transfers.push(data);
        }
      };
      const until=performance.now()+32000;
      while(tracks.some(t=>t.after()<8200)){
        assert(performance.now()<until,'incomplete handoff');
        await poll(false);
        if(tracks.some(t=>t.after()<8200))await new Promise(resolve=>setTimeout(resolve,160));
      }
      if(slot)assert.equal(await app.evaluate(()=>globalThis.desktopLabSlotCount()),group.length);
      for(const n of group.toReversed())await checkEnd(n);
      await expect.poll(async()=>(await histories()).filter(s=>s.all.incompletePresent===0).length).toBe(group.length);
      await poll(true);
    }else{
      await expect.poll(async()=>(await histories()).filter(s=>s.all.submitted===8200).length,
        {timeout:32000,intervals:[120,250]}).toBe(group.length);
    }
    if(!handoff)for(const n of group.toReversed())await checkEnd(n);
    await expect.poll(async()=>(await histories()).every(s=>!s.all.incompletePresent)).toBe(true);
    const measured=await app.evaluate(()=>[...globalThis.desktopLabWorkers.values()].map(s=>{
      const t=s.history,summary=t.summary();
      return {summary,last:Object.fromEntries([...t.rows].filter(([id])=>id>=8180)),
        old:t.rows.has(4104),hasFirst:t.rows.has(4105)};
    }));
    assert.equal(measured.length,group.length);
    for(const {summary:s,last,old,hasFirst} of measured){
      assert(!old&&hasFirst&&s.first===4105&&s.last===8200&&s.evicted===4104&&s.retained===4096);
      assert.equal(s.all.missing+s.late+s.invalid+s.all.incomplete+s.all.incompletePresent,0);
      assert.equal(s.windows.length,8);assert(s.windows.every(w=>w.submitted===512));
      assert(s.all.mvsUs>0&&s.all.rawUs>0&&s.all.presented>0&&s.retainedMs>0);
      const r=last[8200];
      if(r.prior<8179)assert.equal(batchWindow(last,8200),null);
      else assert(stageBreakdown(last,8200));
      const {windows,...compact}=s;summaries.push(compact);
    }
    await expect.poll(async()=>{const s=await audit();return s.helpers+s.workers},{timeout:15000}).toBe(0);
    if(slot)assert.equal(await app.evaluate(()=>globalThis.desktopLabSlotCount()),0);
  }
  const s=await audit();
  assert.equal(s.started,3);assert.equal(s.ended,3);assert.equal(s.peak,2);
  assert.equal(s.delivered+s.merged,24600);
  assert.equal(s.delivered,summaries.reduce((n,h)=>n+h.all.presented,0));
  assert.equal(s.hidden.shown+s.hidden.focused,0);assert.deepEqual(errors,[]);
  if(handoff)console.log('handoff='+JSON.stringify({slot,transfers}));
  console.log('rollover='+JSON.stringify({summaries,delivered:s.delivered,merged:s.merged,ended:s.ended,alive:s.workers+s.helpers}));
}finally{await app.close();}
