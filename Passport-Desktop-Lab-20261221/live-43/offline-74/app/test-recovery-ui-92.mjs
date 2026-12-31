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
  const fixture=document.getElementById('fixture');
  let notify,control,front=true;
  window.commands=[];
  window.desktopLab={listen(f){notify=f;return ()=>{}},next(){},stop(){}};
  function Test(){
    const [tab,setTab]=useState('home');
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
  window.bind=id=>{
    // Only the synthetic view has simulated visibility and focus. The
    // native window stays hidden. Trusted vs. untrusted events are real.
    Object.defineProperty(document,'hasFocus',{value:()=>front});
    Object.defineProperty(document,'visibilityState',{get:()=>front?'visible':'hidden'});
    const c=document.querySelector('canvas');
    c.width=2560;c.height=1440;
    control=capture(id,{postMessage(event){if(event.type==='action')window.commands.push(event.name);}},()=>true);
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
  await page.evaluate(()=>window.endTab('example'));
  await expect(label).toHaveCount(0);
  await page.evaluate(()=>window.openTab('viewer',false));
  await expect(page.locator('canvas')).toHaveCount(1);
  await page.evaluate(()=>window.reply('viewer','savedOnly','busy'));
  await expect(retry).toHaveCount(0);
  assert.deepEqual(errors,[]);
  assert.deepEqual(await app.evaluate(()=>global.audit),{shown:0,focus:0});
  console.log('recoveryUI=[844,1220,4,1,0,0]');
}finally{await app.close();}
