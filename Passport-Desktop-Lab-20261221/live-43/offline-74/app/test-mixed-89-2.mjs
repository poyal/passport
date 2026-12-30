import assert from 'node:assert/strict';
import {mkdtemp,readFile,realpath,writeFile,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {_electron as electron,expect} from '@playwright/test';
import {mixedCases,fixedCases} from './mix-89-2.mjs';
import {readyCases,inspectReady,expectedBytes} from './ready-89-7.mjs';
import {targetBytes,sizedFull} from './sized-89-3.mjs';
import {traces,materialize} from './trace-89-10.mjs';
import {collectHandoff,handoffSnapshot} from './handoff-89.mjs';
const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const [mode,order,action]=process.argv.slice(2);
const fixed=action==='--fixed';
const tab=/^--tab-(trace|burst)-(base|spans|both|control|fast|fused|dedicated|views|tabs|viewtabs|rapid|slim|color|prefix|prefixtabs|slimtabs|counted|vector|overlap|overlaptabs|wide|split|dense|densetabs|band|bandtabs|paint|painttabs|adaptive|adaptivetabs)$/.exec(action??'');
const views=tab?.[2]==='views'||tab?.[2]==='viewtabs';
const ageGate=tab?.[2].startsWith('adaptive');
const measured=ageGate||['counted','vector','overlap','overlaptabs','wide','split','dense','densetabs','band','bandtabs','paint','painttabs'].includes(tab?.[2]);
const rapid=measured||['rapid','slim','color','prefix','prefixtabs','slimtabs'].includes(tab?.[2]);
const dedicated=rapid||views||tab?.[2]==='dedicated'||tab?.[2]==='tabs';
if(tab)assert.equal(mode,'observe');
const burst=action==='--burst'||tab?.[1]==='burst',replay=burst||action==='--trace'||!!tab;
assert.deepEqual(process.argv.slice(4),replay?[action]:fixed?['--fixed']:action?['--cancel']:[]);
const blocks=mode==='blocks';
const ready=blocks||['observe','latest'].includes(mode);
const sized=ready||['one','two','serial'].includes(mode);
if(replay)assert(['observe','latest'].includes(mode)&&['1','2','3','4'].includes(order));
else if(fixed)assert(['one','two'].includes(mode)&&['30','36'].includes(order));
else assert((sized||['base','wide'].includes(mode))&&['10','44'].includes(order));
const lab=resolve(root,'../../../../Passport-Desktop-Lab-20261221/live-43');
const patterns=await import(pathToFileURL(join(lab,'offline-63/patterns.mjs')));
const {make,pack}=patterns;
const d=JSON.parse(await readFile(join(lab,'offline-74/slot-88-24.json')));
const driver=tab?await import(pathToFileURL(join(lab,'offline-74/tab-89-13.mjs'))):null;
const pattern=process.env.PASSPORT_LAB_CADENCE;
if(pattern)assert(action==='--tab-burst-band'&&mode==='observe');
const rate=pattern?await import(pathToFileURL(join(lab,'offline-74/cadence-89-27.mjs'))):null;
const plan=rate?rate.cadence(+order,pattern):tab?driver.schedule(+order,burst,measured):replay?traces(JSON.parse(await readFile(join(lab,'offline-74/live-89-9-'+order+'.json'))),burst):null;
const {runs,events,points}=plan??(fixed?fixedCases(d,+order):ready?readyCases(d,+order):mixedCases(d,order==='44'));
const w=5120,h=2880;
function patch(i){
  const codes=Array(9).fill('00');codes[i]='0100000000';
  const keep=w/8*9;
  const bits='00'.repeat(keep)+codes.join('').repeat((w*h/64-keep)/9);
  return Buffer.concat([Buffer.from([1,0,0]),pack(bits+'011011010111011001110011')]);
}
const generated=tab?driver.materializeTab(root,plan):plan?materialize(patterns,plan):null;
const full=generated?[]:sized?targetBytes(d).map((n,i)=>sizedFull(patterns,w,h,n,8919+i)):
  Array.from({length:5},(_,i)=>make('texture',w,h,8919+i));
const images=generated?.images??[...full,
  ...Array.from({length:9},(_,i)=>patch(i))];
const word=x=>{const b=Buffer.alloc(4);b.writeUInt32LE(x);return b};
const source=Buffer.concat([...images.flatMap((b,i)=>[
  ...(generated?generated.dimensions[i].map(word):[]),word(b.length),b]),
  word(events.length),...events.flat().map(word)]);
const dir=await mkdtemp(join(root,'run-'));
console.log('profile='+dir.split(/[/\\]/).at(-1));
const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),
  PASSPORT_E2E_WINDOW_MODE:'hidden',PASSPORT_DISABLE_UPDATE_CHECK:'1'};
for(const k of Object.keys(env))if(k.startsWith('PASSPORT_LAB_'))delete env[k];
delete env.ELECTRON_RUN_AS_NODE;delete env.PASSPORT_DEV_URL;
for(const opt of ['STAGES','FLOW','COMPACT','REGIONS','PIPELINE','STABLE','TUNED','LEAN','SHAPES',
  'CREDITS','SLOT','PARTIAL_COPIES','HANDOFF','TIMING','DELIVERY'])env['PASSPORT_LAB_'+opt]='1';
env.PASSPORT_LAB_SOURCE='apple-mixed';
if(fixed)env.PASSPORT_LAB_MIXED_POINTS=points.join(',');
if(ready)Object.assign(env,{PASSPORT_LAB_READY:blocks?'latest':mode,PASSPORT_LAB_TINY:'1'});
if(blocks)env.PASSPORT_LAB_BLOCKS='1';
if(replay)env.PASSPORT_LAB_TRACE_REPLAY='1';
if(tab){
  env.PASSPORT_LAB_LONG_REPLAY='1';
  env.PASSPORT_LAB_RUN_SPANS=tab[2]!=='base'?'1':'0';
  env.PASSPORT_LAB_FAST_PARTIAL=['both','fast','control','fused'].includes(tab[2])||dedicated?'1':'0';
  if(tab[2]==='fast'||tab[2]==='fused'||dedicated)env.PASSPORT_LAB_FAST_STAGES='1';
  if(tab[2]==='fused'||dedicated)env.PASSPORT_LAB_FUSE_ROWS='1';
  if(dedicated)env.PASSPORT_LAB_DEDICATED='1';
  if(rapid)env.PASSPORT_LAB_RAPID='1';
  if(measured&&tab[2]!=='counted')env.PASSPORT_LAB_GROUPED='1';
  if(['overlap','overlaptabs','wide','split','dense','densetabs'].includes(tab[2]))env.PASSPORT_LAB_OVERLAP='1';
  if(ageGate||tab[2].startsWith('paint'))env.PASSPORT_LAB_RECEIPT='1';
  if(ageGate)env.PASSPORT_LAB_AGE_GATE='1';
  if(['wide','split'].includes(tab[2]))env.PASSPORT_LAB_WIDE_AC='1';
  if(tab[2]==='split')env.PASSPORT_LAB_SHORT_BATCH='1';
  if(ageGate||/^(dense|band|paint)/.test(tab[2]))env.PASSPORT_LAB_DENSE_AC='1';
  if(rapid&&tab[2]!=='rapid')env.PASSPORT_LAB_HALF_STAGE='1';
  if(tab[2]==='color')env.PASSPORT_LAB_OPAQUE_RGB='1';
  if(tab[2]==='prefix'||tab[2]==='prefixtabs')env.PASSPORT_LAB_PREFIX='1';
  if(views)env.PASSPORT_LAB_VIEWS='1';
  if(tab[2]==='control'){
    delete env.PASSPORT_LAB_READY;
    env.PASSPORT_LAB_MIXED_POINTS=[1,...runs.flatMap(r=>[r.end,r.idle])].join(',');
  }
}
if(mode==='wide')env.PASSPORT_LAB_MIXED_PREFETCH='1';
if(sized)env.PASSPORT_LAB_MIXED_DEPTH=mode==='two'?'2':mode==='serial'?'0':'1';
const file=join(dir,'mixed-89.bin');
await writeFile(file,source,{flag:'wx'});
let app;
try{
  app=await electron.launch({args:[root],env,timeout:25000});
  console.log('appPid='+app.process().pid);
  const page=await app.firstWindow({timeout:15000}),errors=[];
  page.on('pageerror',e=>errors.push(e.name));
  await page.getByRole('button',{name:'시험 화면 열기'}).click({timeout:8000});
  const canvas=page.locator('canvas[data-lab-canvas]');
  try{await expect(canvas).toHaveAttribute('data-frame','1',{timeout:17000});}
  catch(e){
    if(dedicated)console.log('startup='+JSON.stringify(await app.evaluate(()=>({
      error:globalThis.desktopLabRelayError,step:globalThis.desktopLabRelayStep,
      helpers:globalThis.desktopLabAudit.helpersStarted,workers:globalThis.desktopLabWorkers.size,
      mappings:globalThis.desktopLabSlotCount?.()}))));
    throw e;
  }
  const info=await app.evaluate(()=>{
    const [s]=globalThis.desktopLabWorkers.values();
    return {pid:s.child.pid,helper:s.history.helperPid,count:globalThis.desktopLabSlotCount()};
  });
  console.log('worker='+info.pid+' helper='+info.helper);
  assert.equal(info.count,1);
  // Warm up canvas readback outside a measured group. End hashes compare
  // the entire synthetic canvas, including the synthetic sequence pixel.
  const check=async id=>{
    await expect(canvas).toHaveAttribute('data-frame',String(id),{timeout:4000});
    const [pixel,hash]=await canvas.evaluate(async el=>{
      if(el.width!==2560||el.height!==1440)throw Error('size');
      const data=el.getContext('2d').getImageData(0,0,el.width,el.height).data;
      try{
        const digest=await crypto.subtle.digest('SHA-256',data);
        return [data[1],Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')];
      }finally{data.fill(0)}
    });
    assert.equal(pixel,id&255);
    return hash;
  };
  await check(1);
  if(tab?.[2].endsWith('tabs')){
    const {tabs}=await import('./tabs-89-16.mjs');
    const result=await tabs(app,page,info,measured);
    assert.deepEqual(errors,[]);
    console.log('tabs='+JSON.stringify(result));
  }else if(action==='--cancel'){
    const {cancelMixed}=await import('./cancel-89-3.mjs');
    const result=await cancelMixed(app,page,canvas,events,images);
    assert.deepEqual(errors,[]);
    console.log('cancelled='+JSON.stringify({mode,order:+order,...result}));
  }else{
    const inspection=ready?await inspectReady(canvas,runs,id=>expect.poll(
      ()=>canvas.getAttribute('data-frame',{timeout:1500}),
      {timeout:tab?9500:2500,intervals:[15,30,45]}).toBe(String(id))):undefined;
    const hashes=inspection?.hashes??[];
    if(!ready)for(const g of runs)hashes.push(await check(g.end));
    if(ready){
      await page.waitForTimeout(600);
      assert.equal(await check(events.length),hashes.at(-1),'final image after silence');
    }
    if(dedicated)assert(await app.evaluate(()=>[...globalThis.desktopLabWorkers.values()][0].collect()));
    const [snap]=await app.evaluate(handoffSnapshot,[{pid:info.pid,last:0}]);
    const report=collectHandoff(mode==='two'?2:1).capture(snap,true);
    assert.equal(report.last,events.length);
    const timings=await app.evaluate(()=>{
      const t=globalThis.desktopLabTrace;
      return Array.from({length:t.rows.size},(_,i)=>{
        const r=t.rows.get(i+1);
        return [r.due,r.beginTick,r.doneUs-t.offsetUs,r.mvsUs,r.fullRects,r.partialRects,r.rawRects,
          r.outputTick??0,r.ackTick??0,r.prior??0,r.packetBytes,
          r.readyRequest??0,r.readyGrant??0,r.readyAfter??0,r.readyShift??0,r.grantTick??0,r.grantAfter??0,
          r.indexed,r.originalBytes,r.payloadBytes,r.codec,r.expandUs,r.drawUs,r.postTick,r.postEndTick,
          r.lockedUs-r.enterUs,r.admittedUs-r.lockedUs,r.snapshotUs-t.offsetUs,r.copyUs-t.offsetUs,
          r.copiedUs-t.offsetUs,r.scaleUs-t.offsetUs,r.scaledUs-t.offsetUs,r.packedUs-t.offsetUs,r.flushedUs-t.offsetUs,
          r.descriptorTick,r.relayTick,r.views,r.receiptTick];
      });
    });
    const zero=timings[0][0];
    const rows=snap.rows.map(([id,end,writing,flushed,assembled,input,sent,enter],i)=>{
      const [due,start,done,mvs,full,part,raw,out,ack,prior,size]=timings[i];
      const k=events[i][0];
      assert.equal(size,replay?(k===14?44:images[i].length+68):expectedBytes(k,images.map(b=>b.length)));
      assert.equal(due-zero,events[i][1]);
      assert.deepEqual([full,part,raw],k<5?[1,0,1]:k<14?[0,1,1]:[0,0,k===14?1:2]);
      assert(start>=due&&end>=start&&done>=enter&&(!out||ack>=out));
      return [start-zero,end-zero,writing-zero,flushed-zero,assembled-zero,input-zero,sent-zero,
        enter-zero,done-zero,mvs,out?out-zero:0,ack?ack-zero:0,prior];
    });
    const state=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,workers:globalThis.desktopLabWorkers.size,
      hidden:globalThis.__passportE2EWindowAudit,maps:globalThis.desktopLabSlotCount()}));
    await expect.poll(async()=>{const s=await state();return s.workers+s.helpers},{timeout:9000}).toBe(0);
    const s=await state();
    assert.equal(s.hidden.shown+s.hidden.focused+errors.length+s.maps+s.rejected,0);
    assert.equal(s.ended,1);assert.equal(s.delivered+s.merged,rows.length);
    assert.equal(s.delivered,rows.filter(a=>a[10]).length);
    if(fixed)assert.deepEqual(rows.flatMap((r,i)=>r[11]?[i+1]:[]),points);
    const decisions=timings.flatMap((r,i)=>r[11]?[[i+1,r[11]-zero,r[12]-zero,r[13],r[14]]]:[]);
    const grants=timings.flatMap((r,i)=>r[7]?[[i+1,r[15]-zero,r[16]]]:[]);
    const transport=timings.flatMap((r,i)=>r[7]?[[i+1,...r.slice(17,23),r[23]-zero,r[24]-zero]]:[]);
    const phases=tab?timings.map(r=>[r[25],r[26],...(r[7]?r.slice(27,34).map(t=>t-zero):[])]):null;
    if(phases){
      assert(phases.every(p=>p.every(n=>Number.isSafeInteger(n)&&n>=0)));
      if(tab[2]==='control')assert.deepEqual(grants.map(g=>g[0]),[1,...runs.flatMap(r=>[r.end,r.idle])]);
    }
    if(rate)console.log('cadence='+JSON.stringify(rate.evidence(plan,rows,inspection,report)));
    else console.log('mixed='+JSON.stringify({mode,order:+order,sizes:images.map(b=>b.length),rows,hashes,report,
      ...(burst?{burst:true}:{}),
      ...(tab?{arm:tab[2],phases}:{}),
      ...(ageGate?{receipts:timings.flatMap((r,i)=>r[7]?[[i+1,r[37]-zero]]:[])}:{}),
      ...(dedicated?{relay:timings.flatMap((r,i)=>r[7]?[[i+1,r[34]-zero,r[35]-zero]]:[])}:{}),
      ...(views?{views:timings.map(r=>r[36])}:{}),
      ...(ready?{decisions,grants,transport,bodies:inspection.bodies,edits:inspection.edits}:{}),
      ended:s.ended,alive:s.workers+s.helpers,maps:s.maps}));
  }
}finally{
  try{if(app)await app.close()}finally{await unlink(file)}
}
