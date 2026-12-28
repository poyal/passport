// Exercise 2 synthetic streams locally. Never enable real credentials or capture a user's screen.
import assert from 'node:assert/strict';
import {readFile,realpath,mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {_electron as electron,expect} from '@playwright/test';
import {startFixture} from './rfb.mjs';

const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const cycles=Number(process.argv[2]);
const slot=process.argv[3]==='--slot';
if(process.argv[3])assert(slot);
const soak=process.argv[4]==='--soak';
const blocks=process.argv[4]==='--blocks';
const reopen=soak||process.argv[4]==='--reopen';
const rounds=soak?10:reopen?6:1;
const idle=reopen||process.argv[4]==='--idle';
if(reopen)assert.equal(cycles,soak?12:2);
if(process.argv[4])assert(slot&&(idle||blocks));
assert(process.argv.length<=5);
assert(Number.isInteger(cycles)&&cycles>=2&&cycles<=1200);
const dir=await mkdtemp(join(root,'run-'));
const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),
  PASSPORT_E2E_WINDOW_MODE:'hidden',PASSPORT_DISABLE_UPDATE_CHECK:'1'};
for(const k of Object.keys(env))if(k.startsWith('PASSPORT_LAB_'))delete env[k];
delete env.ELECTRON_RUN_AS_NODE;delete env.PASSPORT_DEV_URL;
const input=await readFile('regions.bin');
assert.equal(input.readUInt32LE(0),864);assert.equal(input.readUInt32LE(4),640);
let pos=8;
const packets=Array.from({length:3},()=>{
  const n=input.readUInt32LE(pos);pos+=4;
  assert(n>0&&n<=1048576);const b=input.subarray(pos,pos+n);pos+=n;
  assert.equal(b[0],0);return b;
});
assert.equal(pos,input.length);
const pending=new Map();
const load={packets,start:0,hz:10,count:cycles*50,due:[],sent:[[],[],[]],
  restore:Buffer.alloc(960*640*4,Buffer.from([30,57,83,0])),
  pause(channel,seq){return new Promise(resolve=>pending.set(channel,{resolve,seq}));}};
const fixture=await startFixture({wide:true,load});
Object.assign(env,{PASSPORT_LAB_RFB_PORT:String(fixture.port),PASSPORT_LAB_COMPACT:'1',
  PASSPORT_LAB_REGIONS:'1',PASSPORT_LAB_PIPELINE:'1',PASSPORT_LAB_STABLE:'1'});
let app;
if(blocks)env.PASSPORT_LAB_BLOCKS='1';
if(slot)for(const key of ['STAGES','FLOW','TUNED','LEAN','CREDITS','SHAPES','PARTIAL_COPIES','DELIVERY','SLOT'])
  env['PASSPORT_LAB_'+key]='1';
try{
  app=await electron.launch({args:[root],env,timeout:25000});
  console.log('appPid='+app.process().pid+' loopbackPort='+fixture.port+' folder='+dir.split(/[/\\]/).at(-1));
  const page=await app.firstWindow({timeout:15000});
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:5000});
  const errors=[],checks=[],readings=[];
  page.on('pageerror',e=>errors.push(e.name));
  const state=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,alive:globalThis.desktopLabWorkers.size,
    hidden:globalThis.__passportE2EWindowAudit}));
  const markers=[];
  let identity;
  const sample=async (phase,ms)=>{
    const {ids,...m}=await app.evaluate(({app,BrowserWindow})=>{
      const renderer=BrowserWindow.getAllWindows()[0].webContents.getOSProcessId();
      const mem={main:0,renderer:0,gpu:0,other:0};
      const processes=app.getAppMetrics();
      for(const p of processes){
        const key=p.pid===process.pid?'main':p.pid===renderer?'renderer':p.type==='GPU'?'gpu':'other';
        mem[key]+=p.memory.privateBytes;
      }
      const {heapUsed,external,arrayBuffers}=process.memoryUsage();
      return {...mem,heapUsed,external,arrayBuffers,ids:[process.pid,renderer,...processes.filter(p=>p.type==='GPU').map(p=>p.pid)],
        workers:globalThis.desktopLabWorkers.size,
        slots:globalThis.desktopLabSlotCount?.()??null};
    });
    if(reopen){
      assert.equal(ids.length,3);
      identity??=ids;
      assert.deepEqual(ids,identity);
      m.canvases=await page.locator('canvas[data-lab-canvas]').count();
      assert.equal(m.canvases,m.workers);
    }
    const active=phase.startsWith('run-')?2:0;
    assert.equal(m.workers,active);
    if(phase==='baseline')assert(m.slots===null||m.slots===0);
    else assert.equal(m.slots,active);
    markers.push({phase,ms,...m});
    console.log('memoryKiB='+[phase,m.main,m.renderer,m.gpu,m.other].join(','));
  };
  const inspect=async cycle=>{
    if(slot)assert.equal(await app.evaluate(()=>globalThis.desktopLabSlotCount()),2);
    if(idle)await sample('run-'+cycle,Date.now()-load.start);
    const stats=await app.evaluate(({app})=>({
      pids:[...globalThis.desktopLabWorkers.values()].map(s=>s.child.pid),
      electronKiB:app.getAppMetrics().reduce((n,p)=>n+p.memory.privateBytes,0)
    }));
    const {pids,electronKiB}=stats;
    assert(Number.isFinite(electronKiB)&&electronKiB>0);
    assert.equal(pids.length,2);assert(pids.every(v=>Number.isSafeInteger(v)&&v>0));
    if(cycle===0)console.log('workers='+pids.join(','));
    const {stdout}=await promisify(execFile)(join(process.env.ProgramFiles,'PowerShell','7','pwsh.exe'),
      ['-NoProfile','-NonInteractive','-Command','Get-Process -Id '+pids.join(',')+' | Sort-Object Id | ForEach-Object { "$($_.PrivateMemorySize64) $($_.HandleCount)" }'],
      {windowsHide:true,timeout:8000,env});
    const native=stdout.trim().split(/\r?\n/).map(row=>row.trim().split(' ').map(Number));
    assert(native.length===2&&native.every(row=>row.length===2&&row.every(v=>Number.isInteger(v)&&v>0)));
    readings.push({cycle,electronKiB,native});
    console.log('cycle='+cycle+' privateKiB='+electronKiB);
  };
  const canvas=n=>page.locator('canvas[aria-label="원격 화면 '+n+'"]');
  if(idle){await delay(3000);await sample('baseline',0);}
  const startRun=performance.now();
  async function runPair(offset){
    const before=await state();
    assert.equal(before.alive,0);
    if(offset){
      markers.length=0;checks.length=0;readings.length=0;
      load.sent.push([],[]);
    }
    load.start=Date.now()+2300;
    for(let n=offset+1;n<=offset+2;n++){
      await click('시험 화면 열기');
      await expect(canvas(n)).toHaveAttribute('data-frame',/^[1-9]/,{timeout:12000});
    }
    await inspect(0);
    for(let c=1;c<=cycles;c++){
      const active=offset+(c%2?2:1),other=offset+(c%2?1:2),seq=c*50+1;
      for(const n of [active,other]){
        const start=Date.now();
        if(n===other)await click('원격 화면 '+n);
        await expect(canvas(n)).toHaveAttribute('data-frame',String(seq),{timeout:13000});
        const {ok,at}=await canvas(n).evaluate((el,{seq,n})=>{
          const at=Date.now(),ctx=el.getContext('2d');
          const data=ctx.getImageData(0,0,el.width,el.height).data;
          try{
            const rgba=new Uint32Array(data.buffer);
            const marker=(0xff000000|((91+n)<<16)|seq)>>>0;
            const ok=el.width===2560&&el.height===1440&&rgba.at(-1)===marker&&
              rgba.subarray(0,-1).every(v=>v===0xff1e3953);
            return {ok,at};
          }finally{data.fill(0);}
        },{seq,n});
        assert(ok,'restored image or tab marker mismatch '+c+' '+n);
        const from=n===active?load.sent[n][seq]:start;
        assert(Number.isFinite(from)&&at>=from);
        checks.push(at-from);
      }
      if(c%6===0||c===cycles)await inspect(c);
      if(c<cycles){
        await expect.poll(()=>pending.size).toBe(2);
        for(const {seq:s,resolve} of pending.values()){assert.equal(s,seq);resolve();}
        pending.clear();
      }
    }
    const end=Date.now();
    for(const n of [offset+2,offset+1])await click('원격 화면 '+n+' 닫기');
    await expect.poll(async()=>(await state()).alive).toBe(0);
    await expect.poll(()=>fixture.stats.ended).toBe(offset+2);
    const s=await state();
    if(slot)assert.equal(await app.evaluate(()=>globalThis.desktopLabSlotCount()),0);
    assert.equal(s.hidden.shown+s.hidden.focused,0);
    assert.equal(s.started,offset+2);assert.equal(s.ended,offset+2);assert.equal(s.peak,2);
    assert.equal(s.delivered+s.merged,(offset+2)*(1+load.count));
    if(blocks)assert(s.indexed>=2);
    assert(s.regionDeltas>before.regionDeltas&&s.regionSkip>before.regionSkip&&s.regionRaw>before.regionRaw);
    assert.equal(fixture.stats.errors,0);assert.deepEqual(errors,[]);
    if(idle){
      const closed=Date.now();
      const last=soak&&offset===2*(rounds-1);
      for(const seconds of last?[0,10,30,60]:[0,10,30]){
        await delay(Math.max(0,closed+seconds*1000-Date.now()));
        await sample('closed-'+seconds,Date.now()-closed);
      }
      if(!reopen)console.log('idle='+JSON.stringify(markers));
    }
    const {delivered,merged,regionDeltas,regionRaw,regionSkip,plainBytes,bytes,ended,alive}=s;
    if(reopen){
      const after=await state();
      assert.equal(after.started,offset+2);
      assert.equal(after.ended,offset+2);
      assert.equal(after.hidden.shown+after.hidden.focused,0);
      assert.equal(after.delivered,delivered);
      assert.equal(after.merged,merged);
      assert.equal(after.rejected+after.helpers+after.alive+errors.length+fixture.stats.errors,0);
      console.log('reopen='+JSON.stringify({round:offset/2+1,cycles,elapsedMs:end-load.start,
        ...(soak?{totalMs:Math.round(performance.now()-startRun)}:{}),
        checks,readings,delivered,merged,ended,alive,helpers:after.helpers,rejected:after.rejected,
        stats:fixture.stats,markers}));
      return;
    }
    console.log('hold='+JSON.stringify({cycles,...(slot?{slot:true}:{}),...(blocks?{indexed:s.indexed}:{}),
      elapsedMs:end-load.start,checks,readings,delivered,merged,
      regionDeltas,regionRaw,regionSkip,plainBytes,bytes,ended,alive,stats:fixture.stats}));
  }
  for(let round=0;round<rounds;round++)await runPair(round*2);
}finally{
  for(const {resolve} of pending.values())resolve();
  try{if(app)await app.close();}finally{await fixture.close();}
}
