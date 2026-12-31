// Run from the disposable app root. Never open a production profile.
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,realpath} from 'node:fs/promises';
import path from 'node:path';
import {_electron as electron,expect} from '@playwright/test';
import fixture from './fixture.cjs';

const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const dir=await mkdtemp(path.join(root,'run-'));
const remote=path.join(dir,'remote');
await mkdir(remote);
await writeFile(path.join(remote,'listing-test.txt'),'visible');
const server=await fixture.sshFixture(remote);
let app,step='launch';
const errors=[];
const start=Date.now();
const soak=process.argv.includes('--long');
const profile=process.argv.includes('--memory');
const rapid=profile&&process.argv.includes('--rapid');
const omitEcho=rapid&&process.argv.includes('--omit-echo');
assert(!profile||!soak);
const stream=process.argv.includes('--stream');
const apple=process.argv.includes('--apple-fixture');
const wide=process.argv.includes('--wide');
const slot=process.argv.includes('--slot');
const race=process.argv.includes('--close-race');
const endurance=process.argv.includes('--endurance');
if(endurance)assert(slot&&race&&wide&&process.platform==='win32'&&!profile&&!soak);
if(race)assert(slot);
if(slot)assert(stream&&!apple&&!process.argv.includes('--ahead')&&!soak&&
  (!profile||rapid&&wide&&race&&process.platform==='win32'));
const rfb=stream&&!apple?await (await import('./stream/rfb.mjs')).startFixture({wide}):null;
let samples=0;
async function runSuite(){
try {
  const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,PASSPORT_DATA_DIR:path.join(dir,'isolated'),
    PASSPORT_DISABLE_UPDATE_CHECK:'1',PASSPORT_E2E_WINDOW_MODE:'hidden'};
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.PASSPORT_DEV_URL;
  // Offline tests can never inherit a live target or credentials.
  for(const key of Object.keys(env))if(key.startsWith('PASSPORT_LAB_'))delete env[key];
  if(rfb)env.PASSPORT_LAB_RFB_PORT=String(rfb.port);
  if(slot)for(const key of ['STAGES','FLOW','TUNED','LEAN','CREDITS','SHAPES','PIPELINE','COMPACT',
    'REGIONS','STABLE','PARTIAL_COPIES','DELIVERY','SLOT'])env['PASSPORT_LAB_'+key]='1';
  if(stream&&apple)env.PASSPORT_LAB_SOURCE='apple-fixture';
  if(stream&&process.argv.includes('--ahead'))env.PASSPORT_LAB_AHEAD='1';
  app=await electron.launch({args:[root,'--disable-frame-rate-limit','--disable-gpu-vsync'],env,timeout:25000});
  console.log('appPid='+app.process().pid+' loopbackPort='+server.port);
  if(slot)console.log('profile='+path.basename(dir)+' port='+rfb.port);
  const page=await app.firstWindow({timeout:15000});
  page.setDefaultTimeout(8000);
  page.on('pageerror',error=>errors.push(error.message.slice(0,120)));
  const action=name=>page.getByRole('button',{name,exact:true});
  const click=async name=>{step=name;await action(name).click()};
  const label=name=>page.getByLabel(name,{exact:true});
  const audit=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,alive:globalThis.desktopLabWorkers.size,
    hidden:globalThis.__passportE2EWindowAudit}));
  const count=async n=>{
    await expect(page.locator('[data-lab-count]')).toHaveAttribute('data-lab-count',String(n));
    await expect.poll(async()=>(await audit()).alive).toBe(n);
    if(slot)await expect.poll(()=>app.evaluate(()=>globalThis.desktopLabSlotCount())).toBe(n);
  };
  await click('호스트');
  await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});});
  assert.equal(await page.evaluate(()=>typeof window.require),'undefined');
  await click('새 호스트');
  await label('이름').fill('격리 시험');
  await label('서버 주소').fill('127.0.0.1');
  await label('포트').fill(String(server.port));
  await label('사용자 이름').fill('tester');
  await click('호스트 저장');
  await click('SSH 연결');
  const login=page.getByRole('dialog');
  await login.getByLabel('비밀번호',{exact:true}).fill('test-only-password');
  await login.getByRole('button',{name:'연결',exact:true}).click();
  step='ssh';
  await expect.poll(()=>server.shells.length).toBe(1);
  const terminal=page.locator('.terminal-pane').first();
  const pane=await terminal.getAttribute('data-pane-id');
  assert(pane);
  const ssh=page.locator('.workspace-tab:not([data-lab-id]) > .workspace-select').first();
  await click('파일');
  const left=label('왼쪽 경로');
  await expect(left).not.toHaveValue('');
  await left.fill(remote);
  await left.press('Enter');
  const file=page.getByRole('region',{name:'왼쪽 파일 패널'}).locator('tr').filter({hasText:'listing-test.txt'});
  await expect(file).toBeVisible();
  step='sftp';
  const sftp=await page.evaluate(async()=>{
    const boot=await window.passport.call('bootstrap',undefined);
    return window.passport.call('files.connect',{hostId:boot.document.hosts[0].id,
      secret:{type:'password',password:'test-only-password',privateKey:'',passphrase:''}});
  });
  assert.equal(sftp.protocol,'sftp');
  const list=async()=>assert(await page.evaluate(async endpoint=>{
    const result=await window.passport.call('files.list',{id:endpoint.id,path:endpoint.initialPath});
    return result.entries.some(entry=>entry.name==='listing-test.txt');
  },sftp));
  await list();
  const canvases=page.locator('canvas[aria-label^="원격 화면"]');
  const sample=async index=>{
    const canvas=canvases.nth(index);
    await expect(canvas).toBeVisible();
    const before=Number(await canvas.getAttribute('data-frame'));
    await expect.poll(async()=>Number(await canvas.getAttribute('data-frame')),{timeout:8000})
      .toBeGreaterThan(stream?Math.max(before,1):1);
    const [seq,width,height,first,last,middle]=await canvas.evaluate(node=>{
      const pixel=(x,y)=>[...node.getContext('2d').getImageData(x,y,1,1).data];
      return [Number(node.dataset.frame),node.width,node.height,pixel(0,0),
        pixel(node.width-1,node.height-1),pixel(node.width>>1,node.height>>1)];
    });
    assert.deepEqual(first,seq%2?[148,148,148,255]:[151,147,148,255]);
    if(stream){
      assert.deepEqual([width,height],wide?[2560,1440]:[321,181]);
      assert.deepEqual(last,apple?[255,Math.round((seq>>5&63)*255/63),Math.round((seq&31)*255/31),255]:
        [seq&255,seq>>>8&255,91,255]);
      assert.deepEqual(middle,[83,57,30,255]);
      samples++;
    }
  };
  if(process.argv.includes('--compare-memory')){
    assert(stream&&rfb&&!wide&&!apple&&!profile&&!soak);
    const {compare}=await import('./stream/memory.mjs');
    await compare({app,page,click,sample,count,file,list,ssh,terminal,pane,server,audit,errors,
      screens:process.argv.includes('--screens')});
    return;
  }
  for(let i=0;i<4;i++){
    await click('시험 화면 열기');
    await count(i+1);
    await sample(i);
  }
  await expect(action('시험 화면 열기')).toBeDisabled();
  await page.evaluate(()=>window.desktopLab.open());
  await expect.poll(async()=>(await audit()).rejected).toBe(1);
  await count(4);
  step='window ownership';
  const otherReady=app.waitForEvent('window',{timeout:10000});
  const otherId=await page.evaluate(()=>window.passport.call('window.create',undefined));
  const other=await otherReady;
  const ownerId=await page.locator('[data-lab-id]').first().getAttribute('data-lab-id');
  const openOther=other.getByRole('button',{name:'시험 화면 열기'});
  await openOther.click({timeout:10000});
  await expect(other.locator('[data-lab-count]')).toHaveAttribute('data-lab-count','1');
  await other.evaluate(id=>window.desktopLab.stop(id),ownerId);
  await expect.poll(async()=>(await audit()).rejected).toBe(2);
  assert.equal((await audit()).alive,5);
  if(slot)await expect.poll(()=>app.evaluate(()=>globalThis.desktopLabSlotCount())).toBe(5);
  await app.evaluate(({BrowserWindow},id)=>BrowserWindow.fromId(id).close(),otherId);
  await count(4);
  let switches=0;
  const holdStart=Date.now();
  let minuteChecks=0;
  const memoryKiB=[];
  const snapshots=[];
  let inspector;
  async function snapshot(stage){
    if(!profile&&!endurance)return;
    inspector??=await page.context().newCDPSession(page);
    const before=await inspector.send('Runtime.getHeapUsage');
    // Isolated synthetic renderer only. Collect totals, never a heap dump.
    await inspector.send('HeapProfiler.collectGarbage');
    const heap=await inspector.send('Runtime.getHeapUsage');
    const dom=await inspector.send('Memory.getDOMCounters');
    const usage=await app.evaluate(({app})=>{
      const {heapUsed,external,arrayBuffers}=process.memoryUsage();
      const byType={};
      for(const {type,memory} of app.getAppMetrics()){
        const entry=byType[type]??={workingKiB:0,privateKiB:0};
        entry.workingKiB+=memory.workingSetSize;
        entry.privateKiB+=memory.privateBytes??0;
      }
      return {heapUsed,external,arrayBuffers,byType};
    });
    const attached=await page.evaluate(()=>{
      function count(root){
        if(!root)return 0;
        const walker=document.createTreeWalker(root,NodeFilter.SHOW_ALL);
        let n=1;
        while(walker.nextNode())n++;
        return n;
      }
      const panels=[...document.querySelectorAll('[data-lab-canvas]')].map(c=>c.closest('.view'));
      return {all:count(document),terminal:count(document.querySelector('.terminal-pane')),
        screen:count(panels[0]),screens:panels.reduce((n,p)=>n+count(p),0),panels:panels.length};
    });
    if(endurance){
      const {readProcesses}=await import('./stream/endurance-93.mjs');
      const totals=await readProcesses(app);
      const reading={stage,elapsedMs:Date.now()-holdStart,delivered:(await audit()).delivered,
        frames:rfb.stats.mvs,before:before.usedSize,heap:heap.usedSize,backing:heap.backingStorageSize,
        main:usage.heapUsed,buffers:usage.arrayBuffers,dom,nodes:attached.all,...totals};
      snapshots.push(reading);
      console.log('enduranceSample='+JSON.stringify(reading));
    }else snapshots.push({stage,elapsedMs:Date.now()-holdStart,heap,dom,usage,attached});
  }
  if(soak||profile||endurance){
    // Each round leaves a different native decoder visible for the hold.
    // Check the identities and live endpoints, not only the sidebar count.
    const ids=await page.locator('[data-lab-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.labId));
    if(profile||endurance){
      await ssh.click();
      await snapshot('start');
    }
    for(let k=0;k<(endurance?120:75);k++){
      const j=k%4;
      await click('원격 화면 '+(j+1));
      await sample(j);
      const frame=async()=>Number(await canvases.nth(j).getAttribute('data-frame'));
      const seq=await frame();
      await new Promise(done=>setTimeout(done,rapid?1400:profile?6000:60000));
      assert((await frame())>seq+10);
      await sample(j);
      await click('파일');
      await expect(file).toBeVisible();
      await list();
      await ssh.click();
      await expect(page.locator('.view:not([hidden]) .pill').first()).toHaveText('1 / 1 연결');
      assert.equal(await terminal.getAttribute('data-pane-id'),pane);
      await terminal.locator('textarea').focus();
      const text='LAB68_MINUTE_'+k+'_OK';
      if(!omitEcho){
        await page.keyboard.type(text);
        await expect.poll(()=>server.input.join('').includes(text)).toBe(true);
      }
      assert.equal(server.shells.length,1);
      await count(4);
      assert.deepEqual(await page.locator('[data-lab-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.labId)),ids);
      switches+=3;
      minuteChecks++;
      if(stream&&minuteChecks%5===0){
        const bytes=await app.evaluate(({app})=>app.getAppMetrics().reduce((total,proc)=>total+proc.memory.workingSetSize,0));
        memoryKiB.push(bytes);
      }
      if(profile&&minuteChecks%15===0)await snapshot('round-'+minuteChecks);
      if(endurance&&minuteChecks%5===0)await snapshot('minute-'+minuteChecks);
      if(minuteChecks%5===0)console.log((profile?'rounds=':'checkMinutes=')+minuteChecks+' frames='+(await audit()).delivered);
    }
    if(profile){
      await page.waitForTimeout(60000);
      await snapshot('hidden-60s');
    }
  }
  const holdMs=Date.now()-holdStart;
  for(let i=0;i<12;i++){
    const j=i%4;
    await click('원격 화면 '+(j+1));
    await sample(j);
    await click('파일');
    await expect(file).toBeVisible();
    await list();
    await ssh.click();
    assert.equal(await terminal.getAttribute('data-pane-id'),pane);
    await expect(page.locator('.view:not([hidden]) .pill').first()).toHaveText('1 / 1 연결');
    await count(4);
    switches+=3;
  }
  await terminal.locator('textarea').focus();
  await page.keyboard.type('LAB68_ECHO');
  await expect.poll(()=>server.input.join('').includes('LAB68_ECHO')).toBe(true);
  assert.equal(server.shells.length,1);
  step='isolated failure';
  await app.evaluate(()=>[...globalThis.desktopLabWorkers.values()][1].child.kill());
  await count(3);
  await expect(action('원격 화면 2')).toHaveCount(0);
  await click('원격 화면 3');
  await sample(1);
  if(race){
    // Stop on a paint boundary while the component can still schedule
    // the next request. Drain the port before checking the counts.
    await canvases.nth(1).evaluate(el=>new Promise((resolve,reject)=>{
      const id=el.dataset.labCanvas;
      const timeout=setTimeout(()=>{observer.disconnect();reject(Error('paint timeout'));},6000);
      const observer=new MutationObserver(()=>{
        observer.disconnect();clearTimeout(timeout);
        window.desktopLab.stop(id);
        queueMicrotask(()=>{window.desktopLab.next(id);resolve();});
      });
      observer.observe(el,{attributes:true,attributeFilter:['data-frame']});
    }));
  }else await click('원격 화면 3 닫기');
  await count(2);
  if(race){
    const check=await audit();
    assert.equal(check.closedNext,0);
  }
  await sample(1);
  await click('시험 화면 열기');
  await count(3);
  await sample(2);
  const boot=await page.evaluate(()=>window.passport.call('bootstrap',undefined));
  assert.equal(boot.document.workspaces.length,1);
  assert.equal(boot.sessionStates.length,1);
  await list();
  step='reload';
  if(rapid||endurance){
    for(const j of [5,4,1])await click('원격 화면 '+j+' 닫기');
    await count(0);
    await ssh.click();
    await page.waitForTimeout(3000);
    await snapshot('closed-before-reload');
    await click('시험 화면 열기');
    await count(1);
    await sample(0);
  }
  await page.reload();
  await expect(action('시험 화면 열기')).toBeEnabled();
  await count(0);
  if(profile||endurance){
    await page.waitForTimeout(10000);
    await snapshot('released');
    await inspector.detach();
    if(profile&&slot){
      // Compare the screen subtrees with the terminal independently.
      // Sample counts only. Never serialize DOM content or user input.
      const samples=snapshots.map(({stage,elapsedMs,heap,dom,attached:a})=>[
        stage,elapsedMs,heap.usedSize,heap.backingStorageSize,dom.nodes,dom.jsEventListeners,
        a.all,a.terminal,a.screens,a.panels
      ]);
      assert.equal(samples.length,9);
      assert(samples.slice(0,7).every(r=>r[9]===4&&r[8]===samples[0][8]&&r[8]>0));
      assert(samples.slice(7).every(r=>r[8]===0&&r[9]===0));
      console.log('tabMemory='+JSON.stringify({echo:!omitEcho,samples}));
    }else if(profile)console.log('memoryReport='+JSON.stringify(snapshots));
    if(endurance)assert(holdMs>=7200000&&snapshots.length===27);
  }
  assert.equal(await page.evaluate(async id=>(await window.passport.call('files.connections',undefined))
    .some(endpoint=>endpoint.id===id),sftp.id),false);
  await click('시험 화면 열기');
  await count(1);
  await sample(0);
  await click('원격 화면 1 닫기');
  await count(0);
  if(stream)await expect.poll(async()=>(await audit()).helpers).toBe(0);
  const state=await audit();
  if(slot){
    assert.equal(state.limit,1);
    assert.equal(state.foreignStop,1);
    assert.equal(state.invalidCommand+state.unknownNext+state.closedNext+state.closedStop,0);
  }
  assert.equal(state.hidden.shown,0);
  assert.equal(state.hidden.focused,0);
  assert.equal(state.ended,rapid||endurance?8:7);
  assert.equal(state.started,rapid||endurance?8:7);
  assert.equal(state.peak,5);
  if(stream){
    assert.equal(state.helpersStarted,apple?7:0);
    assert(state.full>=6&&state.sparse>0&&state.merged>0);
    assert(state.bytes<state.fullBytes);
    if(rfb){
      await expect.poll(()=>rfb.stats.ended).toBe(rapid||endurance?8:7);
      assert.equal(rfb.stats.errors,0);
      assert(rfb.stats.mvs&&rfb.stats.raw&&rfb.stats.zlib&&rfb.stats.fragmented);
    }
  }
  assert.deepEqual(errors,[]);
  console.log('tabsReport='+JSON.stringify({...state,switches,sshSessions:server.shells.length,
    ...(race?{race}:{}),
    ...(slot?{slotsAfterClose:await app.evaluate(()=>globalThis.desktopLabSlotCount())}:{}),
    fileRevisits:12+minuteChecks,sftpListings:14+minuteChecks,crossWindowRejected:1,crash:1,reload:1,
    minuteChecks:profile?0:minuteChecks,profileRounds:profile?minuteChecks:0,holdMs,elapsedMs:Date.now()-start,
    ...(stream?{samples,apple,wide,rfb:rfb?.stats,memoryKiB}:{})}));
} catch(error){
  console.error('step='+step,errors,error.message.slice(0,450));
  process.exitCode=1;
} finally{
  try {if(app)await app.close();} finally {await rfb?.close();await server.close();}
}
}
await runSuite();
