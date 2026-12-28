import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {phase} from '../offline-61/replay.mjs';
import {targetBytes} from './app/sized-89-3.mjs';
import {collectHandoff} from './app/handoff-89.mjs';
const read=async file=>JSON.parse(await readFile(new URL(file,import.meta.url)));
for(const mode of ['pipe','slot']){
  const d=await read(mode+'-88-24.json');
  const selected=new Set(),bounds=[];
  for(const r of d.rows.filter(r=>phase(r.id)==='sustained')){
    const {count}=r.batch;
    // Four bytes for count, 24 bytes per rectangle. All of these updates
    // contain exactly one MVS rectangle and no Raw body.
    for(let i=r.credit[0]-count;i<r.credit[0];i++){
      const [f,,p,q,raw]=d.shapeRows[i];
      assert(f+p===1&&q+raw===0&&!selected.has(i));
      selected.add(i);
    }
    const group=r.pressure.mvsBytes+28*count;
    assert(group<1048576&&group>28*count);
    bounds.push(group);
  }
  assert.equal(bounds.length,12);
  console.log(mode,selected.size,Math.max(...bounds));
}
const runs=await read('sized-89-3.json'),extra=await read('close-89-3.json');
const {cancel,preview,sizes,check}=extra;
assert.deepEqual(cancel.map(c=>c.mode),['one','two','serial']);
for(const c of cancel){
  assert(c.order===44&&c.before>=6&&c.before<=c.last&&c.last<233);
  assert(c.checked>0&&c.checked<=c.last&&c.delivered>0);
  assert(c.closeMs>=0&&c.closeMs<7000&&c.ended===1);
  assert.deepEqual([c.maps,c.helpers,c.workers],[0,0,0]);
}
assert.deepEqual(preview,{live:false,delivered:72,ended:1,helpers:0,alive:0});
assert.equal(sizes.length,72);assert(sizes.every(v=>Number.isSafeInteger(v)&&v>=4&&v<1048576));
assert.deepEqual(check.hashes,runs[0].hashes);
assert.equal(check.inputs,233);
assert.deepEqual([check.maps,check.alive,check.ended],[0,0,1]);
assert.deepEqual(check.sizes.slice(0,5),targetBytes(await read('slot-88-24.json')));
// A second outstanding write is allowed only with depth two. The previous
// write is still unfinished when the new message arrives in this example.
const two=[[1,10,11,20,15,16,90,18],[2,21,22,28,24,29,95,88]];
const summary=n=>({last:n,evicted:0,first:1,retained:n,invalid:0,late:0,
  all:{serials:n,submitted:n,presented:0,mvsUs:0,writeUs:0,missing:0,incomplete:0,incompletePresent:0}});
const pair={rows:two,summary:summary(2)};
assert.throws(()=>collectHandoff().capture(pair,true),assert.AssertionError);
assert.equal(collectHandoff(2).capture(pair,true).last,2);
const three={rows:[...two,[3,30,31,40,34,39,101,97]],summary:summary(3)};
assert.throws(()=>collectHandoff(2).capture(three,true),assert.AssertionError);
assert.throws(()=>collectHandoff(3),assert.AssertionError);
console.log('closeMs',cancel.map(c=>c.closeMs),'preview',sizes.length,'repeat',check.inputs);
