// Isolated user trial. Viewing remains the default. The separate control
// button requires a trusted click and a new login. The developer check
// targets an explicitly created Mac test window with a private pasteboard.
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {realpath,mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {isIP} from 'node:net';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import electronPath from 'electron';
import {_electron as electron,expect} from '@playwright/test';

const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[0-9a-f]{8}$/);
assert.equal(process.platform,'win32');
const [mode]=process.argv.slice(2);
assert.deepEqual(process.argv.slice(2),[mode]);
assert(['--connect','--check','--check-idle','--check-link','--check-lifetime','--verify-prompt','--verify-view','--verify-motion','--verify-refresh','--verify-background',
  '--verify-control','--verify-control-close','--verify-shell','--verify-shell-replace-windows'].includes(mode));
const replaceWindows=mode==='--verify-shell-replace-windows';
const shell=mode==='--verify-shell'||replaceWindows;
const closeControl=mode==='--verify-control-close';
const control=mode==='--verify-control'||closeControl||shell;
const checkPrompt=mode==='--verify-prompt';
const link=mode==='--check-link';
const lifetime=mode==='--check-lifetime';
const idle=mode==='--check-idle'||link;
const hold=mode==='--verify-refresh';
const background=mode==='--verify-background';
const motion=mode==='--verify-motion'||hold||background;
const live=mode==='--connect'||mode==='--verify-view'||motion||checkPrompt||control;
const env={...process.env};
delete env.ELECTRON_RUN_AS_NODE;
delete env.PASSPORT_DEV_URL;
for(const k of Object.keys(env))if(k.startsWith('PASSPORT_'))delete env[k];
if(live){
  const {PASSPORT_LAB_USER:user,PASSPORT_LAB_IP:ip,PASSPORT_LAB_PIN:pin}=process.env;
  if(!ip||isIP(ip)!==4||!ip.startsWith('192.168.')||!pin||!/^[a-f0-9]{64}$/.test(pin)||
      !user||!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}$/.test(user))throw Error('Verified local target required');
  Object.assign(env,{PASSPORT_LAB_USER:user,PASSPORT_LAB_IP:ip,PASSPORT_LAB_PIN:pin});
}
const dir=await mkdtemp(join(root,'run-'));
console.log('profile='+dir.split(/[/\\]/).at(-1));
const common=['MANUAL','STAGES','TIMING','COMPACT','REGIONS','PIPELINE','STABLE','RETRY','TUNED',
  'FLOW','LEAN','FASTFEED','CREDITS','SHAPES','PARTIAL_COPIES','SLOT','CHART_RENEW','HANDOFF',
  'DEDICATED','WINDOW_TRIAL','GROUPED','DENSE_AC'];
for(const k of [...common,...(live?[]:['LARGE_FIXTURE','STEP_FIXTURE','BAND_FIXTURE'])])env['PASSPORT_LAB_'+k]='1';
Object.assign(env,{TEMP:dir,TMP:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),PASSPORT_DISABLE_UPDATE_CHECK:'1',
  PASSPORT_LAB_PREFIX:'0',PASSPORT_LAB_READY:'observe',PASSPORT_E2E_WINDOW_MODE:live?'passive':'hidden',
  PASSPORT_LAB_SOAK:live?'live120':idle?'pulse15':lifetime?'fast120':'cancel',PASSPORT_LAB_SOURCE:live?'apple-preview':'apple-stall'});
if(idle)Object.assign(env,{PASSPORT_LAB_TEST_REFRESH:'1',PASSPORT_LAB_CHART_FAULT:link?'none':'loss'});
if(hold)env.PASSPORT_LAB_DEFER_SUBSCRIPTION='1';
if(mode==='--connect'||control||checkPrompt)env.PASSPORT_LAB_CONTROL_OFFER='1';
if(shell){
  env.PASSPORT_LAB_SHELL_PROBE=randomBytes(16).toString('hex');
}else if(control)env.PASSPORT_LAB_CONTROL_PROBE=randomBytes(16).toString('hex');

if(mode==='--connect'){
  const client=spawn(electronPath,[root],{cwd:root,env,stdio:'ignore',windowsHide:true});
  console.log('appPid='+client.pid);
  const [status]=await once(client,'exit');
  assert.equal(status,0);
}else{
  // The motion check samples only the known synthetic markers and text
  // after switching tabs. All other modes check metadata and lifecycle.
  const observer=motion?await import('./observe.mjs'):null;
  const chart=motion?await observer.chartSource(1,hold||background):null;
  const outcomes=[];
  const app=await electron.launch({args:[root],env,timeout:30000});
  const errors=[];
  try{
    const appPid=await app.evaluate(()=>process.pid);
    console.log('appPid='+appPid);
    const page=await app.firstWindow({timeout:18000});
    page.on('pageerror',e=>errors.push(e.name));
    const screen=page.locator('canvas[data-lab-canvas]');
    const btn=name=>page.getByRole('button',{name,exact:true});
    const click=async name=>{const b=btn(name);await expect(b).toBeEnabled();await b.evaluate(x=>x.click());};
    const state=()=>app.evaluate(()=>({
      ...globalThis.desktopLabAudit,alive:globalThis.desktopLabWorkers.size,
      hidden:globalThis.__passportE2EWindowAudit,
      slots:globalThis.desktopLabSlotCount?.()??0,helper:globalThis.desktopLabTrace?.helperPid??0,
      receiver:globalThis.desktopLabWorkers.values().next().value?.child.pid??0,
      stages:globalThis.desktopLabTrace?.sessionStages??[]}));
    const released=async count=>{
      await expect(screen).toHaveCount(0);
      await expect(btn('Mac mini 다시 연결')).toBeEnabled({timeout:10000});
      await expect.poll(async()=>{const v=await state();return v.alive+v.helpers+v.slots},{timeout:8000}).toBe(0);
      const done=await state();
      assert.deepEqual([done.started,done.ended,done.peak,done.invalidCommand,done.foreignStop,done.unknownNext],
        [count,count,1,0,0,0]);
      assert.deepEqual(await app.evaluate(()=>[globalThis.desktopLabTimes?.size??0,
        globalThis.desktopLabTrace?.rows?.size??0,globalThis.desktopLabTrace?.chartPulses?.length??0]),[0,0,0]);
      console.log('viewReleased='+JSON.stringify([done.ended,done.delivered,done.alive,done.helpers,done.slots]));
    };
    const expected=live?[2560,1440]:[512,256];
    await expect(btn('Mac mini 연결')).toBeEnabled({timeout:20000});
    assert.equal((await state()).started,0);
    if(lifetime){
      assert(!live&&!control&&env.PASSPORT_E2E_WINDOW_MODE==='hidden'&&!env.PASSPORT_LAB_IP);
      const {checkLifetime}=await import('./test-lifetime-94.mjs');
      await checkLifetime({app,page,screen,click,state,released});
      assert.deepEqual(errors,[]);
    }
    if(link){
      assert(!live&&!control&&env.PASSPORT_E2E_WINDOW_MODE==='hidden'&&!env.PASSPORT_LAB_IP);
      const {verifyNetwork}=await import('./test-link-94.mjs');
      await verifyNetwork({app,page,screen,btn,click,state,released});
      assert.deepEqual(errors,[]);
    }
    for(let n=1;checkPrompt&&n<=2;n++){
      const owner=await app.evaluate(({BrowserWindow})=>{
        const win=BrowserWindow.getAllWindows().find(w=>w.isVisible()&&w.isFocusable());
        return win?.getNativeWindowHandle().readBigUInt64LE().toString();
      });
      assert(owner);
      if(n===1)await click('Mac mini 연결');
      else await btn('Mac mini 제어').click();
      await expect.poll(async()=>(await state()).stages,{timeout:18000}).toEqual(['prompt']);
      const pwsh=join(process.env.ProgramFiles,'PowerShell','7','pwsh.exe');
      const {stdout}=await promisify(execFile)(pwsh,['-NoProfile','-NonInteractive','-File',
        join(root,'stream','check-dialog.ps1'),'-Owner',owner,'-AppId',String(appPid),
        '-LauncherId',String(app.process().pid)],
        {cwd:root,windowsHide:true,timeout:20000});
      console.log(stdout.trim());
      await released(n);
      const after=await state();
      assert.deepEqual(after.stages,['prompt','cancelled']);
      assert.equal(after.delivered,0);
      await expect(page.getByRole('alert')).toContainText('로그인을 취소했습니다');
      assert.equal(stdout.trim(),'promptCheck=1,1,1');
    }
    for(let attempt=0;attempt<(checkPrompt||link||lifetime?0:idle||hold||background||control?1:live?2:4);attempt++){
      if(control){
        await page.bringToFront();
        await expect.poll(()=>page.evaluate(()=>document.hasFocus())).toBe(true);
        await btn('Mac mini 제어').click();
      }else await click(attempt?'Mac mini 다시 연결':'Mac mini 연결');
      if(shell){
        // Emit only enumerated states, even if login fails before any frame.
        // Avoid a Playwright DOM dump on timeout. Never inspect the dialog.
        const until=performance.now()+185000;
        let logged=0;
        for(;;){
          const {stages}=await state();
          for(const stage of stages.slice(logged))console.log('sessionStage='+stage);
          logged=stages.length;
          if(stages.some(s=>['cancelled','rejected','stopped'].includes(s))||performance.now()>=until)
            throw Error('Shell trial login ended without a frame');
          if(await screen.evaluateAll(list=>list.some(c=>Number(c.dataset.frame)>0)))break;
          await page.waitForTimeout(240);
        }
      }else await expect(screen).toHaveAttribute('data-frame',/^[1-9]/,{timeout:live?185000:20000});
      const s=await state();
      console.log('helperPid='+s.helper+' receiverPid='+s.receiver);
      if(!shell)for(const stage of s.stages)console.log('sessionStage='+stage);
      assert.deepEqual([s.started,s.alive,s.helpers,s.slots],[attempt+1,1,1,1]);
      await expect(btn('Mac mini 연결됨')).toBeDisabled();
      if(control){
        const {verify}=await import(shell?'./shell-test-91.mjs':'./control-test-90.mjs');
        await verify({root,app,page,screen,btn,trial:shell?env.PASSPORT_LAB_SHELL_PROBE:env.PASSPORT_LAB_CONTROL_PROBE,closeControl,replaceWindows});
        if(!closeControl)await released(attempt+1);
        continue;
      }
      await expect(btn('입력 정지')).toHaveCount(0);
      await expect(screen).not.toHaveAttribute('tabindex','0');
      if(idle){
        const refresh=btn('화면 갱신');
        const stats=()=>app.evaluate(()=>{
          const h=globalThis.desktopLabTrace;
          return [h.renewals.length,h.chartRefresh?.[0]??0];
        });
        await expect(screen).toHaveAttribute('data-frame','2');
        await expect(refresh).toBeDisabled();
        await expect(refresh).toBeEnabled({timeout:3600});
        assert.deepEqual(await stats(),[0,0]);
        await click('화면 갱신');
        await expect(refresh).toBeDisabled();
        await expect.poll(stats,{timeout:4800}).toEqual([1,2]);
        await expect.poll(async()=>Number(await screen.getAttribute('data-frame')),{timeout:5500}).toBeGreaterThan(2);
        await expect(refresh).toBeDisabled();
        console.log('manualRefresh='+JSON.stringify(await stats()));
      }
      if(!live&&!idle&&attempt===0){
        const nextWindow=app.waitForEvent('window',{timeout:10000});
        const id=await page.evaluate(()=>window.passport.call('window.create',undefined));
        const other=await nextWindow;
        const start=other.getByRole('button',{name:'Mac mini 연결',exact:true});
        await expect(start).toBeEnabled({timeout:15000});
        await start.evaluate(b=>b.click());
        await expect(other.locator('.workspace-sidebar [role="alert"]')).toContainText('다른 창');
        await expect(other.locator('.toast.error')).toHaveCount(0);
        await expect(other.getByRole('button',{name:'Mac mini 다시 연결'})).toBeEnabled();
        assert.equal((await state()).alive,1);
        await app.evaluate(({BrowserWindow},n)=>BrowserWindow.fromId(n).close(),id);
      }
      const size=()=>screen.evaluate(c=>[c.width,c.height]);
      assert.deepEqual(await size(),expected);
      await click('원본 크기');
      await expect(btn('창에 맞추기')).toHaveAttribute('aria-pressed','true');
      assert.deepEqual(await screen.evaluate(c=>[c.clientWidth,c.clientHeight]),expected);
      await click('창에 맞추기');
      const fits=()=>screen.evaluate(c=>{
        const p=c.parentElement;
        return c.clientWidth>0&&c.clientHeight>0&&p.scrollWidth===p.clientWidth&&p.scrollHeight===p.clientHeight;
      });
      await expect.poll(fits).toBe(true);
      await click('시작');
      await expect(screen).toBeHidden();
      assert.equal(await page.evaluate(()=>window.desktopLab.refresh(document.querySelector('canvas[data-lab-canvas]').dataset.labCanvas)),false);
      await click('Mac mini');
      await expect(screen).toBeVisible();
      assert.deepEqual(await size(),expected);
      console.log('viewReady='+JSON.stringify([attempt+1,...expected,1]));
      if(motion){
        // Keep the same session behind the start page. No Mac test window
        // until the pause ends. Sample only monotonic counters in this phase.
        const sample=()=>app.evaluate(()=>{
          const p=globalThis.desktopLabTrace.chartPulses.at(-1);
          return [globalThis.desktopLabAudit.delivered,p?.[0]??0,p?.[3]??0,p?.[6]??0];
        });
        if(background){
          await click('시작');
          await expect(screen).toBeHidden();
          const start=performance.now();
          for(let i=0;i<=42;i++){
            if(i)await page.waitForTimeout(Math.max(0,start+30000*i-performance.now()));
            const status=await state();
            assert.deepEqual([status.started,status.alive,status.helpers,status.slots],[1,1,1,1]);
            assert(await screen.isHidden());
            console.log('viewIdle='+JSON.stringify([i,Math.round(performance.now()-start),...await sample()]));
          }
        }
        const before=(await state()).delivered;
        const onOpening=background?async()=>{
          // Hold the neutral marker on the Mac until its first observation
          // after returning to the tab. No new change can hide an old image.
          await page.waitForTimeout(1100);
          assert(await screen.isHidden());
          const [delivered,pulses,bytes,sequence]=await sample();
          const old=Number(await screen.getAttribute('data-frame'));
          const when=performance.now();
          await click('Mac mini');
          await expect(screen).toBeVisible();
          const inspect=()=>page.evaluate(observer.observe,{inspectReset:true});
          await expect.poll(async()=>(await inspect()).id,{timeout:7500,intervals:[50,80,100]}).toBe(0);
          const elapsed=Math.round(performance.now()-when);
          const current=await inspect();
          console.log('viewReturn='+JSON.stringify([old,current.serial,elapsed,delivered,pulses,bytes,sequence]));
          assert(current.visible&&current.serial>=old);
        }:hold?async()=>{
          // The source has now read back its own neutral marker. Prove it
          // is missing before requesting the normal single-tab renewal.
          const inspect=()=>page.evaluate(observer.observe,{inspectReset:true});
          const stats=()=>app.evaluate(()=>{
            const h=globalThis.desktopLabTrace;
            return [h.screenEvents.filter(t=>t[2]!==1).length,h.renewals.length,
              h.renewals.at(-1)?.[0]??0,h.chartRefresh?.[0]??0];
          });
          const refresh=btn('화면 갱신');
          await expect(refresh).toBeEnabled({timeout:6000});
          const old=await inspect();
          assert(old.visible&&old.serial>=2&&old.id!==0);
          assert.deepEqual(await stats(),[0,0,0,0]);
          const when=performance.now();
          await click('화면 갱신');
          await expect.poll(async()=>(await inspect()).id,{timeout:7500,intervals:[50,80,100]}).toBe(0);
          const delay=Math.round(performance.now()-when);
          const fresh=await inspect();
          assert(fresh.visible&&fresh.serial>old.serial);
          await expect.poll(async()=>(await stats()).slice(0,3)).toEqual([1,1,old.serial]);
          console.log('viewRenewed='+JSON.stringify([old.serial,fresh.serial,delay,...await stats()]));
        }:null;
        const t=await observer.measure(page,chart,app,false,null,false,null,onOpening);
        const after=await state();
        const glyph=t.rows.filter(r=>r.glyph&&r.glyph.diff===0&&r.glyph.inkLost===0).length;
        const ok=observer.chartOutcome(t,after.delivered-before)==='complete'&&glyph===48;
        outcomes.push(ok);
        const {startRtt,endRtt,skew}=t.clock;
        console.log('viewMotion='+JSON.stringify([attempt+1,after.delivered-before,
          startRtt,endRtt,skew,t.quality.finalId,t.quality.backwards,glyph,
          t.rows.map(r=>[r.id,Number(r.source),r.ms])]));
      }else if(live)await page.waitForTimeout(6500);
      await click(attempt%2?'Mac mini 닫기':'연결 끊기');
      await released(attempt+1);
    }
    if(!live&&!idle&&!lifetime){
      await click('Mac mini 다시 연결');
      await click('연결 취소');
      await released(5);
      await click('Mac mini 다시 연결');
      await expect(screen).toHaveAttribute('data-frame',/^[1-9]/,{timeout:20000});
      // A lost fixture has no close request from the renderer.
      await app.evaluate(()=>globalThis.desktopLabWorkers.values().next().value.stop());
      await released(6);
      await expect(page.getByRole('alert')).toContainText(/종료|접속하지 못했습니다|끊겼습니다/);
      await click('Mac mini 다시 연결');
      await expect(screen).toHaveAttribute('data-frame',/^[1-9]/,{timeout:20000});
      await expect(page.getByRole('alert')).toHaveCount(0);
      await click('연결 끊기');
      await released(7);
    }
    if(motion)assert.deepEqual(outcomes,hold||background?[true]:[true,true],'incomplete chart');
    assert.equal(errors.length,0,'renderer error');
  }finally{await app.close();}
}
