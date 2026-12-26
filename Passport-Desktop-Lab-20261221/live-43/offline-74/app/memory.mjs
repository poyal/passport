// Same 75 synthetic SSH/SFTP actions on a fixed schedule with 0 or 4 screens.
// No private host, live desktop capture, heap snapshot or forced reload.
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
export async function compare({app,page,click,sample,count,file,list,ssh,terminal,pane,server,audit,errors,screens}){
  const total=screens?4:0;
  const inspector=await page.context().newCDPSession(page);
  const readings=[];
  async function inspect(label){
    await inspector.send('HeapProfiler.collectGarbage');
    const {usedSize,backingStorageSize}=await inspector.send('Runtime.getHeapUsage');
    const {nodes,jsEventListeners}=await inspector.send('Memory.getDOMCounters');
    const usage=await app.evaluate(({app})=>{
      const stats={};
      for(const {type,memory} of app.getAppMetrics()){
        const e=stats[type]??={workingKiB:0,privateKiB:0};
        e.workingKiB+=memory.workingSetSize;
        e.privateKiB+=memory.privateBytes??0;
      }
      return stats;
    });
    readings.push({label,usedSize,backingStorageSize,nodes,jsEventListeners,usage});
  }
  for(let i=0;i<total;i++){
    await click('시험 화면 열기');await count(i+1);await sample(i);
  }
  await ssh.click();await delay(3000);
  await inspect('baseline');
  const start=Date.now();
  for(let k=1;k<=75;k++){
    if(screens){
      const j=(k-1)%4;
      await click('원격 화면 '+(j+1));await sample(j);
    }
    await delay(Math.max(0,start+k*6000-650-Date.now()));
    await click('파일');
    await expect(file).toBeVisible();
    await list();
    await ssh.click();
    await expect(page.locator('.view:not([hidden]) .pill').first()).toHaveText('1 / 1 연결');
    assert.equal(await terminal.getAttribute('data-pane-id'),pane);
    await terminal.locator('textarea').focus();
    const text='LAB68_MINUTE_'+(k-1)+'_OK';
    await page.keyboard.type(text);
    await expect.poll(()=>server.input.join('').includes(text)).toBe(true);
    await count(total);
    await delay(Math.max(0,start+k*6000-Date.now()));
    if(k%15===0){
      await inspect('round-'+k);
      console.log('controlScreens='+total+' rounds='+k);
    }
  }
  const holdMs=Date.now()-start;
  for(let j=total;j>0;j--)await click('원격 화면 '+j+' 닫기');
  await count(0);
  await ssh.click();await delay(60000);
  await inspect('after-60s');
  await list();
  assert.equal(await terminal.getAttribute('data-pane-id'),pane);
  assert.equal(server.shells.length,1);
  const end=await audit();
  assert.equal(end.started,total);assert.equal(end.ended,total);
  assert.equal(end.helpers,0);assert.equal(end.alive,0);
  assert.equal(end.hidden.shown,0);assert.equal(end.hidden.focused,0);
  assert.deepEqual(errors,[]);
  await inspector.detach();
  console.log('controlReport='+JSON.stringify({screens:total,holdMs,cycles:75,readings,
    delivered:end.delivered,workers:end.alive,sshSessions:server.shells.length}));
}
