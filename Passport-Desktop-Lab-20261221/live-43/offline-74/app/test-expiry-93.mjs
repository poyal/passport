// Real wall time. Terminate a channel halfway through an upload and let
// the production 45-second lease expire without any succeeding peer.
import {join} from 'node:path';
import {readdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {scenario,MiB,makeFile,eventually} from './test-fixture-93.mjs';
import assert from 'node:assert/strict';
import {verify} from './test-ssh-94.mjs';

await scenario('wallExpiry',async a=>{
  const file=join(a.source,'example.bin');await makeFile(file,2*MiB);
  a.chosen=[file];
  let stopped=0;
  a.notify=r=>{if(r.status==='resuming')a.ex.cancel();};
  a.onSend=async(value,h,c,cut)=>{
    if(c.put>MiB){stopped=performance.now();return cut(value.subarray(0,18241));}
  };
  await a.go('send','cancelled');
  assert.equal(a.channels.length,1);
  await eventually(async()=>((await readdir(a.dest)).some(name=>name.endsWith('.resume'))));
  assert.equal(a.pids.size,1);
  await delay(42000);
  assert.equal(a.pids.size,1);
  await eventually(()=>!a.pids.size,12000);
  const elapsedMs=Math.round(performance.now()-stopped);
  assert(elapsedMs>=45000&&elapsedMs<54000);
  assert.deepEqual(await readdir(a.home),[]);
  console.log('orphanExpiryMs='+elapsedMs);
});
await scenario('sshExpiry',a=>verify(a,undefined,1,'expiry'));
