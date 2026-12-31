// Active time is 32 x 113 seconds, excluding launch, teardown and sampling.
// Run against the real manual view with a hidden in-memory Apple-style feed.
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {setTimeout as delay} from 'node:timers/promises';
import {readProcesses} from './endurance-93.mjs';

export async function checkLifetime({app,page,screen,click,state,released}){
  const inspector=await page.context().newCDPSession(page);
  const start=performance.now();
  let activeMs=0,frames=0;
  const frame=()=>screen.evaluate(c=>Number(c.dataset.frame));
  async function read(closed){
    if(closed)await inspector.send('HeapProfiler.collectGarbage');
    const dom=await inspector.send('Memory.getDOMCounters');
    const heap=await inspector.send('Runtime.getHeapUsage');
    const sample=await app.evaluate(()=>{
      const h=globalThis.desktopLabTrace;
      const rows=globalThis.desktopLabTimes;
      return [process.memoryUsage().heapUsed,rows?.size??0,h?.chartPulses?.length??0,h?.rows?.size??0];
    });
    const procs=await readProcesses(app);
    const {electron:e,native:n,helper:p,slots}=procs;
    if(closed){
      assert.deepEqual(sample.slice(1),[0,0,0]);
      assert.deepEqual([n.count,p?.count??0,slots],[0,0,0]);
    }else{
      assert(sample[1]>0&&sample[1]<=4096);
      assert.deepEqual([n.count,p?.count,slots],[1,1,1]);
    }
    assert(e.private<2200*1048576&&e.handles<12000);
    return [e.private,e.handles,n.private,n.handles,p?.private??0,p?.handles??0,
      heap.usedSize,heap.backingStorageSize,dom.nodes,dom.jsEventListeners,...sample];
  }
  try{
    for(let i=1;i<=32;i++){
      await click(i===1?'Mac mini 연결':'Mac mini 다시 연결');
      await expect(screen).toHaveAttribute('data-frame',/^[1-9]/,{timeout:20000});
      const opened=performance.now();
      const first=await frame();
      const baseline=await state();
      assert.deepEqual([baseline.started,baseline.alive,baseline.slots,baseline.helpers],[i,1,1,1]);
      const until=async n=>delay(Math.max(0,opened+n-performance.now()));
      await until(8000);
      const live=await frame();
      assert(live>first+100);
      await click('시작');
      await expect(screen).toBeHidden();
      await until(22000);
      const hidden=await frame();
      await click('Mac mini');
      await expect(screen).toBeVisible();
      await expect.poll(frame,{timeout:6500}).toBeGreaterThan(hidden+100);
      let last=await frame();
      for(const ms of [38000,62000,87000,104000]){
        await until(ms);
        const serial=await frame();
        assert(serial>last+100);
        last=serial;
      }
      const running=await read(false);
      await until(113010);
      const elapsed=Math.round(performance.now()-opened);
      const final=await frame();
      assert(final>last&&final>18000);
      frames+=final;activeMs+=elapsed;
      if(i%8===0){
        // Simulate a helper leaving without a tab-close message.
        await app.evaluate(()=>globalThis.desktopLabWorkers.values().next().value.stop());
        await expect(page.getByRole('alert')).toContainText(/종료|접속하지 못했습니다|끊겼습니다/);
      }else await click(i%2?'연결 끊기':'Mac mini 닫기');
      await released(i);
      await delay(1250);
      const closed=await read(true);
      const row={i,elapsed,final,running,closed};
      console.log('lifetimeSample='+JSON.stringify(row));
    }
    assert(activeMs>=3600000);
    const s=await state();
    assert.deepEqual([s.started,s.ended,s.peak,s.alive,s.slots,s.helpers,s.hidden.shown,s.hidden.focused],
      [32,32,1,0,0,0,0,0]);
    console.log('lifetimeReport='+JSON.stringify({activeMs,elapsedMs:Math.round(performance.now()-start),
      frames,delivered:s.delivered,started:s.started,ended:s.ended,interrupted:4,hiddenReturns:32}));
  }finally{await inspector.detach();}
}
