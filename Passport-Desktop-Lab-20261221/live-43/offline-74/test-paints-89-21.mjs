// Exercise the isolated renderer callback with numeric display events. The
// stub supplies a blank marker strip. It does not access a display or a host.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {observe} from './app/observe.mjs';
import {paintCheckpoints} from './app/checkpoint-89.mjs';

const mask=Buffer.alloc(7680).toString('base64');
const originalNow=Date.now;
const data=new Uint8ClampedArray(1024*11*4);
const canvas={width:2560,height:1440,dataset:{},getContext:()=>({getImageData:()=>({data})})};
let update;
function paint(serial,ms){
  Object.assign(canvas.dataset,{frame:String(serial),posted:String(Date.now()-ms)});
  update();
}
function start(segmented=true){
  observe({mask,segmented});
  assert.equal(typeof window.takePassportPaints,segmented?'function':'undefined');
}
function stop(){
  const result=window.finishPassportChart();
  assert(!update&&!window.finishPassportChart&&!window.takePassportPaints&&!window.passportLabProgress);
  return result;
}
try{
  globalThis.window={};
  globalThis.document={querySelector:()=>canvas};
  globalThis.MutationObserver=class{
    constructor(fn){update=fn;}
    observe(){}
    disconnect(){update=null;}
  };
  Date.now=()=>100000;
  for(const run of [1,3]){
    const file=new URL('./live-89-21-'+run+'.json',import.meta.url);
    const {history,canvasRows}=JSON.parse(readFileSync(file));
    assert.equal(canvasRows.omitted,0);
    const rows=canvasRows.paints;
    start();
    const accept=paintCheckpoints();
    assert.deepEqual(accept(window.takePassportPaints()),[]);
    let count=0;
    for(let i=0;i<120;i++){
      const expected=rows.map(([serial,ms])=>[i*history.last+serial,ms]);
      for(const [serial,ms] of expected)paint(serial,ms);
      const final=i===119;
      const chunk=final?stop():window.takePassportPaints();
      const actual=accept(chunk,final);
      assert.deepEqual(actual,expected);
      count+=actual.length;
      if(i===14||final)console.log('trial',run,'cycles',i+1,'verified',count);
    }
    assert.throws(()=>accept({sequence:122,omitted:0,paints:[]}),assert.AssertionError);
  }
  // Lost reply, duplicate read, out-of-order event, invalid delay and overflow.
  start();
  const accept=paintCheckpoints();
  paint(4,8);
  const first=window.takePassportPaints();
  paint(7,2);
  const next=window.takePassportPaints();
  assert.throws(()=>accept(next),/missing or repeated/);
  assert.deepEqual(accept(first),[[4,8]]);
  assert.throws(()=>accept(first),/missing or repeated/);
  for(const paints of [[[4,9]],[[5,-1]],[[5,1],[5,2]],[[5,0,1]]]){
    assert.throws(()=>accept({...next,paints}),assert.AssertionError);
  }
  assert.deepEqual(accept(next),[[7,2]]);
  for(let i=8;i<=8200;i++)paint(i,1);
  const overflow=window.takePassportPaints();
  assert.equal(overflow.paints.length,8192);
  assert.equal(overflow.omitted,1);
  assert.throws(()=>accept(overflow),/incomplete/);
  assert.equal(stop().omitted,1);
  start(false);
  paint(1,2);
  const single=stop();
  assert.deepEqual(single.paints,[[1,2]]);
  assert.equal(single.omitted,0);
  assert(!('sequence' in single));
  console.log('paint checkpoints ok');
}finally{
  Date.now=originalNow;
  delete globalThis.window;delete globalThis.document;delete globalThis.MutationObserver;
}
