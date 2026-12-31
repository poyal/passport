// Render the real tab and its event filter in a hidden, disposable Electron
// window. The only destination for input is a local array, never the host.
import {build} from 'esbuild';
import {join} from 'node:path';
import {mkdtemp,writeFile,readdir} from 'node:fs/promises';
import {_electron as electron,expect} from '@playwright/test';
import assert from 'node:assert/strict';

const root=process.cwd();
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[0-9a-f]{8}$/);
const test=await mkdtemp(join(root,'recovery-ui-'));
const base=join(root,'dist','renderer','assets');
const styles=(await readdir(base)).filter(p=>/^[\w.-]+\.css$/.test(p));
assert(styles.length);
await writeFile(join(test,'index.html'),'<meta charset="utf-8">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'self\' \'unsafe-inline\'; script-src \'self\'">'+
  styles.map(s=>'<link rel="stylesheet" href="../dist/renderer/assets/'+s+'">').join('')+
  '<div id="fixture"></div><script src="fixture.js"></script>',{flag:'wx'});
await build({stdin:{contents:`
  import {createRoot} from 'react-dom/client';
  import {useState} from 'react';
  import {useDesktopLab} from './DesktopLab';
  import {capture} from './stream/capture-90';
  import {ScreenRecovery} from './stream/recovery-94';
  const fixture=document.getElementById('fixture');
  let notify,control,front=true;
  window.commands=[];
  window.inputs=[];
  // Simulate only the composition flag on one key release. The event is
  // delivered by Chromium in this hidden fixture, with no OS IME change.
  window.addEventListener('keyup',e=>{
    if(window.composingRelease&&e.code==='ShiftLeft'){
      Object.defineProperty(e,'isComposing',{value:true});
    }
  },true);
  // There is never a native copy/paste fallback in this private test,
  // even if the capture under test stops handling a shortcut.
  for(const kind of ['copy','cut','paste'])window.addEventListener(kind,e=>e.preventDefault(),true);
  window.addEventListener('keydown',e=>{
    if(e.ctrlKey&&['KeyC','KeyV','KeyX'].includes(e.code))e.preventDefault();
  },true);
  window.desktopLab={listen(f){notify=f;return ()=>{}},next(){},stop(){}};
  function Test(){
    const [tab,setTab]=useState('home');
    window.activate=setTab;
    return useDesktopLab(tab,setTab).views;
  }
  createRoot(fixture).render(<Test/>);
  window.isReady=()=>!!notify;
  window.openTab=(id,control)=>{notify({type:'manual',offer:true});notify({type:'opened',id,control});};
  window.endTab=id=>{control?.dispose();notify({type:'closed',id});};
  window.reply=(id,status,issue,done=true)=>{
    if(done&&control?.id===id)control.finish(status);
    notify({type:'actionReply',id,status,issue,amount:done?3:undefined,done});
  };
  window.front=v=>{front=v;};
  window.link=(state,blocked)=>{
    control.suspend(blocked);
    notify({type:'link',id:'example',state,blocked});
  };
  window.testRecovery=()=>{
    const id='example',c=document.querySelector('canvas');
    const view=new ScreenRecovery(state=>window.link(state,view.blocked),v=>v===2);
    window.desktopLab.refresh=target=>target===id&&view.manual(2,10000);
    window.paint=n=>{
      c.dataset.frame=String(n);
      view.paint(n,performance.now());
      notify({type:'painted',id});
    };
    window.expire=()=>{
      view.tick(18000,{serial:2,visible:true});
      notify({type:'refreshReply',id,serial:2,ok:true});
    };
    window.paint(2);
  };
  window.progress=(status,amount,total)=>{
    notify({type:'actionReply',id:'example',status,amount,total,done:false});
  };
  window.forward=value=>{
    if(value.done)control.finish(value.status);
    notify({type:'actionReply',id:'example',...value});
  };
  window.bind=id=>{
    // Only the synthetic view has simulated visibility and focus. The
    // native window stays hidden. Trusted vs. untrusted events are real.
    Object.defineProperty(document,'hasFocus',{value:()=>front});
    Object.defineProperty(document,'visibilityState',{get:()=>front?'visible':'hidden'});
    const c=document.querySelector('canvas');
    c.width=2560;c.height=1440;
    control=capture(id,{postMessage(event){
      if(event.type==='action'){
        window.commands.push(event.name);
        if(window.integrating)void window.dispatch93(event.name,event.text);
      }
      if(event.type==='input')window.inputs.push(event.event);
    }},()=>true);
  };
`,resolveDir:root,loader:'tsx'},platform:'browser',jsx:'automatic',format:'iife',bundle:true,
  define:{'process.env.NODE_ENV':'"production"'},outfile:join(test,'fixture.js')});
const main=join(test,'fixture.cjs');
await writeFile(main,`
  const {app,BrowserWindow}=require('electron'),path=require('node:path');
  app.setPath('userData',__dirname);
  app.setPath('sessionData',__dirname);
  app.commandLine.appendSwitch('disable-background-networking');
  global.audit={shown:0,focus:0};
  app.whenReady().then(async()=>{
    const win=new BrowserWindow({show:false,useContentSize:true,width:844,height:560,
      webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});
    win.on('show',()=>global.audit.shown++);
    win.on('focus',()=>global.audit.focus++);
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.session.webRequest.onBeforeRequest((d,done)=>done({cancel:!d.url.startsWith('file:')}));
    await win.loadFile(path.join(__dirname,'index.html'));
  });
  app.on('window-all-closed',()=>app.quit());
`,{flag:'wx'});
const env={...process.env,TEMP:test,TMP:test,TMPDIR:test};
for(const key of Object.keys(env))if(key.startsWith('PASSPORT_')||key==='ELECTRON_RUN_AS_NODE')delete env[key];
const app=await electron.launch({args:[main,'--user-data-dir='+test],cwd:root,env,timeout:18000});
try{
  const page=await app.firstWindow({timeout:15000});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.name));
  await page.waitForFunction(()=>window.isReady?.(),undefined,{timeout:9000});
  await page.evaluate(()=>window.openTab('example',true));
  const retry=page.getByRole('button',{name:'저장한 파일 다시 복사',exact:true});
  const label=page.locator('[data-lab-result]');
  await expect(label).toHaveAttribute('data-lab-result','idle');
  await expect(retry).toHaveCount(0);
  await page.evaluate(()=>window.bind('example'));
  await page.evaluate(()=>window.reply('unrelated','savedOnly','busy'));
  await expect(retry).toHaveCount(0);
  for(const [issue,part] of [['busy','사용 중'],['changed','새 내용을 유지'],['stopped','중단'],['other','복사하지 못했습니다']]){
    await page.evaluate(issue=>window.reply('example','savedOnly',issue),issue);
    await expect(label).toContainText(part);
    await expect(retry).toBeEnabled();
  }
  for(const width of [844,1220]){
    await app.evaluate(({BrowserWindow},w)=>BrowserWindow.getAllWindows()[0].setContentSize(w,560),width);
    await expect.poll(()=>page.evaluate(()=>innerWidth)).toBe(width);
    const fit=await retry.evaluate(button=>{
      const r=button.getBoundingClientRect(),c=document.querySelector('canvas').getBoundingClientRect(),
        txt=document.querySelector('[data-lab-result]'),t=txt.getBoundingClientRect();
      return [r.left>=0&&r.right<=innerWidth&&r.bottom<=c.top,txt.scrollWidth<=txt.clientWidth,
        t.right<=r.left||t.bottom<=r.top,c.height>210];
    });
    assert(fit.every(Boolean),'Recovery layout '+width+' '+JSON.stringify(fit));
  }
  await retry.evaluate(b=>b.click());
  await page.evaluate(()=>window.front(false));
  await retry.click({timeout:3000});
  assert.deepEqual(await page.evaluate(()=>window.commands),[]);
  await page.evaluate(()=>window.front(true));
  await page.getByRole('button',{name:'입력 정지',exact:true}).click();
  await expect(retry).toHaveCount(0);
  await page.getByRole('button',{name:'입력 재개',exact:true}).click();
  await expect(retry).toBeEnabled();
  await retry.click();
  await retry.click();
  assert.deepEqual(await page.evaluate(()=>window.commands),['retryCopy']);
  await page.evaluate(()=>window.reply('example','checkingSaved',undefined,false));
  await expect(retry).toHaveCount(0);
  await page.evaluate(()=>window.reply('example','filesRecopied'));
  await expect(label).toContainText('Ctrl+V');
  await expect(retry).toHaveCount(0);
  await page.evaluate(()=>window.reply('example','savedChanged'));
  await expect(label).toContainText('받은 폴더');
  await expect(retry).toHaveCount(0);
  const send=page.getByRole('button',{name:'폴더 보내기',exact:true});
  const canvas=page.locator('[data-lab-canvas]');
  const banner=page.locator('[data-lab-link]');
  for(const width of [760,844,1024,1220]){
    await app.evaluate(({BrowserWindow},w)=>BrowserWindow.getAllWindows()[0].setContentSize(w,560),width);
    await expect.poll(()=>page.evaluate(()=>innerWidth)).toBe(width);
    await expect(send).toBeEnabled();
    const layout=await page.evaluate(()=>{
      const buttons=[...document.querySelectorAll('button[data-lab-action]')];
      const boxes=buttons.map(b=>b.getBoundingClientRect());
      const rect=document.querySelector('canvas').getBoundingClientRect();
      return rect.height>210&&boxes.every((b,i)=>b.left>=0&&b.right<=innerWidth&&b.bottom<=rect.top&&
        boxes.slice(i+1).every(p=>p.top>=b.bottom||p.bottom<=b.top||p.left>=b.right||p.right<=b.left));
    });
    assert(layout,'control layout '+width);
  }
  await send.evaluate(b=>b.click());
  assert.deepEqual(await page.evaluate(()=>window.commands),['retryCopy']);
  await send.click();await send.click();
  assert.deepEqual(await page.evaluate(()=>window.commands),['retryCopy','sendFolder']);
  await page.evaluate(()=>window.progress('progress',2415919104,4294967296));
  await expect(label).toContainText('56% · 2.25 GiB / 4.00 GiB');
  await expect(send).toBeDisabled();
  await page.evaluate(()=>window.progress('resuming',2));
  await expect(label).toContainText('2/4');
  await page.evaluate(()=>window.link('offline',true));
  await expect(banner).toContainText('네트워크');
  await page.getByRole('button',{name:'전송 취소',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.commands),['retryCopy','sendFolder','cancel']);
  await page.evaluate(()=>window.reply('example','cancelled'));
  await expect(send).toBeDisabled();
  await page.evaluate(()=>window.link('ready',false));
  await expect(send).toBeEnabled();
  // Hold a key and mouse button when the link drops. All events stay inside
  // this disposable page's sink, never a desktop or a native input device.
  await canvas.click();
  await page.keyboard.down('Control');
  await page.keyboard.down('b');
  const rect=await canvas.boundingBox();
  await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
  await page.mouse.down();
  const held=await page.evaluate(()=>window.inputs);
  assert(held.some(e=>e[0]===-2&&e[2]===1)&&held.some(e=>e[0]===-1&&e[2]===1),'held inputs');
  await page.evaluate(()=>window.link('offline',true));
  await expect(canvas).not.toHaveAttribute('tabindex','0');
  const from=await page.evaluate(()=>window.inputs.length);
  assert.equal(await page.evaluate(()=>window.inputs.at(-1)[0]),-3);
  await page.mouse.up();await page.keyboard.up('b');await page.keyboard.up('Control');
  for(const stage of ['offline','settling','refreshing','stalled']){
    await page.evaluate(v=>window.link(v,true),stage);
    await expect(banner).toHaveAttribute('data-lab-link',stage);
    await canvas.click();await page.keyboard.press('a');
    await expect(send).toBeDisabled();
  }
  assert.deepEqual(await page.evaluate(n=>window.inputs.slice(n).filter(v=>v[0]!==-3),from),[]);
  await page.evaluate(()=>window.link('ready',false));
  await expect(banner).toHaveCount(0);
  await page.keyboard.press('b');
  assert.deepEqual(await page.evaluate(n=>window.inputs.slice(n).filter(v=>v[0]!==-3),from),[]);
  await canvas.click();await page.keyboard.press('b');
  const resumed=await page.evaluate(n=>window.inputs.slice(n).filter(v=>v[0]===-2),from);
  assert.deepEqual(resumed,[[-2,98,1],[-2,98,0]]);
  await page.keyboard.press('F8');
  await page.getByRole('button',{name:'입력 정지',exact:true}).click();
  await page.evaluate(()=>{window.link('offline',true);window.link('ready',false);});
  await expect(send).toBeDisabled();
  await page.getByRole('button',{name:'입력 재개',exact:true}).click();
  await expect(send).toBeEnabled();
  console.log('linkUI='+JSON.stringify({widths:[760,844,1024,1220],stages:4,stale:0,after:resumed.length,paused:true}));
  await canvas.click();
  const mark=await page.evaluate(()=>[window.inputs.length,window.commands.length]);
  await canvas.evaluate(el=>{
    el.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyS',key:'s',bubbles:true}));
    el.dispatchEvent(new PointerEvent('pointerdown',{isPrimary:true,pointerType:'mouse',buttons:1,bubbles:true}));
    el.dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true}));
  });
  await page.keyboard.down('ControlRight');
  await page.keyboard.press('c');
  await page.keyboard.up('ControlRight');
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('ShiftRight');
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('ShiftRight');
  const keyboard=await page.evaluate(([n])=>window.inputs.slice(n),mark);
  assert.deepEqual(keyboard,[[-2,65507,1],[-2,99,1],[-2,99,0],[-2,65507,0],[-2,65505,1],[-2,65505,0]]);
  assert.equal(await page.evaluate(()=>window.commands.length),mark[1]);
  const keyBase=await page.evaluate(()=>window.inputs.length);
  await page.keyboard.down('ShiftLeft');
  await page.evaluate(()=>{window.composingRelease=true;});
  await page.keyboard.up('ShiftLeft');
  await page.evaluate(()=>{window.composingRelease=false;});
  const released=await page.evaluate(n=>window.inputs.slice(n).filter(v=>v[0]===-2),keyBase);
  assert.deepEqual(released,[[-2,65505,1],[-2,65505,0]]);
  // If a physical key remains down through F8, repeat events after a
  // new click must not restart that key. A fresh press still works.
  await page.keyboard.down('j');await page.keyboard.press('F8');
  await canvas.click();
  const repeatBase=await page.evaluate(()=>window.inputs.length);
  await page.keyboard.down('j');await page.keyboard.up('j');
  const repeated=await page.evaluate(n=>window.inputs.slice(n).filter(v=>v[0]===-2),repeatBase);
  assert.deepEqual(repeated,[]);
  await page.keyboard.press('j');
  const fresh=await page.evaluate(n=>window.inputs.slice(n).filter(v=>v[0]===-2),repeatBase);
  assert.deepEqual(fresh,[[-2,106,1],[-2,106,0]]);
  const repeatMark=await page.evaluate(()=>window.inputs.length);
  await page.keyboard.down('h');await page.keyboard.down('h');await page.keyboard.up('h');
  const heldRepeat=await page.evaluate(n=>window.inputs.slice(n).filter(v=>v[0]===-2),repeatMark);
  assert.deepEqual(heldRepeat,[[-2,104,1],[-2,104,1],[-2,104,0]]);
  // A Control key held in another tab must not authorize a clipboard read.
  const gestures=await page.evaluate(()=>window.commands.length);
  await page.keyboard.press('F8');
  await page.keyboard.down('ControlRight');await canvas.click();
  await page.keyboard.press('v');await page.keyboard.up('ControlRight');
  await page.keyboard.press('F8');
  await page.keyboard.down('ControlLeft');await canvas.click();
  await page.keyboard.press('c');await page.keyboard.up('ControlLeft');
  const orphanGestures=await page.evaluate(n=>window.commands.length-n,gestures);
  assert.equal(orphanGestures,0);
  console.log('focusGuard='+JSON.stringify({compositionRelease:released.length,staleRepeats:repeated.length,
    fresh:fresh.length,heldRepeat:heldRepeat.length,orphanGestures}));
  const area=await canvas.boundingBox();
  assert(area&&area.width>0&&area.height>0);
  const mouse=await page.evaluate(()=>window.inputs.length);
  await page.mouse.move(area.x+area.width/2,area.y+area.height/2);
  await page.mouse.down({button:'right'});await page.mouse.up({button:'right'});
  await page.mouse.down({button:'middle'});await page.mouse.up({button:'middle'});
  await page.mouse.wheel(0,120);await page.mouse.wheel(0,-120);
  await expect.poll(()=>page.evaluate(n=>window.inputs.slice(n).filter(v=>v[0]===-1&&v[2]).map(v=>v[2]),mouse))
    .toEqual([4,2,16,8]);
  await page.mouse.down();
  await page.mouse.move(1,1);
  await page.mouse.up();
  const dragged=await page.evaluate(n=>window.inputs.slice(n).filter(v=>v[0]===-1).at(-1),mouse);
  assert.deepEqual(dragged,[-1,0,0]);
  await page.keyboard.press('F8');
  await expect(canvas).not.toBeFocused();
  console.log('trustedInput='+JSON.stringify({keyEvents:keyboard.length,untrusted:0,buttons:[4,2],wheel:[16,8],dragged,release:true}));
  await page.evaluate(()=>window.testRecovery());
  const manual=page.getByRole('button',{name:'화면 갱신',exact:true});
  await expect(manual).toBeEnabled({timeout:5000});
  await manual.click();
  await expect(banner).toHaveAttribute('data-lab-link','refreshing');
  await expect(send).toBeDisabled();
  const stale=await page.evaluate(()=>window.inputs.length);
  await page.evaluate(()=>window.expire());
  await expect(banner).toHaveAttribute('data-lab-link','stalled');
  await expect(manual).toBeDisabled();
  await canvas.click();await page.keyboard.press('k');
  await page.evaluate(()=>window.activate('home'));
  await expect(canvas).toBeHidden();
  await page.evaluate(()=>window.paint(3));
  await page.waitForTimeout(2450);
  await page.evaluate(()=>window.activate('desktop-lab-example'));
  await expect(banner).toHaveCount(0);
  await expect(send).toBeEnabled();await expect(manual).toBeEnabled();
  await page.keyboard.press('k');
  assert.deepEqual(await page.evaluate(n=>window.inputs.slice(n).filter(v=>v[0]!==-3),stale),[]);
  await canvas.click();await page.keyboard.press('k');
  const restarted=await page.evaluate(n=>window.inputs.slice(n).filter(v=>v[0]===-2),stale);
  assert.deepEqual(restarted,[[-2,107,1],[-2,107,0]]);
  await page.keyboard.press('F8');
  console.log('hiddenReturn='+JSON.stringify({blocked:true,stale:0,fresh:restarted.length,refreshAvailable:true}));
  if(process.argv[3]==='--integration'){
    const {bridge}=await import('./test-bridge-94.mjs');
    await bridge(page);
  }
  await page.evaluate(()=>window.endTab('example'));
  await expect(label).toHaveCount(0);
  await page.evaluate(()=>window.openTab('viewer',false));
  await expect(page.locator('canvas')).toHaveCount(1);
  await page.evaluate(()=>window.reply('viewer','savedOnly','busy'));
  await expect(retry).toHaveCount(0);
  await expect(send).toHaveCount(0);
  assert.deepEqual(errors,[]);
  assert.deepEqual(await app.evaluate(()=>global.audit),{shown:0,focus:0});
  console.log('recoveryUI=[844,1220,4,1,0,0]');
}finally{await app.close();}
