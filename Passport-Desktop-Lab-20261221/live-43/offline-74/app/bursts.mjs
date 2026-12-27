// Disposable Windows test app only. The helper reads synthetic data, never a socket.
import assert from 'node:assert/strict';
import {mkdtemp,realpath,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {_electron as electron,expect} from '@playwright/test';
import {analyze,total as ordinaryTotal} from './bursts-stats.mjs';
import {stageBreakdown,priorSplit} from './observe.mjs';
import {clockCheck} from './flow.mjs';

const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const mode=process.argv[2]??'normal';
const load=process.argv[3]==='--load';
const shapes=load&&process.argv[5]==='--shapes';
const credits=load||process.argv[3]==='--credits';
const flow=credits||process.argv[3]==='--flow',arm=process.argv[4];
const creditStats=load?await import('./load-stats.mjs'):credits?await import('./credit-stats.mjs'):null;
const total=credits?creditStats.total:ordinaryTotal;
if(load)assert(mode==='stable'&&/^(small|large)-(base|priority|group|both)$/.test(arm));
else if(credits)assert(mode==='stable'&&['base','priority','ahead','combined','reserve','held','rescue','late','late-held','guard','guard-held','joint','joint-held'].includes(arm));
else if(flow)assert(mode==='stable'&&['base','copy','lean','both','ahead','adaptive','wide'].includes(arm));
const band=['baseline','regions','pipeline','both','stable'].includes(mode);
const overload=process.argv[3]==='--overload';
assert(!overload||band);
assert(band||['normal','ahead','compact','compact-ahead'].includes(mode));
const dir=await mkdtemp(join(root,'run-'));
const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),
  PASSPORT_E2E_WINDOW_MODE:'hidden',PASSPORT_DISABLE_UPDATE_CHECK:'1'};
delete env.ELECTRON_RUN_AS_NODE;
delete env.PASSPORT_DEV_URL;
for(const k of Object.keys(env))if(k.startsWith('PASSPORT_LAB_'))delete env[k];
Object.assign(env,{PASSPORT_LAB_SOURCE:'apple-motion',PASSPORT_LAB_STAGES:'1',PASSPORT_LAB_TIMING:'1'});
if(mode.endsWith('ahead'))env.PASSPORT_LAB_AHEAD='1';
if(band)env.PASSPORT_LAB_SOURCE='apple-regions';
if(overload)env.PASSPORT_LAB_OVERLOAD='1';
if(band||mode.startsWith('compact'))env.PASSPORT_LAB_COMPACT='1';
if(['regions','both','stable'].includes(mode))env.PASSPORT_LAB_REGIONS='1';
if(['pipeline','both','stable'].includes(mode))env.PASSPORT_LAB_PIPELINE='1';
if(mode==='stable')env.PASSPORT_LAB_STABLE='1';
if(credits){
  Object.assign(env,{PASSPORT_LAB_FLOW:'1',PASSPORT_LAB_TUNED:'1',PASSPORT_LAB_LEAN:'1',
    PASSPORT_LAB_FASTFEED:'1',PASSPORT_LAB_CREDITS:'1'});
  if(['priority','combined'].includes(arm))env.PASSPORT_LAB_PRIORITY='1';
  if(['ahead','combined'].includes(arm))env.PASSPORT_LAB_AHEAD='1';
  if(['reserve','rescue','late','late-held'].includes(arm))env.PASSPORT_LAB_RESERVE='1';
  if(['late','late-held'].includes(arm))env.PASSPORT_LAB_LATE='1';
  if(['guard','guard-held','joint','joint-held'].includes(arm))Object.assign(env,{PASSPORT_LAB_RESERVE:'1',PASSPORT_LAB_GUARD:'1'});
  if(['joint','joint-held'].includes(arm))env.PASSPORT_LAB_JOINT='1';
  if(['held','rescue','late-held','guard-held','joint-held'].includes(arm))env.PASSPORT_LAB_TEST_HOLD='1';
  if(load)Object.assign(env,creditStats.settings(arm));
  if(shapes)env.PASSPORT_LAB_SHAPES='1';
}else if(flow){
  Object.assign(env,{PASSPORT_LAB_SOURCE:'apple-motion',PASSPORT_LAB_FLOW:'1',PASSPORT_LAB_TUNED:'1'});
  if(['copy','both','ahead','adaptive','wide'].includes(arm))env.PASSPORT_LAB_FASTFEED='1';
  if(['lean','both','ahead','adaptive','wide'].includes(arm))env.PASSPORT_LAB_LEAN='1';
  if(arm==='ahead')env.PASSPORT_LAB_AHEAD='1';
  if(arm==='adaptive')env.PASSPORT_LAB_ADAPT='1';
  if(arm==='wide')env.PASSPORT_LAB_WIDE_RING='1';
}
const app=await electron.launch({args:[root],env,timeout:25000});
console.log('start='+mode+' pid='+app.process().pid+' folder='+dir.split(/[\\/]/).at(-1));
try{
  const page=await app.firstWindow({timeout:15000});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.name));
  const state=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,alive:globalThis.desktopLabWorkers.size,
    hidden:globalThis.__passportE2EWindowAudit}));
  await page.evaluate(()=>{
    const samples=[];
    const observer=new MutationObserver(records=>{
      for(const {target} of records){
        if(!target.matches('canvas[data-lab-canvas]'))continue;
        const at=Date.now(),id=Number(target.dataset.frame);
        const p=target.getContext('2d').getImageData(2559,1439,1,1).data;
        const correct=target.width===2560&&target.height===1440&&p[0]===255&&p[3]===255&&
          ((p[1]>>2)*32+(p[2]>>3))===id;
        samples.push([id,at,correct,Number(target.dataset.posted),Number(target.dataset.received)]);
      }
    });
    observer.observe(document.body,{attributes:true,subtree:true,attributeFilter:['data-frame']});
    window.samples=samples;
  });
  await page.getByRole('button',{name:'시험 화면 열기'}).click({timeout:10000});
  await expect.poll(async()=>(await state()).ended,{timeout:55000,intervals:[300,500]}).toBe(1);
  await expect.poll(async()=>(await state()).helpers).toBe(0);
  const s=await state();
  const samples=await page.evaluate(()=>window.samples);
  const timeline=await app.evaluate(f=>f?globalThis.desktopLabTrace.aligned():Object.fromEntries(globalThis.desktopLabTimes),flow);
  console.log('samples='+samples.length+' last='+samples.at(-1)?.[0]+' decoded='+Object.keys(timeline).length);
  assert.equal(s.started,1);assert.equal(s.helpersStarted,1);assert.equal(s.alive,0);
  assert.equal(s.hidden.shown,0);assert.equal(s.hidden.focused,0);assert.deepEqual(errors,[]);
  assert.equal(s.delivered,samples.length);
  assert.equal(s.merged,total-samples.length);
  if(load){
    const status=await app.evaluate(()=>globalThis.desktopLabTrace.summary());
    const row=creditStats.measure(timeline,samples,status,clockCheck(timeline),arm);
    if(shapes){
      const summary=creditStats.shapeSummary(timeline,env.PASSPORT_LAB_GROUP==='1');
      const small=env.PASSPORT_LAB_SMALL==='1';
      const count=creditStats.plan(small).flat().reduce((a,b)=>a+b,0);
      assert.equal(summary.inputs,total);assert.equal(summary.full,count);
      assert.equal(summary.small,small?count:0);
      assert.equal(summary.eligible,total-17);
      assert.equal(summary.used,env.PASSPORT_LAB_GROUP==='1'?total-17:0);
      assert.equal(summary.eligibleUs,row.mvs);
      console.log('shapeSummary='+JSON.stringify(summary));
    }
    console.log('loadReport='+JSON.stringify(row));
  }else if(credits){
    const status=await app.evaluate(()=>globalThis.desktopLabTrace.summary());
    const row=creditStats.measure(timeline,samples,status,clockCheck(timeline),arm);
    row.pregrants=await app.evaluate(()=>globalThis.desktopLabTrace.pregrants);
    const grants=samples.map(([id])=>creditStats.grantDetails(timeline,id));
    assert.equal(grants.reduce((s,g)=>s+g[9],0),status.all.mvsUs);
    console.log('probe='+JSON.stringify({count:grants.length,opportunities:grants.filter(g=>g[12]).length,
      maximumUs:Math.max(...grants.map(g=>g[13])),extra:row.pregrants}));
    await writeFile(join(dir,'credits.json'),JSON.stringify(row),{flag:'wx'});
    console.log('credits='+JSON.stringify(creditStats.digest([row])));
  }else{
  const windows=[];
  const report=analyze({timeline,samples},flow?[30,45,60,75]:overload?[50,65,80,100]:undefined,
    flow?(hz,groups,last)=>{
      const end=timeline[groups.at(-1).last],start=timeline[groups[0].first-1];
      const delta=k=>end[k]-(start[k]??0);
      const pauses=delta('pauses'),blocked=delta('blockedUs'),resume=delta('resumeUs');
      const jobs=Object.values(timeline).slice(groups[0].first-1,groups.at(-1).last);
      const mvs=jobs.reduce((s,r)=>s+r.mvsUs,0);
      windows.push({hz,pauses,blocked,resume,mvs,last,
        shown:groups.map(g=>g.shows?g.elapsed:null),done:groups.map(g=>g.through)});
    }:null);
  const coverage=await app.evaluate(()=>globalThis.desktopLabTrace.summary());
  const {all}=coverage;
  assert.equal(all.submitted,total);
  assert.equal(all.presented,samples.length);
  assert.equal(coverage.late+coverage.invalid+all.missing+all.incomplete+all.incompletePresent,0);
  const split={lockUs:0,gateUs:0,mvsUs:0,rawUs:0,otherUs:0,scanUs:0,copyUs:0,
    scaleUs:0,encodeUs:0,writeUs:0};
  let priorCount=0;
  for(const [id] of samples){
    const parts=stageBreakdown(timeline,id);
    assert(parts,'missing stages at '+id);
    const row={...parts.submit,...parts.display};
    for(const key of Object.keys(split))split[key]+=row[key];
    const a=priorSplit(timeline,id,timeline[id].due);
    if(a){
      assert.equal(a.intervalUs,a.lockUs+a.gateUs+a.workUs+a.outsideSubmitUs);
      assert(a.mvsMinUs<=a.mvsMaxUs&&a.mvsMaxUs<=a.workUs);
      priorCount++;
    }
  }
  for(const key of Object.keys(split))assert.equal(split[key],all[key]);
  console.log('stages='+JSON.stringify({priorCount,all}));
  await writeFile(join(dir,'measure.json'),JSON.stringify({mode,timeline,samples,report}),{flag:'wx'});
  if(flow){
    const {reader,tuned,lean}=await app.evaluate(()=>{const {reader,tuned,lean}=globalThis.desktopLabTrace;return {reader,tuned,lean};});
    const clock=clockCheck(timeline),end=timeline[total];
    console.log('clock='+JSON.stringify(clock));
    assert(tuned&&lean===!!env.PASSPORT_LAB_LEAN&&reader);
    assert.equal(reader.bytes,end.mvsBytes+192*16+1232*24);
    assert.equal(reader.buffered,0);assert.equal(reader.pauses,end.pauses);
    assert.equal(clock.missing,0);
    assert.equal(clock.alignedBack,0);
    assert(clock.skewMs<50);
    assert.equal(end.savedBytes,env.PASSPORT_LAB_FASTFEED?end.mvsBytes:0);
    assert.equal(windows.reduce((s,r)=>s+r.mvs,0),all.mvsUs);
    const row={arm,reader,clock,commits:s.delivered,merged:s.merged,processed:all.submitted,
      bytes:end.mvsBytes,saved:end.savedBytes,longest:end.longestUs,windows};
    const counts=await app.evaluate(()=>{const {pregrants,withheld}=globalThis.desktopLabTrace;return {pregrants,withheld};});
    console.log('flowReport='+JSON.stringify({...row,...counts}));
  }else if(band){
    assert(s.full===1&&s.sparse>0&&s.plainBytes>=s.bytes);
    if(env.PASSPORT_LAB_REGIONS)assert(s.regionDeltas&&s.regionRaw&&s.plainBytes>s.bytes);
    else assert(!s.regionDeltas&&!s.regionRaw&&s.plainBytes===s.bytes);
    if(mode==='stable'&&!overload)assert(s.regionSkip>0);
  }else assert(mode.startsWith('compact')?s.deltas>0&&s.plainBytes>s.bytes:s.deltas===0&&s.bytes===s.plainBytes);
  console.log('result='+JSON.stringify({mode,bytes:s.bytes,plain:s.plainBytes,deltas:s.deltas,
    ...(band?{raw:s.regionRaw,sparse:s.sparse,empty:s.empty,skip:s.regionSkip}:{}),report}));
  }
}finally{await app.close();}
