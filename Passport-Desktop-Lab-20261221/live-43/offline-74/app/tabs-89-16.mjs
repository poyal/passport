// Hidden synthetic desktop only. Check each visible tab against the original
// tab's full-canvas hashes, including the sequence pixel. No pixels leave it.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {expect} from '@playwright/test';

export async function tabs(app,page,info,measured=false){
  const data=measured?'pilot-89-19.json':'stress-89-13.json';
  const ref=JSON.parse(await readFile(resolve('../../../../Passport-Desktop-Lab-20261221/live-43/offline-74',data)))
    .find(t=>t.arm===(measured?'counted':'both')&&t.order===1);
  const state=()=>app.evaluate(()=>{
    const w=[...globalThis.desktopLabWorkers.values()];
    const a=globalThis.desktopLabAudit;
    return {workers:w.length,helpers:a.helpers,maps:globalThis.desktopLabSlotCount(),
      started:a.started,ended:a.ended,rejected:a.rejected,peak:a.peak,
      ids:w.map(s=>[s.child.pid,s.history.helperPid]),shown:globalThis.__passportE2EWindowAudit.shown};
  });
  const snapshots=[],checks=[],ids=new Set();
  const label=n=>'원격 화면 '+n;
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:3500});
  const canvas=n=>page.locator('canvas[aria-label="'+label(n)+'"]');
  const stable=async count=>{
    await expect.poll(async()=>{
      const s=await state();
      return [s.workers,s.helpers,s.maps];
    },{timeout:6500}).toEqual([count,count,count]);
    const s=await state();
    assert(s.ids.flat().every(n=>Number.isSafeInteger(n)&&n>0));
    assert.equal(new Set(s.ids.flat()).size,2*count);
    for(const pair of s.ids)for(const id of pair)ids.add(id);
    assert.equal(s.shown+s.rejected,0);
    snapshots.push([s.started,s.ended,s.workers,s.helpers,s.maps]);
    return s;
  };
  const add=async(n,count)=>{
    await click('시험 화면 열기');
    await expect(canvas(n)).toHaveAttribute('data-frame',/^[1-9]\d*$/,{timeout:12000});
    await stable(count);
  };
  const inspect=async n=>{
    await click(label(n));
    const view=canvas(n);
    await expect(view).toBeVisible();
    const previous=checks.filter(x=>x[0]===n).at(-1)?.[1]??1;
    await expect.poll(async()=>{
      const sample=await view.evaluate(async(el,min)=>{
        const id=Number(el.dataset.frame);
        if(!id||id<=min||id<76||id%76>1)return null;
        const data=el.getContext('2d').getImageData(0,0,el.width,el.height).data;
        try{
          if(el.width!==2560||el.height!==1440||data[1]!==id%256)throw Error('Invalid tab marker');
          const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),
            x=>x.toString(16).padStart(2,'0')).join('');
          return [id,hash];
        }finally{data.fill(0);}
      },previous);
      if(!sample)return false;
      const [id,hash]=sample;
      assert.equal(ref.hashes[(Math.floor(id/76)-1)*2+id%76],hash);
      checks.push([n,id,hash]);return true;
    },{timeout:4800,intervals:[30,60,80]}).toBe(true);
  };
  const close=async(n,count)=>{
    await click(label(n)+' 닫기');
    await expect(canvas(n)).toHaveCount(0);
    return stable(count);
  };
  const one=await stable(1);
  assert.deepEqual(one.ids[0],[info.pid,info.helper]);
  await add(2,2);await add(3,3);await add(4,4);
  await expect(page.getByRole('button',{name:'시험 화면 열기',exact:true})).toBeDisabled();
  for(const n of [4,1,3,2])await inspect(n);
  await close(3,3);
  await add(5,4);
  for(const n of [5,2,1,4])await inspect(n);
  await close(4,3);await close(1,2);await close(2,1);
  await inspect(5);
  const final=await close(5,0);
  assert.equal(final.started,5);assert.equal(final.ended,5);assert.equal(final.peak,4);
  assert.equal(checks.length,9);
  console.log('trialPids='+[...ids].join(','));
  return {snapshots,checks,peak:final.peak,rejected:final.rejected};
}
