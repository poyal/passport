// Numeric receipt only. No desktop / network / clipboard access.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {samples} from './app/trial-data-90.mjs';
const receipt=JSON.parse(readFileSync(new URL('shell-91.json',import.meta.url),'utf8'));
const pc=samples('PC'),mac=samples('Mac');
const batch=[pc.names.length,pc.bytes,mac.names.length,mac.bytes];

function verify({format,final,earlier,preflight,regression,checked}){
  assert.equal(format,1);
  assert.deepEqual(final.login,['prompt','submitted','accepted']);
  assert.deepEqual(final.commands,['filesCopied','filesPasted','local','pasted','copied']);
  assert.deepEqual(final.macVerified,['mac-files','pc-files','pc-text','mac-text']);
  assert.deepEqual(final.finder,[1,3,1]);
  assert.deepEqual(final.explorer,[1,3,1]);
  assert.deepEqual(final.files,batch);
  assert.equal(final.initiallyEmpty,2);
  assert.equal(final.release.length,5);
  assert.deepEqual(final.release,[1,617,0,0,0]);
  for(const run of [preflight,final]){
    assert.equal(run.unicode,2);
    assert.equal(run.passed,1);
    // Mac clipboard clear, Mac files gone, peer exit code, Win clipboard clear, local files gone.
    assert.deepEqual(run.cleanup,[1,1,0,1,1]);
  }
  assert.deepEqual(preflight.files,[3,pc.bytes,3,pc.bytes]);
  assert.equal(preflight.explorer,3);
  assert.equal(preflight.guards,3);
  assert.deepEqual(earlier.filesBeforeStop,batch);
  assert.equal(earlier.completeBeforeFix,0);
  assert.deepEqual([earlier.occupied,earlier.timeout,earlier.windowsSavedOnly],[1,1,1]);
  assert.deepEqual(earlier.incompleteCleanup,[0,1]);
  assert.deepEqual(earlier.privateCleanup,[1,0,0]);
  assert.deepEqual(regression.private,batch);
  assert.deepEqual(regression.privateFileEdge,[67108864,67108864,1]);
  assert.deepEqual(regression.privateTextEdge,[1048576,1]);
  assert.equal(regression.windowsFormats,1);
  assert.equal(regression.hidden.length,8);
  regression.hidden.forEach(([n,frames,workers,helpers,slots],i)=>{
    assert.equal(n,i%7+1);
    assert(Number.isSafeInteger(frames)&&frames>0);
    assert.deepEqual([workers,helpers,slots],[0,0,0]);
  });
  assert.deepEqual(regression.tabs,[7,7,5,36,12,1,0,0,0]);
  assert.equal(regression.offline,91);
  assert.deepEqual(checked.remote,[66,9]);
  assert.deepEqual(checked.local,[16,0,0]);
}

verify(receipt);
const corrupt=[
  r=>r.final.files[1]--,r=>r.final.files[3]--,r=>r.final.commands[0]='savedOnly',
  r=>r.final.finder[2]=0,r=>r.final.explorer[1]--,r=>r.final.unicode--,
  r=>r.final.cleanup[0]=0,r=>r.final.release[3]++,r=>r.preflight.guards--,
  r=>r.earlier.privateCleanup[1]=1,r=>r.earlier.completeBeforeFix=1,r=>r.checked.local[1]++
];
for(const change of corrupt){
  const sample=structuredClone(receipt);
  change(sample);
  assert.throws(()=>verify(sample),assert.AssertionError);
}
console.log('shell=verified finder=3 explorer=3 text=2 rejectedMutations='+corrupt.length);
