// Stepped solid areas with independent, complete canvas checks. Synthetic
// loopback only. Wait for the previous acknowledgement between requests.
import {startFixture} from './rfb.mjs';
import {_electron as electron,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath} from 'node:fs/promises';
import {join} from 'node:path';
const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const dims=[[5120,2880],[512,512],[1024,1024],[2048,2048],[5120,2880]];
const color=i=>[11*i%256,23*i%256,37*i%256,0];
for(const name of process.argv.slice(2)){
  assert(['rgb','plain','split','reuse'].includes(name));
  const dir=await mkdtemp(join(root,'run-'));
  const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,PASSPORT_DATA_DIR:join(dir,'isolated'),
    PASSPORT_E2E_WINDOW_MODE:'hidden',PASSPORT_DISABLE_UPDATE_CHECK:'1'};
  for(const k of Object.keys(env))if(k.startsWith('PASSPORT_LAB_'))delete env[k];
  delete env.ELECTRON_RUN_AS_NODE;delete env.PASSPORT_DEV_URL;
  for(const opt of ['STAGES','FLOW','TUNED','LEAN','CREDITS','SHAPES','PIPELINE','COMPACT',
    'REGIONS','STABLE','PARTIAL_COPIES','TIMING','DELIVERY'])env['PASSPORT_LAB_'+opt]='1';
  if(name==='rgb'||name==='reuse')env.PASSPORT_LAB_OPAQUE_RGB='1';
  if(name==='reuse')env.PASSPORT_LAB_RGB_REUSE='1';
  if(name==='split')env.PASSPORT_LAB_SLICE_KIB='1024';
  let gate,stopping=false,app;
  const areas=[];
  for(const sign of [1,-1,1,-1])areas.push(...(sign>0?[1,2,3,4]:[4,3,2,1]));
  areas.unshift(0);areas.push(4);
  const fixture=await startFixture({wide:true,step:async(n,id,rect)=>{
    if(stopping)return null;
    if(id!==1){
      gate={...Promise.withResolvers(),id};
      if(!await gate.promise||stopping)return null;
    }
    const [w,h]=dims[areas[id-1]];
    return [rect(0,0,w,h,0,Buffer.alloc(w*h*4,Buffer.from(color(id))))];
  }});
  env.PASSPORT_LAB_RFB_PORT=String(fixture.port);
  try{
    app=await electron.launch({args:[root],env,timeout:25000});
    console.log('pid='+app.process().pid+' port='+fixture.port+' profile='+dir.split(/[/\\]/).at(-1));
    const page=await app.firstWindow({timeout:15000}),errors=[];
    page.on('pageerror',e=>errors.push(e.name));
    await page.getByRole('button',{name:'시험 화면 열기'}).click({timeout:6000});
    const canvas=page.locator('canvas[data-lab-canvas]');
    for(let id=1;id<=areas.length;id++){
      if(id>1){
        await expect.poll(()=>gate?.id,{timeout:5000}).toBe(id);
        gate.resolve(true);
      }
      await expect(canvas).toHaveAttribute('data-frame',String(id),{timeout:15000});
      const [w,h]=dims[areas[id-1]];
      const wrong=await canvas.evaluate((el,{w,h,color})=>{
        if(el.width!==2560||el.height!==1440)return -1;
        const ref=window.colorReference??=new Uint32Array(2560*1440);
        const expected=(0xff000000|color[0]<<16|color[1]<<8|color[2])>>>0;
        for(let j=0;j<h/2;j++)ref.fill(expected,j*2560,j*2560+w/2);
        const data=el.getContext('2d').getImageData(0,0,2560,1440).data;
        const actual=new Uint32Array(data.buffer);
        let bad=0;
        for(let i=0;i<ref.length;i++)if(ref[i]!==actual[i])bad++;
        data.fill(0);
        return bad;
      },{w,h,color:color(id)});
      assert.equal(wrong,0,'color mismatch '+name+' '+id);
    }
    await expect.poll(()=>app.evaluate(()=>globalThis.desktopLabTrace.rows.get(18)?.ackTick)).toBeTruthy();
    const rows=await app.evaluate(()=>{
      const t=globalThis.desktopLabTrace;
      if(t.summary().invalid||t.pregrants)throw Error('trace');
      return Array.from(t.rows.values(),r=>{
        const us=r.packedUs-t.offsetUs;
        return [r.payloadBytes,r.originalBytes,r.opaque,r.codec,r.parts,r.reads,
          r.firstTick-us,r.outputTick-us,r.ackTick-us,r.awaitUs,r.assembleUs,r.slicePostUs,r.sliceJoinUs,
          r.postEndTick-r.postTick,r.expandUs,r.drawUs,r.packedUs-r.scaledUs,r.ackTick-r.inputTick];
      });
    });
    assert.equal(rows.length,areas.length);
    assert(rows.every(a=>a.every(Number.isSafeInteger)));
    await page.getByRole('button',{name:'원격 화면 1 닫기'}).click();
    await expect.poll(()=>app.evaluate(()=>globalThis.desktopLabWorkers.size)).toBe(0);
    await expect.poll(()=>fixture.stats.ended).toBe(1);
    assert.deepEqual(errors,[]);assert.equal(fixture.stats.errors,0);
    console.log('solid='+JSON.stringify({name,areas,rows}));
  }finally{
    stopping=true;gate?.resolve(false);
    try{if(app)await app.close();}finally{await fixture.close();}
  }
}
