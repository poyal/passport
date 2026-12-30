// Synthetic platform test. No network address, user account or external input.
import assert from 'node:assert/strict';
import {mkdtemp,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {_electron as electron,expect} from '@playwright/test';
import {watchChart,checkReset} from './recovery-88-18.mjs';

const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const args=process.argv.slice(2);
const refresh=args[0]==='--refresh';
const boundary=(args[0]==='--boundary'||refresh)&&args.shift();
for(const requested of args){
  const fault=requested==='loss'||requested==='backlog'?requested:null;
  if(fault)assert(refresh);
  const mode=fault?'ignore':requested;
  if(boundary)assert(['baseline','resume','ignore','fragment','quiet','stop','neutral'].includes(mode));
  else assert(['base','quiet','resume','ignore','stop','fragment'].includes(mode));
  const dir=await mkdtemp(join(root,'run-'));
  const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),
    PASSPORT_E2E_WINDOW_MODE:'hidden',PASSPORT_DISABLE_UPDATE_CHECK:'1'};
  for(const k of Object.keys(env))if(k.startsWith('PASSPORT_LAB_'))delete env[k];
  delete env.ELECTRON_RUN_AS_NODE;delete env.PASSPORT_DEV_URL;
  env.PASSPORT_LAB_SOURCE=mode==='fragment'?'apple-fragment':mode==='ignore'?'apple-ignore':'apple-interrupt';
  for(const f of ['TIMING','STAGES','TUNED','FLOW','LEAN','CREDITS','SHAPES','PARTIAL_COPIES','PIPELINE','COMPACT','REGIONS','STABLE'])
    env['PASSPORT_LAB_'+f]='1';
  if(mode!=='base')env.PASSPORT_LAB_CHART_RENEW='1';
  if(refresh)env.PASSPORT_LAB_TEST_REFRESH='1';
  if(fault)env.PASSPORT_LAB_CHART_FAULT=fault;
  const app=await electron.launch({args:[root],env,timeout:25000});
  let watch;
  try{
    console.log('mode='+requested+' pid='+app.process().pid+' profile='+dir.split(/[/\\]/).at(-1));
    const page=await app.firstWindow({timeout:15000});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.name));
    const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:7500});
    const canvas=page.locator('canvas[data-lab-canvas]');
    await page.evaluate(()=>{
      window.paintRows=[];
      new MutationObserver(records=>{
        for(const {target} of records){
          const {frame,posted}=target.dataset;
          window.paintRows.push([Number(frame),Date.now()-Number(posted)]);
        }
      }).observe(document,{subtree:true,attributes:true,attributeFilter:['data-frame']});
    });
    await click('시험 화면 열기');
    await expect(canvas).toHaveAttribute('data-frame','2',{timeout:15000});
    const initial=await canvas.evaluate((el,kind)=>{
      window.passportLabProgress=()=>{
        const serial=Number(el.dataset.frame);
        const initial=!!kind&&serial===2;
        return {last:initial?0:serial,serial,reset:initial&&kind!=='baseline',
          visible:el.isConnected&&!el.closest('[hidden]')};
      };
      return [...el.getContext('2d').getImageData(320,180,1,1).data];
    },boundary?mode:null);
    assert.deepEqual(initial,[255,0,16,255]);
    const start=performance.now();
    const resume=mode==='resume'||mode==='neutral';
    let neutral;
    if(mode==='neutral'){
      neutral=await checkReset(app,async()=>{
        const serial=Number(await canvas.getAttribute('data-frame'));
        return {id:serial===2?60:0,serial};
      },delay);
      assert.deepEqual(neutral.slice(0,2),[0,2]);
    }else watch=watchChart(page,app);
    // The test source is waiting to transmit frame 3 except in quiet mode.
    if(mode!=='quiet')watch?.confirm(3);
    let resumedMs=0;
    if(resume||mode==='fragment'){
      await expect(canvas).toHaveAttribute('data-frame','4',{timeout:5500});
      resumedMs=Math.round(performance.now()-start);
      assert.deepEqual(await canvas.evaluate(el=>[...el.getContext('2d').getImageData(320,180,1,1).data]),
        [255,0,33,255]);
    }else if(mode==='stop'){
      await delay(400);await click('원격 화면 1 닫기');
    }else{
      await delay(3200);
      assert.deepEqual(await canvas.evaluate(el=>[...el.getContext('2d').getImageData(320,180,1,1).data]),initial);
    }
    const requests=neutral?[[neutral[1],60]]:await watch.finish(resume);watch=undefined;
    const state=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,alive:globalThis.desktopLabWorkers.size}));
    await expect.poll(async()=>{const a=await state();return a.alive+a.helpers;},{timeout:7000}).toBe(0);
    const {started,ended,rejected,delivered,merged,helpersStarted}=await state();
    const total=resume||mode==='fragment'?4:2,attempt=resume||mode==='ignore'?1:0;
    assert.deepEqual([started,ended,rejected,delivered+merged,helpersStarted],[1,1,0,total,1]);
    const info=await app.evaluate(()=>{
      const h=globalThis.desktopLabTrace;
      return {renewals:h.renewals,refresh:h.chartRefresh,pulses:h.chartPulses,watch:h.watch,finalRead:h.finalRead,invalid:h.summary().invalid,partial:h.partialCopies,
        progress:[...h.rows.values()].map(r=>[r.publishedTick,r.endTick,r.flushedTick,r.inputTick,r.outputTick??0])};
    });
    assert.equal(info.invalid,0);assert(info.partial);
    const paints=await page.evaluate(()=>window.paintRows);
    assert(paints.every(([n,v])=>Number.isInteger(n)&&n>0&&Number.isSafeInteger(v)&&v>=0));
    assert.equal(paints.at(-1)[0],total);
    if(mode!=='stop'){
      assert.equal(info.finalRead[0],total);
      assert(info.finalRead[1]>=info.progress.at(-1)[0]&&info.finalRead[2]>=info.progress.at(-1)[2]);
    }
    assert.equal(info.progress.length,total);
    assert(info.progress.every(a=>a.every(Number.isSafeInteger)&&a[0]>0&&a[2]>=a[1]&&a[1]>=a[0]));
    assert.deepEqual(requests,attempt||mode==='fragment'?[[2,neutral?60:boundary?0:2]]:[]);
    assert.equal(info.renewals.length,attempt);
    if(attempt)assert.equal(info.renewals[0][0],2);
    if(refresh&&attempt){
      assert.equal(info.refresh?.[0],2);
      assert(info.refresh[1]-info.renewals[0][1]>=1500);
      assert(info.refresh[2]>=2500);
    }else assert.equal(info.refresh,null);
    if(mode!=='stop')assert.equal(info.watch.enables,1+attempt);
    assert.deepEqual(errors,[]);
    if(refresh&&mode!=='stop'){
      assert(info.pulses.length>=2);
      const last=info.pulses.at(-1);
      assert.equal(last[7],total);
      if(fault==='loss')assert(last[2]>last[3]&&last[4]===0);
      else assert.equal(last[2],last[3]);
      assert.equal(last[4]>0,fault==='backlog');
    }
    console.log('case='+JSON.stringify({mode:requested,started,ended,delivered,merged,requests,resumedMs,paints,...info}));
  }finally{
    try{if(watch)await watch.finish(false);}finally{await app.close();}
  }
}
