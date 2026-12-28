// Windows lab only. Stepped, deterministic loopback frames, no host or user data.
import assert from 'node:assert/strict';
import {realpath,mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {deflateSync,constants} from 'node:zlib';
import {_electron as electron,expect} from '@playwright/test';
import {startFixture} from './rfb.mjs';
const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const [mode,times]=process.argv.slice(2);
const cycles=Number(times),on=mode==='partial';
const faults=process.argv[4]==='--faults';
const transport=process.argv[5];
if(transport)assert(on&&(faults&&['split','reuse','slot'].includes(transport)||
  process.argv[4]==='--cycles'&&transport==='slot'));
assert(!faults||cycles===2);
assert((on||mode==='base')&&Number.isInteger(cycles)&&cycles>=1&&cycles<=12);
const dir=await mkdtemp(join(root,'run-'));
const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),
  PASSPORT_E2E_WINDOW_MODE:'hidden',PASSPORT_DISABLE_UPDATE_CHECK:'1'};
for(const key of Object.keys(env))if(key.startsWith('PASSPORT_LAB_'))delete env[key];
delete env.ELECTRON_RUN_AS_NODE;delete env.PASSPORT_DEV_URL;
for(const opt of ['STAGES','FLOW','TUNED','LEAN','CREDITS','SHAPES','PIPELINE','COMPACT','REGIONS','STABLE'])
  env['PASSPORT_LAB_'+opt]='1';
if(on)env.PASSPORT_LAB_PARTIAL_COPIES='1';
if(transport){
  env.PASSPORT_LAB_DELIVERY='1';
  if(transport==='split')env.PASSPORT_LAB_SLICE_KIB='1024';
  else if(transport==='slot')env.PASSPORT_LAB_SLOT='1';
  else Object.assign(env,{PASSPORT_LAB_OPAQUE_RGB:'1',PASSPORT_LAB_RGB_REUSE:'1'});
}
function bits(s){
  const b=Buffer.alloc(Math.ceil(s.length/8));
  for(let i=0;i<s.length;i++)if(s[i]==='1')b[i>>3]|=128>>(i&7);
  return b;
}
// First tile white, each remaining tile copies left or above. Replace
// the pixels through Raw while preserving these MVS references.
const tags=bits('0'+'0000'+'0010'.repeat(63)+'0100'.repeat(4032)+'01101101');
const head=Buffer.from([0,64,64,0,0,0]);head.writeUIntBE(6+tags.length,3,3);
const full=Buffer.concat([head,tags,Buffer.from([109])]);
const part=Buffer.concat([Buffer.from([1,0,0]),bits('00'+'10'.repeat(4095)+'011011010111011001110011')]);
const bg=Buffer.from([30,57,83,0]);
const initial=deflateSync(Buffer.alloc(5120*2880*4,bg),{level:1,finishFlush:constants.Z_SYNC_FLUSH});
const clear=Buffer.alloc(520*520*4,bg);
const gates=new Map();
let stopping=false;
async function step(channel,seq,rect){
  if(stopping||seq>(faults&&(channel===2||channel===4)?7:6))return null;
  if(seq>1){
    const gate=Promise.withResolvers();gates.set(channel,{seq,send:gate.resolve});
    if(!await gate.promise)return null;
  }
  const parts=[];
  if(seq===7)return [rect(0,0,512,512,1011,part.subarray(0,-1))];
  if(seq===1)parts.push(rect(0,0,5120,2880,6,initial));
  else if(seq===6)parts.push(rect(0,0,520,520,0,clear));
  else{
    const raw=Buffer.alloc(520*520*4);
    for(let y=0;y<520;y++)for(let x=0;x<520;x++){
      const i=(520*y+x)*4;
      raw[i]=channel+40;raw[i+1]=(y+23*seq)&255;raw[i+2]=(x+31*seq)&255;
    }
    parts.push(rect((seq-2)&1?3:0,(seq-2)&2?3:0,512,512,1011,full),
      rect(0,0,520,520,0,raw),rect(0,0,512,512,1011,part));
  }
  parts.push(rect(5118,2878,2,2,0,Buffer.alloc(16,Buffer.from([91+channel,31,seq,0]))));
  return parts;
}
// Reconstruct the expected image independently, in stream order. Check
// untouched pixels, changing data, alpha and each tab's unique marker.
function inspectCanvas(el,{channel,seq}){
  if(el.width!==2560||el.height!==1440||Number(el.dataset.frame)!==seq)return -1;
  const raw=el.getContext('2d').getImageData(0,0,2560,1440).data;
  const rgba=new Uint32Array(raw.buffer);
  const expected=new Uint32Array(520*520);
  const changed=seq>=2&&seq<=5;
  if(changed){
    for(let y=0;y<520;y++)for(let x=0;x<520;x++)
      expected[y*520+x]=((y+23*seq)&255)*256+((x+31*seq)&255);
    const dx=(seq-2)&1?3:0,dy=(seq-2)&2?3:0;
    for(let j=1;j<4096;j++){
      const x=(j%64)*8,y=(j>>6)*8;
      const src=(y+dy-(y?8:0))*520+x+dx-(y?0:8);
      for(let k=0;k<8;k++)expected.copyWithin((y+k)*520+x,src+k*520,src+k*520+8);
    }
  }
  let wrong=0;
  for(let i=0;i<rgba.length;i++){
    const x=i%2560,y=Math.floor(i/2560);
    let value=0xff1e3953;
    if(i===rgba.length-1)value=0xff000000+(91+channel)*65536+31*256+seq;
    else if(changed&&x<260&&y<260){
      const at=2*y*520+x*2;
      const a=expected[at],b=expected[at+1],c=expected[at+520],d=expected[at+521];
      const r=((a&255)+(b&255)+(c&255)+(d&255)+2)>>2;
      const g=((a>>8)+(b>>8)+(c>>8)+(d>>8)+2)>>2;
      value=0xff000000+(channel+40)*65536+256*g+r;
    }
    if(rgba[i]!==value)wrong++;
  }
  raw.fill(0);return wrong;
}
const fixture=await startFixture({wide:true,step});
env.PASSPORT_LAB_RFB_PORT=String(fixture.port);
let app;
try{
  app=await electron.launch({args:[root],env,timeout:25000});
  console.log('pid='+app.process().pid+' port='+fixture.port+' profile='+dir.split(/[/\\]/).at(-1));
  const page=await app.firstWindow({timeout:15000});
  const cdp=await page.context().newCDPSession(page);
  const errors=[],memory=[],pids=[],privateKiB=[];
  page.on('pageerror',e=>errors.push(e.name));
  // Sample only synthetic canvases on animation frames between updates.
  // A hidden window cannot certify physical monitor flicker.
  await page.evaluate(()=>{
    const counts=window.labPaintChecks={frames:0,blank:0,resizes:0};
    const seen=new WeakSet();
    new MutationObserver(records=>{
      for(const {target} of records)if(seen.has(target))counts.resizes++;
    }).observe(document,{subtree:true,attributes:true,attributeFilter:['width','height']});
    function sample(){
      for(const el of document.querySelectorAll('canvas[data-lab-canvas][data-frame]')){
        if(el.closest('[hidden]'))continue;
        seen.add(el);
        const p=el.getContext('2d').getImageData(1200,700,1,1).data;
        counts.frames++;
        if(p[0]!==83||p[1]!==57||p[2]!==30||p[3]!==255)counts.blank++;
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  const state=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,hidden:globalThis.__passportE2EWindowAudit,
    active:[...globalThis.desktopLabWorkers.values()].map(({child,history:t})=>[child.pid,t.partialCopies,
      t.batchCopies,t.summary().invalid,[...t.rows.values()].filter(r=>r.partialRects===1).length])}));
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:6000});
  const canvas=n=>page.locator('canvas[aria-label="원격 화면 '+n+'"]');
  const measure=async()=>{
    await sleep(250);await cdp.send('HeapProfiler.collectGarbage');
    const {usedSize,backingStorageSize}=await cdp.send('Runtime.getHeapUsage');
    const {nodes,jsEventListeners}=await cdp.send('Memory.getDOMCounters');
    const [main,renderer,other,heap,resources,external,buffers]=await app.evaluate(({app})=>{
      const bytes=[0,0,0];
      for(const p of app.getAppMetrics())
        bytes[p.type==='Browser'?0:p.type==='Tab'?1:2]+=p.memory.privateBytes;
      const m=process.memoryUsage();
      return [...bytes,m.heapUsed,process.getActiveResourcesInfo().length,m.external,m.arrayBuffers];
    });
    privateKiB.push([main,renderer,other,Math.round(external/1024),Math.round(buffers/1024)]);
    memory.push([usedSize,backingStorageSize,nodes,jsEventListeners,main+renderer+other,heap,resources]);
  };
  await measure();
  let checks=0,failedStreams=0,survivors=0;
  for(let c=0;c<cycles;c++){
    const ids=[1,2,3,4].map(v=>v+c*4);
    for(let seq=1;seq<=6;seq++)for(const channel of seq%2?ids:ids.toReversed()){
      if(seq===1)await click('시험 화면 열기');
      else{
        await click('원격 화면 '+channel);
        await expect.poll(()=>gates.get(channel)?.seq).toBe(seq);
        const {send}=gates.get(channel);gates.delete(channel);send(true);
      }
      const view=canvas(channel);
      await expect(view).toHaveAttribute('data-frame',String(seq),{timeout:12000});
      assert.equal(await view.evaluate(inspectCanvas,{channel,seq}),0,'pixel mismatch '+channel+' '+seq);
      checks++;
    }
    await expect(page.getByRole('button',{name:'시험 화면 열기'})).toBeDisabled();
    await expect(page.locator('[data-lab-count]')).toHaveText('원격 화면 4');
    const live=await state();assert.equal(live.active.length,4);
    if(transport==='slot')assert.equal(await app.evaluate(()=>globalThis.desktopLabSlotCount()),4);
    for(const [pid,...details] of live.active){
      assert.deepEqual(details,[on,false,0,4]);pids.push(pid);
    }
    for(const n of [ids[1],ids[3],ids[0],ids[2]]){
      if(faults&&c===0&&(n===2||n===4)){
        await expect.poll(()=>gates.get(n)?.seq).toBe(7);
        const {send}=gates.get(n);gates.delete(n);send(true);
        await expect(canvas(n)).toHaveCount(0);
        await expect(page.locator('[data-lab-count]')).toContainText('시험 화면 연결이 종료되었습니다.');
        failedStreams++;
        for(const channel of [1,3]){
          assert.equal(await canvas(channel).evaluate(inspectCanvas,{channel,seq:6}),0);
          survivors++;
        }
      }else await click('원격 화면 '+n+' 닫기');
    }
    await expect.poll(async()=>(await state()).active.length).toBe(0);
    if(transport==='slot')assert.equal(await app.evaluate(()=>globalThis.desktopLabSlotCount()),0);
    await expect.poll(()=>fixture.stats.ended).toBe(ids[3]);
    await expect(page.locator('canvas[data-lab-canvas]')).toHaveCount(0);
    await expect(page.locator('[data-lab-count]')).toHaveText(faults&&c===0
      ?'원격 화면 0 시험 화면 연결이 종료되었습니다.':'원격 화면 0');
    await measure();
    console.log('cycle='+c+' closed='+ids[3]+' checked='+checks);
  }
  const {started,ended,delivered,merged,peak,rejected,helpersStarted,hidden}=await state();
  assert.deepEqual([started,ended,delivered,merged,peak,rejected,helpersStarted,hidden.shown,hidden.focused],
    [4*cycles,4*cycles,checks,0,4,0,0,0,0]);
  assert.deepEqual(errors,[]);assert.equal(fixture.stats.errors,0);assert.equal(gates.size,0);
  await sleep(1500);await measure();
  for(const ms of faults?[]:[3500,10000,15000]){
    await sleep(ms);await measure();
    console.log('idleKiB='+privateKiB.at(-1).join(','));
  }
  const paint=await page.evaluate(()=>window.labPaintChecks);
  assert.equal(paint.blank+paint.resizes,0);
  if(transport==='slot')assert.equal(await app.evaluate(()=>globalThis.desktopLabSlotCount()),0);
  const summary={mode,cycles,started,ended,delivered,merged,peak,checks,memory,paint,privateKiB,failedStreams,survivors,
    ...(transport==='slot'?{slotCycles:cycles}:{} )};
  assert.equal(fixture.stats.started,started);
  console.log('workers='+pids.join(','));
  console.log('tabs='+JSON.stringify(summary));
}finally{
  stopping=true;
  for(const gate of gates.values())gate.send(false);
  try{if(app)await app.close();}finally{await fixture.close();}
}
