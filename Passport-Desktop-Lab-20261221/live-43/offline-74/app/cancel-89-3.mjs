// Close the synthetic tab through its own UI while the helper is still
// producing messages. No desktop input, capture, or real connection.
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {expectedBytes} from './ready-89-7.mjs';
export async function cancelMixed(app,page,canvas,events,images){
  const state=()=>app.evaluate(()=>({...globalThis.desktopLabAudit,workers:globalThis.desktopLabWorkers.size,
    maps:globalThis.desktopLabSlotCount(),last:globalThis.desktopLabTrace.summary().last}));
  const close=page.getByRole('button',{name:'원격 화면 1 닫기',exact:true});
  await expect(close).toHaveCount(1);
  await expect.poll(async()=>(await state()).last,{intervals:[10,15],timeout:5000}).toBeGreaterThanOrEqual(6);
  const before=await state();
  assert.equal(before.workers,1);assert.equal(before.helpers,1);assert.equal(before.maps,1);
  const start=performance.now();
  await close.evaluate(button=>button.click());
  await expect(canvas).toHaveCount(0);
  await expect.poll(async()=>{const s=await state();return s.workers+s.maps+s.helpers},
    {intervals:[10,20,50],timeout:7000}).toBe(0);
  const closeMs=Math.round(performance.now()-start);
  const after=await state();
  await page.waitForTimeout(350);
  const end=await state();
  assert.equal(end.delivered,after.delivered);
  assert.equal(end.last,after.last);
  assert.equal(end.started,1);assert.equal(end.ended,1);
  assert(end.last>=before.last&&end.last<events.length);
  assert.equal(end.invalidCommand+end.unknownNext+end.rejected+end.foreignStop,0);
  const sizes=await app.evaluate(()=>[...globalThis.desktopLabTrace.rows].flatMap(
    ([id,r])=>r.packetBytes?[[id,r.packetBytes]]:[]));
  assert(sizes.length>0);
  const lengths=images.map(b=>b.length);
  for(const [id,size] of sizes)assert.equal(size,expectedBytes(events[id-1][0],lengths));
  return {before:before.last,last:end.last,checked:sizes.length,closeMs,delivered:end.delivered,
    closedNext:end.closedNext,ended:end.ended,workers:end.workers,helpers:end.helpers,maps:end.maps};
}
