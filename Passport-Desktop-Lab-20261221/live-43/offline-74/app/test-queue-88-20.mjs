// Run only from the isolated Windows app. Local generated images only.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {_electron as electron,expect} from '@playwright/test';
import {startFixture} from './rfb.mjs';
const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const lab=resolve(root,'../../../../Passport-Desktop-Lab-20261221/live-43');
const {make,pack}=await import(pathToFileURL(join(lab,'offline-63/patterns.mjs')));
const {windowFor}=await import(pathToFileURL(join(lab,'offline-74/bursts-88-19.mjs')));
const reference=JSON.parse(await readFile(join(lab,'offline-74/bursts-88-19.json')));
const [mode,first]=process.argv.slice(2);
const option=process.argv[4],compare=!!option,ahead=option==='ahead';
const reuse=process.argv[5]==='reuse',rgb=reuse||process.argv[5]==='rgb';
const split=process.argv[5]===undefined?undefined:rgb?0:Number(process.argv[5]);
const strip=process.argv[6];
const mapped=process.argv[7]==='slot';
const postGrant=process.argv[8]==='post';
if(process.argv[8])assert(mapped&&postGrant);
if(process.argv[7])assert(mapped&&strip&&!rgb);
if(strip)assert(['read','skip','warm'].includes(strip)&&option==='normal'&&split===0&&!reuse);
if(split!==undefined)assert(option==='normal'&&[0,256,512,1024].includes(split));
assert(!option||['normal','ahead'].includes(option));
const switched=mode==='switch';
assert((mode==='steady'||switched)&&['28','44'].includes(first));
const dir=await mkdtemp(join(root,'run-'));
console.log('profile='+dir.split(/[/\\]/).at(-1));
const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),
  PASSPORT_E2E_WINDOW_MODE:'hidden',PASSPORT_DISABLE_UPDATE_CHECK:'1'};
for(const key of Object.keys(env))if(key.startsWith('PASSPORT_LAB_'))delete env[key];
delete env.ELECTRON_RUN_AS_NODE;delete env.PASSPORT_DEV_URL;
for(const opt of ['STAGES','FLOW','TUNED','LEAN','CREDITS','SHAPES','PIPELINE','COMPACT','REGIONS','STABLE','PARTIAL_COPIES','TIMING'])
  env['PASSPORT_LAB_'+opt]='1';
if(ahead)env.PASSPORT_LAB_AHEAD='1';
if(mapped)env.PASSPORT_LAB_SLOT='1';
if(postGrant)env.PASSPORT_LAB_POST_GRANT='1';
if(split!==undefined){
  env.PASSPORT_LAB_DELIVERY='1';env.PASSPORT_LAB_SLICE_KIB=String(split);
  if(rgb)env.PASSPORT_LAB_OPAQUE_RGB='1';
  if(reuse)env.PASSPORT_LAB_RGB_REUSE='1';
}
const w=5120,h=2880;
function partial(offset){
  const codes=Array(9).fill('00');codes[offset]='0100000000';
  const keep=w/8*9;
  const bits='00'.repeat(keep)+codes.join('').repeat((w*h/64-keep)/9);
  return Buffer.concat([Buffer.from([1,0,0]),pack(bits+'011011010111011001110011')]);
}
const textures=Array.from({length:5},(_,k)=>make('texture',w,h,8919+k));
const patches=Array.from({length:9},(_,k)=>partial(k));
const streams=[+first,72-first].map(marker=>{
  const {prefix,seq,groups}=windowFor(marker);
  let big=0,part=0;
  const inputs=[...prefix,...seq].map(kind=>kind==='L'?textures[big++%5]:patches[part++%9]);
  const end=inputs.length;
  return {marker,inputs,end,marks:groups.map(([id])=>id+prefix.length),
    mid:prefix.length+Math.floor(seq.length/2),prefix:prefix.length,
    digest:reference.find(r=>r.marker===marker&&r.cap===0).out.at(-1)[3]};
});
const gates=new Map();
let closing=false;
async function step(n,id,rect){
  if(closing)return null;
  const s=streams[n-1];
  if(id===s.prefix+1||switched&&id===s.mid+1||id===s.end+1){
    const {promise,resolve}=Promise.withResolvers();
    gates.set(n,{id,resolve});
    if(!await promise||closing)return null;
  }
  assert(id<=s.end);
  const parts=[rect(0,0,w,h,1011,s.inputs[id-1])];
  if(strip){
    // Repeat the whole strip after each large or partial update. A new
    // square stays lit even if the worker coalesces several input batches.
    const count=s.marks.filter(i=>i<=id).length;
    const row=Buffer.alloc(96*4);
    for(let x=0;x<count*8;x++)row[x*4+1]=255;
    parts.push(rect(0,0,96,8,0,Buffer.concat(Array(8).fill(row))));
  }
  return parts;
}
async function release(n,id){
  await expect.poll(()=>gates.get(n)?.id,{timeout:16000,intervals:[5,15,40]}).toBe(id);
  const {resolve}=gates.get(n);gates.delete(n);resolve(true);
}
// Turn wall-anchored receiver stamps back into comparable performance-counter
// readings. Cross-check with the worker's two direct steady-clock samples.
function timing(record){
  const {offset,rows}=record,start=rows[0].inputTick,inputs=[],outputs=[];
  assert(Number.isSafeInteger(offset)&&start>0);
  for(const [i,r] of rows.entries()){
    assert(r&&(r.fullRects===1||r.partialRects===1)&&r.rawRects===Number(!!strip)&&!r.smallRects);
    const native=keys=>keys.map(k=>r[k]-offset-start);
    const input=[r.inputTick-start,...native(['enterUs','lockedUs','admittedUs','doneUs']),r.mvsUs,r.fullRects];
    assert(input.every(Number.isSafeInteger));inputs.push(input);
    if(r.outputTick!==undefined){
      const output=[i+1,r.prior,...native(['snapshotUs','copyUs','copiedUs','scaleUs','scaledUs','packedUs','flushedUs']),
        r.outputTick-start,r.grantTick-start];
      assert(output.every(Number.isSafeInteger));
      assert(Math.abs(output[2]-(r.takeTick-start))<=1&&Math.abs(output[3]-(r.copyTick-start))<=1);
      outputs.push(output);
    }
  }
  if(split===undefined)return {inputs,outputs};
  const transfer=outputs.map(([id])=>{
    const r=rows[id-1];
    const row=[r.payloadBytes,r.codec,r.parts,r.reads,r.awaitUs,r.assembleUs,r.isolateUs,r.slicePostUs,
      r.sliceJoinUs,r.expandUs,r.drawUs,...['firstTick','headerTick','bodyTick','bodyFirstTick','postTick',
        'postEndTick','ackTick'].map(k=>r[k]-start)];
    if(rgb)row.push(r.originalBytes,r.opaque);
    if(reuse)row.push(r.reused);
    assert(row.every(Number.isSafeInteger),'delivery sample missing for '+id);
    return row;
  });
  return {inputs,outputs,transfer};
}
async function checkCanvas(el){
  const frame=Number(el.dataset.frame);
  if(el.width!==2560||el.height!==1440)throw Error('canvas size');
  const data=el.getContext('2d').getImageData(0,0,2560,1440).data;
  try{
    const hash=await crypto.subtle.digest('SHA-256',data);
    return [frame,Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')];
  }finally{data.fill(0);}
}
const fixture=await startFixture({wide:true,step});
env.PASSPORT_LAB_RFB_PORT=String(fixture.port);
let app;
try{
  app=await electron.launch({args:[root],env,timeout:25000});
  console.log('pid='+app.process().pid+' port='+fixture.port);
  const page=await app.firstWindow({timeout:15000}),errors=[];
  page.on('pageerror',e=>errors.push(e.name));
  if(compare)await page.evaluate(read=>{
    const paints={};
    window.queuePaints=paints;
    new MutationObserver(records=>{
      for(const {target:t} of records){
        const {labCanvas:id,frame,posted,received}=t.dataset;
        const row=[Number(frame),Number(received)-Number(posted),
          Date.now()-Number(received),Number(!!t.closest('[hidden]'))];
        if(read){
          const start=performance.now();
          const line=t.getContext('2d').getImageData(0,1,48,1).data;
          let count=0;
          for(let x=0;x<48;x++){
            const i=x*4,on=line[i+1]===255;
            if(line[i]||line[i+2]||line[i+3]!==255||(!on&&line[i+1])||(on&&x!==count))
              throw Error('invalid test strip');
            if(on)count++;
          }
          if(count%4)throw Error('partial test square');
          row.push(count/4,Math.round((performance.now()-start)*1000));
        }
        (paints[id]??=[]).push(row);
      }
    }).observe(document,{subtree:true,attributes:true,attributeFilter:['data-frame']});
  },strip==='read'||strip==='warm');
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:7500});
  const canvas=n=>page.locator('canvas[aria-label="원격 화면 '+n+'"]');
  const show=async n=>{await click('원격 화면 '+n);await expect(canvas(n)).toBeVisible()};
  const displayed=(n,id)=>expect(canvas(n)).toHaveAttribute('data-frame',String(id),{timeout:16000});
  const decoded=(n,id)=>expect.poll(()=>app.evaluate((_,[n,id])=>{
    const worker=[...globalThis.desktopLabWorkers.values()][n-1];
    return !!worker?.history.rows.get(id)?.doneUs;
  },[n,id]),{timeout:16000,intervals:[10,20,50]}).toBe(true);
  const state=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,active:globalThis.desktopLabWorkers.size}));
  const cases=[],warm=[];
  for(const n of [1,2]){
    await click('시험 화면 열기');
    await displayed(n,streams[n-1].prefix);
    if(mapped)assert.equal(await app.evaluate(()=>globalThis.desktopLabSlotCount()),n);
    if(strip==='warm'){
      // Use only the synthetic prefix. Keep both reads outside motion.
      const times=await canvas(n).evaluate(el=>{
        const ctx=el.getContext('2d');
        return [0,1].map(()=>{
          const start=performance.now();
          const data=ctx.getImageData(0,1,48,1).data;
          const us=Math.round((performance.now()-start)*1000);
          if(!data.every((v,i)=>v===(i%4===3?255:0)))throw Error('unexpected prefix');
          return us;
        });
      });
      warm.push(times);
    }
    console.log('opened='+n);
  }
  for(const n of [1,2]){
    const s=streams[n-1];
    await show(n);
    await release(n,s.prefix+1);
    let background=null;
    if(switched){
      await decoded(n,s.mid);
      await show(3-n);
      await expect(canvas(n)).toBeHidden();
      await release(n,s.mid+1);
      await decoded(n,s.end);
      background=Number(await canvas(n).getAttribute('data-frame'));
      assert(background>=s.prefix&&background<=s.end);
      await show(n);
    }
    await displayed(n,s.end);
    const a=await canvas(n).evaluate(checkCanvas);
    console.log('marker='+s.marker+' last='+a[0]+' digest='+a[1].slice(0,12));
    if(strip)assert.equal(a[0],s.end);
    else assert.deepEqual(a,[s.end,s.digest]);
    await delay(650);
    const b=await canvas(n).evaluate(checkCanvas);
    assert.deepEqual(a,b);
    const trace=await app.evaluate((_,n)=>{
      const {history:t,child}=Array.from(globalThis.desktopLabWorkers.values())[n-1];
      return {pid:child.pid,offset:t.offsetUs,invalid:t.summary().invalid,partial:t.partialCopies,early:t.pregrants,
        rows:Array.from({length:t.rows.size},(_,i)=>t.rows.get(i+1))};
    },n);
    assert(trace.partial&&trace.rows.length===s.end&&!trace.invalid);
    console.log('worker='+trace.pid);
    cases.push({marker:s.marker,prefix:s.prefix,background,checks:[a[1],b[1]],...timing(trace)});
    if(compare){
      const paints=await canvas(n).evaluate(el=>window.queuePaints[el.dataset.labCanvas]);
      const record=cases.at(-1);
      assert.deepEqual(paints.map(p=>p[0]),record.outputs.map(o=>o[0]));
      assert(paints.every(p=>p.every(x=>Number.isSafeInteger(x)&&x>=0)));
      if(strip&&strip!=='skip')for(const p of paints)assert.equal(p[4],s.marks.filter(m=>m<=p[0]).length);
      assert(ahead||postGrant?trace.early>0:trace.early===0);
      Object.assign(record,{paints,early:trace.early});
    }
  }
  for(const n of [1,2]){
    await show(n);
    const [id,digest]=await canvas(n).evaluate(checkCanvas);
    assert.deepEqual([id,digest],[streams[n-1].end,strip?cases[n-1].checks[0]:streams[n-1].digest]);
    cases[n-1].checks.push(digest);
    await click('원격 화면 '+n+' 닫기');
    await expect(canvas(n)).toHaveCount(0);
    await expect.poll(async()=>(await state()).active,{timeout:8000}).toBe(2-n);
    if(mapped)assert.equal(await app.evaluate(()=>globalThis.desktopLabSlotCount()),2-n);
  }
  await expect(page.locator('[data-lab-count]')).toHaveText('원격 화면 0');
  await expect.poll(()=>fixture.stats.ended).toBe(2);
  const {started,ended,rejected,helpersStarted,peak,delivered,merged}=await state();
  assert.deepEqual([started,ended,rejected,helpersStarted,peak,fixture.stats.errors,errors.length],[2,2,0,0,2,0,0]);
  assert.equal(delivered,cases.reduce((s,c)=>s+c.outputs.length,0));
  assert.equal(delivered+merged,cases.reduce((s,c)=>s+c.inputs.length,0));
  console.log('trial='+JSON.stringify({mode,option,split,...(mapped?{mapped}:{}),...(postGrant?{postGrant}:{}),...(strip?{strip}:{}),...(warm.length?{warm}:{}),
    ...(rgb?{rgb}:{}),...(reuse?{reuse}:{}),started,ended,delivered,merged,cases}));
}finally{
  closing=true;
  for(const gate of gates.values())gate.resolve(false);
  try{if(app)await app.close();}finally{await fixture.close();}
}
