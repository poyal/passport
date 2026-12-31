// Chromium's network switch applies only to this disposable hidden page.
// The input stream is the synthetic C# sender. No OS adapter is changed.
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';

export async function verifyNetwork({app,page,screen,btn,click,state,released}){
  const session=await page.context().newCDPSession(page);
  await session.send('Network.enable');
  async function offline(value){
    await session.send('Network.emulateNetworkConditions',{
      offline:value,latency:0,downloadThroughput:-1,uploadThroughput:-1
    });
    await expect.poll(()=>page.evaluate(()=>navigator.onLine)).toBe(!value);
  }
  const link=page.locator('[data-lab-link]');
  const stats=()=>app.evaluate(()=>{
    const h=globalThis.desktopLabTrace;
    return [h.renewals.length,h.chartRefresh?.[0]??0];
  });
  const seen=()=>screen.evaluate(c=>Number(c.dataset.frame));
  const reports=[];
  const modes=[
    ['natural','LinkReturn',300],['resubscribe','LinkRetry',1000],['full','LinkFull',10000],
    ['hidden','LinkRetry',450],['no-reply','LinkSilent',250],['close','LinkSilent',0],
    ['quiet','LinkRetry',0]
  ];
  try{
    for(const [i,[name,mode,hold]] of modes.entries()){
      console.log('screenCase='+name);
      await app.evaluate((_electron,fixture)=>{
        if(process.env.PASSPORT_LAB_SOURCE!=='apple-stall'||process.env.PASSPORT_E2E_WINDOW_MODE!=='hidden')
          throw Error('Isolated sender required');
        process.env.PASSPORT_LAB_LINK_FIXTURE=fixture;
      },mode);
      await click(i?'Mac mini 다시 연결':'Mac mini 연결');
      await expect(screen).toHaveAttribute('data-frame','2',{timeout:19000});
      await expect(link).toHaveCount(0);
      const first=await state();
      assert.equal(first.started,i+1);
      const start=performance.now();
      let restored=start,actual=0;
      if(name==='quiet'){
        // Script-generated events may not ask for a new screen.
        await page.evaluate(()=>{dispatchEvent(new Event('offline'));dispatchEvent(new Event('online'));});
        await page.waitForTimeout(3100);
        assert.deepEqual(await stats(),[0,0]);
        await expect(link).toHaveCount(0);
        restored=performance.now();
        await click('화면 갱신');
      }else{
        await offline(true);
        await expect(link).toHaveAttribute('data-lab-link','offline',{timeout:1500});
        await expect(btn('화면 갱신')).toBeDisabled();
        if(name==='close'){
          await click('연결 끊기');
          await released(i+1);
          await offline(false);
          reports.push([name,0,0,0,0]);
          continue;
        }
        if(name==='hidden')await click('시작');
        const since=performance.now();
        await page.waitForTimeout(hold);
        actual=Math.round(performance.now()-since);
        assert.equal(await seen(),2);
        assert.deepEqual(await stats(),[0,0]);
        restored=performance.now();
        await offline(false);
        if(name==='hidden'){
          await page.waitForTimeout(2900);
          assert.equal(await seen(),2);
          assert.deepEqual(await stats(),[0,0]);
          await click('Mac mini');
        }
      }
      if(name==='no-reply'){
        await expect(link).toHaveAttribute('data-lab-link','stalled',{timeout:12000});
        await page.waitForTimeout(700);
        assert.equal(await seen(),2);
      }else{
        await expect.poll(seen,{timeout:7000,intervals:[25,50,100]}).toBeGreaterThan(2);
        await expect(link).toHaveCount(0);
      }
      const elapsed=Math.round(performance.now()-restored);
      const expected=name==='natural'?[0,0]:name==='full'||name==='no-reply'?[1,2]:[1,0];
      await expect.poll(stats).toEqual(expected);
      const last=await state();
      assert.equal(last.started,i+1);assert.equal(last.alive,1);
      assert.equal(last.helper,first.helper);assert.equal(last.receiver,first.receiver);
      assert.equal(last.hidden.shown,0);assert.equal(last.hidden.focused,0);
      reports.push([name,actual,elapsed,...await stats()]);
      console.log('linkResult='+JSON.stringify(reports.at(-1)));
      await click('연결 끊기');
      await released(i+1);
    }
    console.log('linkReport='+JSON.stringify(reports));
  }finally{
    await offline(false).catch(()=>{});
    await session.detach().catch(()=>{});
  }
}
