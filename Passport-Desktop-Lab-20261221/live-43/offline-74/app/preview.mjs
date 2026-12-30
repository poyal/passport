// Default is an offline Windows fixture. Manual live mode is intentionally
// separate from automated checks and requires a locally verified endpoint.
// Only the helper receives a password. No screen files or remote input.
import assert from 'node:assert/strict';
import {mkdtemp,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {isIP} from 'node:net';
import {_electron as electron,expect} from '@playwright/test';

const live=process.argv.includes('--live');
const soakArg=process.argv.slice(2).find(s=>s.startsWith('--soak-'));
const soak=soakArg?.slice(7);
const timing=live&&process.argv.includes('--measure');
const trace=process.argv.includes('--stages');
const compact=process.argv.includes('--compact');
const regions=process.argv.includes('--regions'),pipeline=process.argv.includes('--pipeline');
assert(!regions||compact);
const stable=process.argv.includes('--stable');
const retry=process.argv.includes('--retry');
const tuned=process.argv.includes('--tuned');
const flow=process.argv.includes('--flow'),lean=process.argv.includes('--lean');
const credits=process.argv.includes('--credits'),guard=process.argv.includes('--guard');
const priority=process.argv.includes('--priority');
const shapes=process.argv.includes('--shapes'),group=process.argv.includes('--group');
const packed=process.argv.includes('--packed'),sparse=process.argv.includes('--sparse');
const paths=process.argv.includes('--paths');
const detail=process.argv.includes('--detail');
assert(!detail||paths&&!priority);
const chroma=process.argv.includes('--chroma');
const batchCopies=process.argv.includes('--batch-copies');
const partialCopies=process.argv.includes('--partial-copies');
const slot=process.argv.includes('--slot');
const blocks=process.argv.includes('--blocks'),largeFixture=process.argv.includes('--large-fixture');
assert(!blocks||slot);
assert(!largeFixture||!live&&slot);
assert(!slot||partialCopies&&compact&&(!live||timing));
const resources=process.argv.includes('--resources');
const recover=process.argv.includes('--recover-chart');
const handoff=process.argv.includes('--handoff');
const trial=['prefix','slim','vector','band','adaptive'].find(name=>process.argv.includes('--window-'+name));
const bands=trial==='band'||trial==='adaptive';
const bandFixture=process.argv.includes('--band-fixture');
const stepFixture=process.argv.includes('--step-fixture');
if(soakArg){
  assert((live?['live15','live120']:['fast15','pulse15','fast120','wall15','wall120','cancel','drop']).includes(soak));
  assert(trial==='band'&&resources&&flow&&pipeline&&credits&&lean&&tuned&&
    (live?timing&&recover:largeFixture&&stepFixture&&bandFixture));
}
if(stepFixture)assert(!live&&largeFixture&&trial&&trial!=='prefix');
if(bandFixture)assert(stepFixture&&(bands||trial==='vector'));
if(trial)assert(slot&&handoff&&retry&&stable&&shapes&&!blocks&&(live?recover:largeFixture));
assert(!handoff||flow&&pipeline&&(!live||recover));
assert(!recover||timing&&partialCopies&&retry);
assert(!resources||shapes&&(!live||timing));
assert(!(partialCopies&&batchCopies));
assert(!(batchCopies||partialCopies)||shapes&&!group&&!packed&&!sparse&&!paths&&!priority&&!chroma);
assert(!chroma||shapes&&!group&&!packed&&!sparse&&!paths&&!priority);
assert(!paths||packed&&sparse);
assert(!(packed||sparse)||shapes&&!group);
assert(!shapes||credits&&lean&&!guard);
assert(!group||shapes);
assert(!credits||flow&&(!live||timing));
assert(!guard||credits);
assert(!priority||credits&&!guard);
assert(!flow||trace);
assert(!lean||flow&&tuned);
assert(!tuned||trace);
assert(!retry||trace&&(!live||timing));
assert(!stable||regions);
assert.equal(process.platform,'win32');
assert.deepEqual(process.argv.slice(2),[...(live?['--live','--show',...(timing?['--measure']:[])]:[]),
  ...(trace?['--stages']:[]),...(compact?['--compact']:[]),
  ...(regions?['--regions']:[]),...(pipeline?['--pipeline']:[]),...(stable?['--stable']:[]),...(retry?['--retry']:[]),
  ...(tuned?['--tuned']:[]),...(flow?['--flow']:[]),...(lean?['--lean']:[]),
  ...(credits?['--credits']:[]),...(guard?['--guard']:[]),...(priority?['--priority']:[]),
  ...(shapes?['--shapes']:[]),...(group?['--group']:[]),
  ...(packed?['--packed']:[]),...(sparse?['--sparse']:[]),...(paths?['--paths']:[]),
  ...(detail?['--detail']:[]),...(chroma?['--chroma']:[]),...(batchCopies?['--batch-copies']:[]),
  ...(partialCopies?['--partial-copies']:[]),...(slot?['--slot']:[]),
  ...(blocks?['--blocks']:[]),...(largeFixture?['--large-fixture']:[]),
  ...(resources?['--resources']:[]),...(recover?['--recover-chart']:[]),
  ...(handoff?['--handoff']:[]),...(trial?['--window-'+trial]:[]),...(stepFixture?['--step-fixture']:[]),
  ...(bandFixture?['--band-fixture']:[]),...(soakArg?[soakArg]:[])]);
const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const env={...process.env};
delete env.ELECTRON_RUN_AS_NODE;
delete env.PASSPORT_DEV_URL;
for(const k of Object.keys(env))if(k.startsWith('PASSPORT_LAB_'))delete env[k];
if(soak)env.PASSPORT_LAB_SOAK=soak;
if(soak==='pulse15')Object.assign(env,{PASSPORT_LAB_CHART_RENEW:'1',PASSPORT_LAB_TEST_REFRESH:'1',
  PASSPORT_LAB_CHART_FAULT:'loss'});
if(trace){
  env.PASSPORT_LAB_STAGES='1';
  env.PASSPORT_LAB_TIMING='1';
}
if(compact)env.PASSPORT_LAB_COMPACT='1';
if(regions)env.PASSPORT_LAB_REGIONS='1';
if(pipeline)env.PASSPORT_LAB_PIPELINE='1';
if(stable)env.PASSPORT_LAB_STABLE='1';
if(retry)env.PASSPORT_LAB_RETRY='1';
if(tuned)env.PASSPORT_LAB_TUNED='1';
if(flow)env.PASSPORT_LAB_FLOW='1';
if(lean)Object.assign(env,{PASSPORT_LAB_LEAN:'1',PASSPORT_LAB_FASTFEED:'1'});
if(credits)env.PASSPORT_LAB_CREDITS='1';
if(priority)env.PASSPORT_LAB_PRIORITY='1';
if(shapes)env.PASSPORT_LAB_SHAPES='1';
if(group)env.PASSPORT_LAB_GROUP='1';
if(packed)env.PASSPORT_LAB_PACKED='1';
if(sparse)env.PASSPORT_LAB_SPARSE='1';
if(paths)env.PASSPORT_LAB_PATHS='1';
if(detail)env.PASSPORT_LAB_DETAIL='1';
if(chroma)env.PASSPORT_LAB_CHROMA='1';
if(batchCopies)env.PASSPORT_LAB_BATCH_COPIES='1';
if(partialCopies)env.PASSPORT_LAB_PARTIAL_COPIES='1';
if(slot)env.PASSPORT_LAB_SLOT='1';
if(blocks)env.PASSPORT_LAB_BLOCKS='1';
if(largeFixture)env.PASSPORT_LAB_LARGE_FIXTURE='1';
if(recover)env.PASSPORT_LAB_CHART_RENEW='1';
if(handoff)env.PASSPORT_LAB_HANDOFF='1';
if(trial)Object.assign(env,{PASSPORT_LAB_DEDICATED:'1',PASSPORT_LAB_WINDOW_TRIAL:'1',
  PASSPORT_LAB_PREFIX:trial==='prefix'?'1':'0',PASSPORT_LAB_GROUPED:trial==='vector'||bands?'1':'0'});
if(bands)env.PASSPORT_LAB_DENSE_AC='1';
if(trial==='adaptive')Object.assign(env,{PASSPORT_LAB_RECEIPT:'1',PASSPORT_LAB_AGE_GATE:'1'});
if(bandFixture)env.PASSPORT_LAB_BAND_FIXTURE='1';
if(stepFixture)env.PASSPORT_LAB_STEP_FIXTURE='1';
if(handoff&&slot)env.PASSPORT_LAB_READY='observe';
if(guard)Object.assign(env,{PASSPORT_LAB_RESERVE:'1',PASSPORT_LAB_GUARD:'1',PASSPORT_LAB_JOINT:'1'});
if(live){
  const {PASSPORT_LAB_IP:ip,PASSPORT_LAB_PIN:pin,PASSPORT_LAB_USER:user}=process.env;
  if(!ip||isIP(ip)!==4||!pin||!/^[a-f\d]{64}$/i.test(pin)||!user||!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}$/.test(user))
    throw Error('Missing verified endpoint');
  Object.assign(env,{PASSPORT_LAB_IP:ip,PASSPORT_LAB_PIN:pin,PASSPORT_LAB_USER:user});
}
const observer=timing?await import('./observe.mjs'):null;
const source=timing?await observer.chartSource(soak==='live15'?15:soak==='live120'?120:1):null;
const dir=await mkdtemp(join(root,'run-'));
console.log('profile='+dir.split(/[/\\]/).at(-1));
Object.assign(env,{TEMP:dir,TMP:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),PASSPORT_DISABLE_UPDATE_CHECK:'1',
  PASSPORT_E2E_WINDOW_MODE:live?'passive':'hidden',PASSPORT_LAB_SOURCE:live?'apple-preview':retry?'apple-stall':'apple-short'});
const app=await electron.launch({args:[root],env,timeout:25000});
let measured,checkpoint,monitor;
try{
  console.log('appPid='+app.process().pid);
  const page=await app.firstWindow({timeout:15000});
  if(trace&&!live&&!soak)await page.evaluate(({large,half})=>{
    window.labTimedDraws=0;
    const watcher=new MutationObserver(records=>{
      for(const {target} of records){
        const {posted,received}=target.dataset;
        if(Number(posted)>0&&Number(received)>=Number(posted)&&Date.now()>=Number(received))
          window.labTimedDraws++;
        if(large&&target.dataset.frame==='72'&&!window.labFinalHash){
          if(target.width!==(half?512:1024)||target.height!==(half?256:512))throw Error('Wrong fixture size');
          const pixels=target.getContext('2d').getImageData(0,0,target.width,target.height).data;
          window.labFinalHash=crypto.subtle.digest('SHA-256',pixels).then(value=>
            Array.from(new Uint8Array(value),x=>x.toString(16).padStart(2,'0')).join(''));
          pixels.fill(0);
        }
      }
    });
    watcher.observe(document,{subtree:true,attributes:true,attributeFilter:['data-frame']});
  },{large:largeFixture,half:!!trial});
  const state=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,alive:globalThis.desktopLabWorkers.size,
    view:globalThis.__passportE2EWindowAudit}));
  if(trial&&live){
    // The product's passive E2E default deliberately suppresses activation.
    // Allow this one visible lab window to be selected again after a switch.
    const focusable=await app.evaluate(({BrowserWindow})=>{
      const windows=BrowserWindow.getAllWindows();
      if(windows.length!==1)throw Error("Expected one preview window");
      const win=windows[0];
      win.setFocusable(true);win.setSkipTaskbar(false);
      win.setAlwaysOnTop(true);
      win.show();win.focus();
      process.env.PASSPORT_LAB_PROMPT_OWNER=win.getNativeWindowHandle().readBigUInt64LE().toString();
      return win.isFocusable()&&win.isVisible()&&win.isAlwaysOnTop();
    });
    assert(focusable,'Preview cannot be activated');
    console.log('focusable=1');
  }
  await page.getByRole('button',{name:'시험 화면 열기'}).click({timeout:10000});
  if(live)console.log('connectionRequested=1');
  let reported=0;
  await expect.poll(async()=>{
    const s=await state();
    if(live&&trace){
      const stages=await app.evaluate(()=>globalThis.desktopLabTrace?.sessionStages??[]);
      for(;reported<stages.length;reported++)console.log('sessionStage='+stages[reported]);
    }
    return s.delivered>0||s.ended>0;
  },{timeout:live?(trial?240000:150000):17000}).toBe(true);
  if(trial&&live)await app.evaluate(({BrowserWindow})=>{
    const win=BrowserWindow.getAllWindows()[0];
    win.setAlwaysOnTop(false);
    if(!win.isFocusable()||win.isAlwaysOnTop())throw Error("Preview focus state");
  });
  assert((await state()).delivered>0,'No valid display received');
  if(soak){
    const {runSoak}=await import('./soak-89-22.mjs');
    await runSoak({app,page,dir,state,soak,source,observer});
  }else{
    await shortTrial();
  }
  async function shortTrial(){
  if(resources){
    const {startMonitor}=await import('./resources-88-17.mjs');
    monitor=await startMonitor(app,dir);
  }
  if(timing){
    await expect(page.locator('canvas[data-lab-canvas]')).toHaveAttribute('data-frame',/^[1-9]/,{timeout:5000});
    console.log('firstCanvas=1');
    const result=await observer.measure(page,source,app,trace,paths?t=>{checkpoint=t}:undefined,recover);
    measured=result;
    console.log('measured='+JSON.stringify(result));
    if(monitor)await monitor.stop();
  }
  await expect.poll(async()=>{
    const s=await state();return s.alive+s.helpers;
  },{timeout:live?75000:10000}).toBe(0);
  if(shapes)console.log('discardedAtDeadline='+await app.evaluate(()=>globalThis.desktopLabTrace.discardedAtDeadline));
  if(monitor)await monitor.stop();
  await expect(page.locator('[data-lab-count]')).toHaveText('원격 화면 0');
  const s=await state();
  assert.equal(s.started,1);assert.equal(s.ended,1);
  if(slot)assert.equal(await app.evaluate(()=>globalThis.desktopLabSlotCount()),0);
  assert.equal(s.helpersStarted,1);assert.equal(s.helpers,0);
  if(trace){
    const timeline=await app.evaluate(f=>f?globalThis.desktopLabTrace.aligned():Object.fromEntries(globalThis.desktopLabTimes),flow);
    if(trial){
      const mode=await app.evaluate(()=>globalThis.desktopLabTrace.windowTrial);
      assert.equal(mode,bands?3:['slim','prefix','vector'].indexOf(trial));
      let prev=0,hits=0,groups=0;
      const groupRows=[];
      const totals=Object.values(timeline).map(r=>{
        const n=r.refinedTotal,m=r.reusedTotal,g=r.groupedTotal;
        assert(Number.isSafeInteger(n)&&Number.isSafeInteger(m)&&n>=prev&&m>=hits&&m-hits<=n-prev);
        assert(Number.isSafeInteger(g)&&g>=groups&&g-groups<=n-prev);
        groupRows.push(g-groups);groups=g;
        const delta=[n-prev,m-hits];prev=n;hits=m;return delta;
      });
      assert((mode===1||!hits)&&(mode>=2||!groups));
      if(stepFixture)assert.deepEqual(groupRows,[0,...Array(71).fill(Number(mode>=2))]);
      if(mode>=2)console.log('groupRows='+JSON.stringify(groupRows));
      if(bands){
        let tested=0,decoded=0;
        const bandRows=Object.values(timeline).map(r=>{
          const a=r.testedBands,b=r.decodedBands;
          assert(Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a>=tested&&b>=decoded&&b-decoded<=a-tested);
          const pair=[a-tested,b-decoded];tested=a;decoded=b;return pair;
        });
        if(bandFixture)assert(tested===2&&decoded===1);
        console.log('bandRows='+JSON.stringify(bandRows));
        const receipts=Object.values(timeline).filter(r=>r.receiptTick).length;
        if(bandFixture)assert.equal(receipts,trial==='adaptive'?72:0);
        console.log('receiptCount='+receipts);
      }
      console.log('windowMode='+mode);
      console.log('tileRows='+JSON.stringify(totals));
    }
    if(handoff){
      const {collectHandoff}=await import('./handoff-89.mjs');
      const {summary,offset}=await app.evaluate(()=>{
        const h=globalThis.desktopLabTrace;
        return {summary:h.summary(),offset:h.offsetUs};
      });
      assert.equal(summary.evicted,0,'short recording overflow');
      assert(Number.isSafeInteger(offset));
      const rows=Object.entries(timeline).map(([id,r])=>[Number(id),r.endTick,r.writingTick,
        r.flushedTick,r.assembledTick,r.inputTick,r.sentTick,r.enterUs-offset]);
      const report=collectHandoff().capture({summary,rows},true);
      // Size at the exact read-ahead decision, including rectangle headers.
      // The socket byte count can include parts of later messages.
      const sizes=Object.values(timeline).map(r=>r.packetBytes);
      assert.equal(sizes.length,report.last);
      assert(sizes.every(n=>Number.isSafeInteger(n)&&n>=4&&n<=5120*2880*4+1048576+512*24+4));
      console.log('inputSizes='+JSON.stringify(sizes));
      console.log('handoffReport='+JSON.stringify(report));
      // Index + 1 matches the input serial. No absolute timestamps or contents.
      if(live)console.log('handoffRows='+JSON.stringify(rows.map(([,end,w,f,a,i,s,e])=>
        [w-end,f-w,a-w,i-a,s-i,e-i])));
    }
    if(recover){
      const rows=Object.values(timeline).map(r=>[r.publishedTick,r.endTick,r.flushedTick,r.inputTick,r.outputTick??0]);
      assert(rows.every(a=>a.every(v=>Number.isSafeInteger(v)&&v>=0)));
      const finalRead=await app.evaluate(()=>globalThis.desktopLabTrace.finalRead);
      assert(finalRead&&finalRead[0]===rows.length);
      console.log('finalRead='+JSON.stringify(finalRead));
      console.log('progressRows='+JSON.stringify(rows));
      console.log('renewals='+JSON.stringify(await app.evaluate(()=>globalThis.desktopLabTrace.renewals)));
    }
    if(flow){
      const {clockCheck,finalPressure}=await import('./flow.mjs');
      const counters=clockCheck(timeline);
      console.log('aligned='+JSON.stringify(counters));
      if(live){
        const last=await app.evaluate(()=>globalThis.desktopLabTrace.summary().last);
        console.log('pressure='+JSON.stringify(finalPressure(timeline,last)));
      }
      assert.equal(counters.missing,0);
      assert.equal(counters.alignedBack,0);
      assert(counters.inputs>0&&counters.skewMs<50);
      assert.equal(await app.evaluate(()=>globalThis.desktopLabTrace.lean),lean);
    }
    const emitted=Object.keys(timeline).filter(n=>['begin','received','input','start','done','packed','output','prior']
      .every(k=>Number.isFinite(timeline[n][k]))).map(Number);
    const count=emitted.length;
    if(handoff&&slot){
      const ready=Object.values(timeline).filter(r=>r.readyRequest);
      assert(ready.every(r=>r.readyShift===0&&r.readyGrant>=r.readyRequest));
      console.log('readyObserved='+ready.length);
    }
    if(blocks){
      const sent=emitted.map(i=>timeline[i]);
      const indexed=sent.filter(r=>r.indexed===1);
      const bytes=k=>sent.reduce((total,r)=>total+r[k],0);
      assert(sent.every(r=>[0,1].includes(r.indexed)&&Number.isSafeInteger(r.payloadBytes)&&
        Number.isSafeInteger(r.originalBytes)&&r.payloadBytes>=0&&
        (r.indexed?r.originalBytes>r.payloadBytes:r.originalBytes===r.payloadBytes)));
      assert.equal(bytes('payloadBytes'),s.bytes);
      if(largeFixture)assert(indexed.length>0);
      console.log('blocks='+JSON.stringify({frames:count,indexed:indexed.length,
        original:bytes('originalBytes'),sent:bytes('payloadBytes')}));
    }
    if(largeFixture){
      const hash=await page.evaluate(()=>window.labFinalHash);
      assert.match(hash,/^[0-9a-f]{64}$/);
      console.log('offlineHash='+hash);
    }
    console.log('timedFrames='+count);
    assert(live?count>0:count===72);
    if(credits){
      if(shapes){
        const {shapeSummary,pathSummary,shapeRows,pathRows}=await import('./load-stats.mjs');
        const summary=shapeSummary(timeline,group);
        const status=await app.evaluate(()=>globalThis.desktopLabTrace.summary());
        assert.equal(status.evicted+status.late+status.invalid,0);
        assert.equal(summary.inputs,status.last);
        assert.equal(summary.mvsUs,status.all.mvsUs);
        console.log('shapeSummary='+JSON.stringify(summary));
        if(paths){
          console.log('pathSummary='+JSON.stringify(pathSummary(timeline,measured?.rows)));
          // Keep counters per input so the aggregates can be checked after teardown.
          console.log('pathRows='+JSON.stringify(pathRows(timeline,summary.inputs)));
          if(detail){
            const {detailReport}=await import('./load-stats.mjs');
            for(const [key,value] of Object.entries(detailReport(timeline,measured?.rows)))
              console.log(key+'='+JSON.stringify(value));
          }
        }
        // After the session ends, retain only counts and decode duration.
        // Array index + 1 is the input sequence used in creditRows.
        console.log('shapeRows='+JSON.stringify(shapeRows(timeline,summary.inputs)));
        checkpoint=undefined;
      }
      const {grantDetails}=await import('./credit-stats.mjs');
      const rows=emitted.map(id=>grantDetails(timeline,id));
      const grants=await app.evaluate(()=>globalThis.desktopLabTrace.pregrants);
      if(!guard)assert.equal(grants,0);
      console.log('creditRows='+JSON.stringify(rows));
      console.log('creditSummary='+JSON.stringify({outputs:rows.length,grants,
        maxRequestUs:Math.max(...rows.map(r=>r[3])),maxReadyWaitUs:Math.max(...rows.map(r=>r[6]))}));
    }
    if(!live){
      const {batchWindow}=await import('./observe.mjs');
      for(const serial of emitted)assert.equal(batchWindow(timeline,serial)?.count,serial-timeline[serial].prior);
      console.log('timedBatches='+count);
      const draws=await page.evaluate(()=>window.labTimedDraws);
      assert(draws>0&&draws<=count);
      console.log('timedDraws='+draws);
    }
  }
  if(!live)assert.equal(s.view.shown,0);
  if(trace)console.log('coverage='+JSON.stringify(await app.evaluate(()=>globalThis.desktopLabTrace.summary())));
  if(trace){
    const watch=await app.evaluate(()=>globalThis.desktopLabTrace.watch);
    assert.equal(await app.evaluate(()=>globalThis.desktopLabTrace.tuned),tuned);
    assert.equal(await app.evaluate(()=>globalThis.desktopLabTrace.chroma),chroma);
    if(chroma)console.log('chroma=1');
    assert.equal(await app.evaluate(()=>globalThis.desktopLabTrace.batchCopies),batchCopies);
    if(batchCopies)console.log('batchCopies=1');
    assert.equal(await app.evaluate(()=>globalThis.desktopLabTrace.partialCopies),partialCopies);
    if(partialCopies)console.log('partialCopies=1');
    console.log('watch='+JSON.stringify(watch));
    if(!live)assert.equal(watch?.deltas,71);
    if(!live&&retry)assert.equal(watch.enables,2);
    if(live)console.log('reader='+JSON.stringify(await app.evaluate(()=>globalThis.desktopLabTrace.reader)));
  }
  if(live&&trace)console.log('traffic='+JSON.stringify(await app.evaluate(()=>globalThis.desktopLabTrace.traffic)));
  if(live||compact)console.log('localTransfer='+JSON.stringify({rawBytes:s.plainBytes,pipeBytes:slot?0:s.bytes,
    ...(slot?{mappedBytes:s.bytes}:{}),deltas:s.deltas,
    ...(regions?{regionDeltas:s.regionDeltas,regionRaw:s.regionRaw,regionSkip:s.regionSkip}:{}),full:s.full,sparse:s.sparse,empty:s.empty}));
  console.log('previewReport='+JSON.stringify({live,delivered:s.delivered,ended:s.ended,helpers:s.helpers,alive:s.alive}));
  if(timing){
    const outcome=observer.chartOutcome(measured,s.delivered);
    console.log('chartOutcome='+outcome);
    assert.equal(outcome,'complete','Incomplete live chart. Keep the failure counts and exclude from latency comparisons.');
  }
  }
}catch(error){
  // This is a separate, incomplete sample. Never mask a failed close.
  if(checkpoint&&measured){
    try{
      const {markerCheckpoint}=await import('./load-stats.mjs');
      console.log('checkpoint='+JSON.stringify(markerCheckpoint(checkpoint,measured.rows,detail)));
    }catch{console.log('checkpointIncomplete=1')}
  }
  throw error;
}finally{
  try{if(monitor)await monitor.stop();}finally{await app.close();}
}
