// Default is an offline Windows fixture. Manual live mode is intentionally
// separate from automated checks and requires a locally verified endpoint.
// The script never receives the password, captures pixels, or sends input.
import assert from 'node:assert/strict';
import {mkdtemp,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {isIP} from 'node:net';
import {_electron as electron,expect} from '@playwright/test';

const live=process.argv.includes('--live');
assert.equal(process.platform,'win32');
assert.deepEqual(process.argv.slice(2),live?['--live','--show']:[]);
const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const env={...process.env};
delete env.ELECTRON_RUN_AS_NODE;
delete env.PASSPORT_DEV_URL;
for(const k of Object.keys(env))if(k.startsWith('PASSPORT_LAB_'))delete env[k];
if(live){
  const {PASSPORT_LAB_IP:ip,PASSPORT_LAB_PIN:pin,PASSPORT_LAB_USER:user}=process.env;
  if(!ip||isIP(ip)!==4||!pin||!/^[a-f\d]{64}$/i.test(pin)||!user||!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}$/.test(user))
    throw Error('Missing verified endpoint');
  Object.assign(env,{PASSPORT_LAB_IP:ip,PASSPORT_LAB_PIN:pin,PASSPORT_LAB_USER:user});
}
const dir=await mkdtemp(join(root,'run-'));
Object.assign(env,{TEMP:dir,TMP:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),PASSPORT_DISABLE_UPDATE_CHECK:'1',
  PASSPORT_E2E_WINDOW_MODE:live?'passive':'hidden',PASSPORT_LAB_SOURCE:live?'apple-preview':'apple-short'});
const app=await electron.launch({args:[root],env,timeout:25000});
try{
  console.log('appPid='+app.process().pid);
  const page=await app.firstWindow({timeout:15000});
  const state=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,alive:globalThis.desktopLabWorkers.size,
    view:globalThis.__passportE2EWindowAudit}));
  await page.getByRole('button',{name:'시험 화면 열기'}).click({timeout:10000});
  await expect.poll(async()=>{
    const s=await state();
    return s.delivered>0||s.ended>0;
  },{timeout:live?150000:17000}).toBe(true);
  assert((await state()).delivered>0,'No valid display received');
  await expect.poll(async()=>{
    const s=await state();return s.alive+s.helpers;
  },{timeout:live?75000:10000}).toBe(0);
  await expect(page.locator('[data-lab-count]')).toHaveText('원격 화면 0');
  const s=await state();
  assert.equal(s.started,1);assert.equal(s.ended,1);
  assert.equal(s.helpersStarted,1);assert.equal(s.helpers,0);
  if(!live)assert.equal(s.view.shown,0);
  console.log('previewReport='+JSON.stringify({live,delivered:s.delivered,ended:s.ended,helpers:s.helpers,alive:s.alive}));
}finally{
  await app.close();
}
