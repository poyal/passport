// Run inside the disposable app copy. This never selects a LAN address,
// uses a login prompt, or requests screenshots. Only timings leave the test.
import {readFile,mkdtemp,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {_electron as electron,expect} from '@playwright/test';
import {startFixture} from './rfb.mjs';

const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const f=await readFile('motion.bin');
assert.equal(f.readUInt32LE(),5120);
assert.equal(f.readUInt32LE(4),2880);
let pos=8;
const packets=Array.from({length:3},()=>{
  const n=f.readUInt32LE(pos);pos+=4;
  assert(n>0&&n<=1048576);
  const b=f.subarray(pos,pos+n);pos+=n;
  assert.equal(b[0],0);
  return b;
});
assert.equal(pos,f.length);
const summary=xs=>{
  const a=xs.toSorted((x,y)=>x-y);
  const at=p=>Number(a[Math.ceil(a.length*p)-1].toFixed(1));
  return {p50Ms:at(.5),p95Ms:at(.95),maxMs:at(1)};
};
const compare=process.argv.includes('--compare-tiles');
async function run(hz,stages=false,tuned=false){
  const dir=await mkdtemp(join(root,'run-'));
  const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),
    PASSPORT_DISABLE_UPDATE_CHECK:'1',PASSPORT_E2E_WINDOW_MODE:'hidden'};
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.PASSPORT_DEV_URL;
  for(const k of Object.keys(env))if(k.startsWith('PASSPORT_LAB_'))delete env[k];
  const load={hz,packets,count:90,start:0,due:[],sent:[]};
  const fixture=await startFixture({wide:true,load});
  env.PASSPORT_LAB_RFB_PORT=String(fixture.port);
  env.PASSPORT_LAB_TIMING='1';
  if(process.argv.includes('--ahead'))env.PASSPORT_LAB_AHEAD='1';
  if(tuned)env.PASSPORT_LAB_TUNED='1';
  if(compare||process.argv.includes('--overhead')){
    Object.assign(env,{PASSPORT_LAB_COMPACT:'1',PASSPORT_LAB_REGIONS:'1',PASSPORT_LAB_STABLE:'1',
      PASSPORT_LAB_PIPELINE:'1',PASSPORT_LAB_STAGES:stages?'1':'0'});
  }
  let app;
  const errors=[];
  try{
    app=await electron.launch({args:[root],env,timeout:25000});
    console.log('appPid='+app.process().pid+' loopbackPort='+fixture.port+' folder='+dir.split(/[/\\]/).at(-1));
    const page=await app.firstWindow({timeout:15000});
    page.on('pageerror',err=>errors.push(err.name));
    await page.evaluate(()=>{
      const samples=[];
      const o=new MutationObserver(records=>{
        for(const {target} of records){
          if(!target.matches('canvas[aria-label^="원격 화면"]'))continue;
          const id=Number(target.dataset.frame);
          // Stamp the committed canvas, not physical scan-out or a screenshot.
          const t=Date.now();
          const {width:w,height:h}=target;
          const p=target.getContext('2d').getImageData(w-1,h-1,1,1).data;
          const match=w===2560&&h===1440&&p[0]===(id&255)&&p[1]===(id>>8)&&p[2]===91&&p[3]===255;
          samples.push([id,t,match,Number(target.dataset.posted),Number(target.dataset.received)]);
        }
      });
      o.observe(document.body,{attributes:true,subtree:true,attributeFilter:['data-frame']});
      window.sampled=samples;
    });
    await page.getByRole('button',{name:'시험 화면 열기'}).click({timeout:10000});
    const canvas=page.locator('canvas[aria-label="원격 화면 1"]');
    await expect(canvas).toHaveAttribute('data-frame',String(load.count+1),{timeout:32000});
    const audit=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,alive:globalThis.desktopLabWorkers.size,
      hidden:globalThis.__passportE2EWindowAudit}));
    const before=await audit();
    await page.waitForTimeout(1200);
    const after=await audit();
    assert.equal(before.delivered,after.delivered);
    assert.equal(after.hidden.shown,0);assert.equal(after.hidden.focused,0);
    const trace=await app.evaluate(()=>globalThis.desktopLabTrace?.summary()??null);
    assert.equal(!!trace,stages);
    if(stages){
      assert.equal(await app.evaluate(()=>globalThis.desktopLabTrace.tuned),tuned);
      assert.equal(trace.last,load.count+1);
      assert.equal(trace.all.presented,after.delivered);
      assert.equal(trace.all.missing+trace.all.incomplete+trace.all.incompletePresent+trace.late+trace.invalid,0);
    }
    const samples=await page.evaluate(()=>window.sampled);
    assert.equal(samples.length,after.delivered);
    assert.equal(samples[0][0],1);assert(samples[0][2]);
    assert.equal(samples.at(-1)[0],load.count+1);
    const due=[],sent=[],beforeIpc=[],ipc=[],draw=[];
    let last=1;
    for(const [id,at,match,posted,received] of samples.slice(1)){
      assert(id>last&&match&&load.sent[id]&&load.due[id]);
      last=id;due.push(at-load.due[id]);sent.push(at-load.sent[id]);
      beforeIpc.push(posted-load.sent[id]);ipc.push(received-posted);draw.push(at-received);
    }
    assert.equal(after.merged,load.count-due.length);
    await page.getByRole('button',{name:'원격 화면 1 닫기'}).click();
    await expect.poll(async()=>(await audit()).alive).toBe(0);
    await expect.poll(()=>fixture.stats.ended).toBe(1);
    assert.equal(fixture.stats.errors,0);
    assert.deepEqual(errors,[]);
    return {hz,updates:load.count,commits:due.length,merged:after.merged,
      ...(compare?{tuned}:{}),
      ...(compare||process.argv.includes('--overhead')?{stages,due,sent,totals:trace?.all??null}:{}),
      fromScheduled:summary(due),fromSocketWrite:summary(sent),lastMs:Number(due.at(-1).toFixed(1)),
      beforeIpc:summary(beforeIpc),ipc:summary(ipc),draw:summary(draw),
      pixelChecks:samples.length,idleMs:1200,extraCommits:after.delivered-before.delivered};
  }finally{
    try{if(app)await app.close();}finally{await fixture.close();}
  }
}
if(compare){
  const order=process.argv.includes('--reverse')?[true,false,false,true]:[false,true,true,false];
  const rates=process.argv.includes('--stress')?[30]:[10,30];
  for(const hz of rates)for(const tuned of order)
    console.log('motionReport='+JSON.stringify(await run(hz,true,tuned)));
}else if(process.argv.includes('--overhead')){
  const order=process.argv.includes('--reverse')?[true,false,false,true]:[false,true,true,false];
  for(const hz of [10,30])for(const stages of order)
    console.log('motionReport='+JSON.stringify(await run(hz,stages)));
}else for(const hz of [10,15,30])console.log('motionReport='+JSON.stringify(await run(hz)));
