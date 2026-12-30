// Validate only the numeric receipts. This check cannot open a connection,
// read a screen, send an input event or touch a clipboard.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const data=JSON.parse(readFileSync(new URL('control-90.json',import.meta.url),'utf8'));
const batch=[3,2097181,3,2097183];
const clean=[1,1,1]; // target closed, its directory removed, Mac general revision unchanged
const one=(...values)=>values.forEach(x=>assert.equal(x,1));
function session(v,i){
  one(v.authenticated,v.keyboardReleased,v.tabReleased,v.input,v.composition,v.urlText,
      v.retry,v.exchange,v.windowsRevisionKept);
  assert.equal(v.exit,0);
  assert.deepEqual(v.target,clean);
  assert.equal(v.sizes.length,2);
  for(const [w,h,cw,ch,fits] of v.sizes){
    assert(w>=cw&&cw>500&&ch>255&&ch<h);
    one(fits);
  }
  assert.deepEqual(v.pointer,[1037,583]);
  assert.deepEqual(v.scrolled,[1280,720]);
  const [down,up,right,rightUp,move,drag,wheel,middle,middleUp]=v.events;
  assert(down>=2&&down===up&&right===rightUp&&right>0&&move&&drag&&wheel>=2&&middle===middleUp&&middle);
  assert(v.events[17]&&v.events[18]);
  // Index 9..12 hold down, up, modifier changes and the final modifier mask.
  assert.deepEqual(v.editing.slice(9,13),[5,5,2,0]);
  assert.deepEqual(v.modifiers,[8,2,4,1]);
  assert(v.command[9]===v.command[10]&&v.command[12]===0&&v.command[15]===1);
  assert.deepEqual(v.burst,[48,48,48]);
  assert.equal(v.textDirections,2);
  assert.deepEqual(v.transferred,batch);
  assert.deepEqual(v.filePickerFixtures,batch);
  assert.deepEqual(v.pasted,[3,3]);
  assert.deepEqual(v.actions,['pasted','copied','pasted','copied','filesPasted','local','filesCopied',
    'exists','exists','cancelled','sent','received','copied','pasted']);
  assert.deepEqual([v.disconnected,v.closed],i===0?[1,0]:[0,1]);
  if(!i){
    assert.equal(v.ended.length,1);
    const [n,frames,workers,helpers,slots]=v.ended[0];
    assert.equal(n,1);
    assert(frames>0&&workers===0&&helpers===0&&slots===0);
  }else assert.deepEqual(v.ended,[]);
}
function verify({version,base,sessions,transfer:t,local,isolated}){
  assert.equal(version,90);
  assert.equal(base,'e396316c9e52e73a335ba364c394a2f5890d050b');
  assert.equal(sessions.length,2);
  sessions.forEach(session);
  one(t.stale,t.corrupt,t.partialRemoved,t.local);
  assert.equal(t.exit,0);
  assert.deepEqual(t.target,clean);
  assert.deepEqual(t.edges,[[1048576,1],[67108864,67108864,1]]);
  assert.deepEqual(t.batch,batch);
  // Corrupt checksum is checked above. Only cancellation and duplicate
  // counts are numeric on the source test's summary line.
  assert.deepEqual(t.faults,[3,2]);
  one(local.packet);
  assert.equal(local.receiver,57);
  assert.deepEqual(local.formats,[12,1]);
  assert.deepEqual(local.prompt,[[1,1,1],[1,1,1]]);
  assert.deepEqual(local.promptEnded,[[1,0,0,0,0],[2,0,0,0,0]]);
  assert.deepEqual(local.refresh,[1,2]);
  assert.equal(local.viewEnded.length,8);
  local.viewEnded.forEach(([count,frames,w,h,s],i)=>{
    assert.equal(count,i%7+1);
    assert(frames>0&&w===0&&h===0&&s===0);
  });
  const [opened,ended,peak,changes,visits,ssh,listings,...after]=local.tabs;
  assert.deepEqual([opened,ended,peak,changes,visits,ssh],[7,7,5,36,12,1]);
  assert(listings>=12);
  assert.deepEqual(after,[0,0,0,0,1,1,1]);
  assert.deepEqual(local.buildRemoved,[1,1,1,1]);
  assert.deepEqual([isolated.privateWindowsDataObject,isolated.privateMacPasteboard,isolated.systemClipboardWriteTest,
    isolated.selectionDialogsSimulated,isolated.authenticationCleared,isolated.localBuildCleaned],
    [true,true,false,true,true,true]);
  assert.deepEqual(isolated.remoteRechecked,[191,13]);
}
verify(data);
for(const damage of [
  d=>{d.sessions[0].burst[1]--;},
  d=>{d.sessions[1].pasted[0]--;},
  d=>{d.sessions[1].windowsRevisionKept=0;},
  d=>{d.transfer.partialRemoved=0;},
  d=>{d.isolated.systemClipboardWriteTest=true;},
  d=>{d.sessions[1].closed=0;}
]){
  const clone=structuredClone(data);
  damage(clone);
  assert.throws(()=>verify(clone),assert.AssertionError);
}
console.log('control=2 clipboard=both filePastes=3+3 edgeMiB=64+64 view=8 rejectedMutations=6');
