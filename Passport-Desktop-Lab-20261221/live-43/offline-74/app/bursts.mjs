// Disposable Windows test app only. The helper reads synthetic data, never a socket.
import assert from 'node:assert/strict';
import {mkdtemp,realpath,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {_electron as electron,expect} from '@playwright/test';
import {analyze,total} from './bursts-stats.mjs';

const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const mode=process.argv[2]??'normal';
assert(['normal','ahead','compact','compact-ahead'].includes(mode));
const dir=await mkdtemp(join(root,'run-'));
const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),
  PASSPORT_E2E_WINDOW_MODE:'hidden',PASSPORT_DISABLE_UPDATE_CHECK:'1'};
delete env.ELECTRON_RUN_AS_NODE;
delete env.PASSPORT_DEV_URL;
for(const k of Object.keys(env))if(k.startsWith('PASSPORT_LAB_'))delete env[k];
Object.assign(env,{PASSPORT_LAB_SOURCE:'apple-motion',PASSPORT_LAB_STAGES:'1',PASSPORT_LAB_TIMING:'1'});
if(mode.endsWith('ahead'))env.PASSPORT_LAB_AHEAD='1';
if(mode.startsWith('compact'))env.PASSPORT_LAB_COMPACT='1';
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
  const timeline=await app.evaluate(()=>Object.fromEntries(globalThis.desktopLabTimes));
  console.log('samples='+samples.length+' last='+samples.at(-1)?.[0]+' decoded='+Object.keys(timeline).length);
  assert.equal(s.started,1);assert.equal(s.helpersStarted,1);assert.equal(s.alive,0);
  assert.equal(s.hidden.shown,0);assert.equal(s.hidden.focused,0);assert.deepEqual(errors,[]);
  assert.equal(s.delivered,samples.length);
  assert.equal(s.merged,total-samples.length);
  const report=analyze({timeline,samples});
  await writeFile(join(dir,'measure.json'),JSON.stringify({mode,timeline,samples,report}),{flag:'wx'});
  assert(mode.startsWith('compact')?s.deltas>0&&s.plainBytes>s.bytes:s.deltas===0&&s.bytes===s.plainBytes);
  console.log('result='+JSON.stringify({mode,bytes:s.bytes,plain:s.plainBytes,deltas:s.deltas,report}));
}finally{await app.close();}
