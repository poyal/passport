// Verify a saved, anonymized receipt without access to a desktop or network.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const record=JSON.parse(readFileSync(new URL('recovery-92.json',import.meta.url),'utf8'));
const cases=[
  'success','busy-then-local','changed-before-write','busy-again',
  'file-deleted','file-edited','file-replacement','file-link','cancel-after-commit','focus-after-commit',
  'changed-during-retry','duplicate-click','other-command','closed','close-during-retry','text-not-retained',
  'bad-digest','drop-early','drop-mid','drop-last-hash','folder-declined','existing-preserved',
  'session-bound','same-metadata-wrong-hash'
];
function verify({mode,board,files,ui,regression:r,cleanup}){
  assert.equal(mode,'isolated');
  assert.equal(board.policy,12);
  const success=[0,40,120,280,600].map((elapsed,i)=>['saved',i+1,elapsed,1]);
  assert.deepEqual(board.trace,[...success,['busy',5,600,0],
    ['changed',0,0,0],['changed',1,40,0],['changed',4,600,0],
    ['failed',1,0,0],['failed',1,0,0],['unavailable',0,0,0]]);
  assert.deepEqual(board.results,['saved','saved','clipboardBusy','changed','clipboard','changed']);
  assert.deepEqual([board.text,board.invalid],[1,6]);
  assert.deepEqual(files,{count:cases.length,tests:cases});
  assert.deepEqual(ui,[844,1220,4,1,0,0]); // widths, explanations, commands, shown, focused
  assert.equal(r.formats,12);
  assert.deepEqual(r.slots,[335,32,0]);
  assert.equal(r.view.length,8);
  r.view.forEach(([n,frames,...remaining],i)=>{
    assert.equal(n,i%7+1);
    assert(Number.isSafeInteger(frames)&&frames>0);
    assert.deepEqual(remaining,[0,0,0]);
  });
  assert.deepEqual(r.refresh,[1,2]);
  assert.deepEqual(r.tabs,[7,7,5,1,36,12,14,1,1,0,0,0,0,0]);
  assert.equal(r.offline,92);
  assert.deepEqual(cleanup,[9,0,0]);
}
verify(record);
const negative=[r=>r.mode='live',r=>r.board.trace[5][3]++,r=>r.board.trace[8][2]++,
  r=>r.board.results[3]='saved',r=>r.files.tests.pop(),r=>r.ui[3]++,
  r=>r.regression.tabs[9]++,r=>r.cleanup[2]++];
for(const change of negative){
  const sample=structuredClone(record);
  change(sample);
  assert.throws(()=>verify(sample),assert.AssertionError);
}
console.log('isolated=1 policy=12 recovery=24 hidden=8 rejectedMutations='+negative.length);
