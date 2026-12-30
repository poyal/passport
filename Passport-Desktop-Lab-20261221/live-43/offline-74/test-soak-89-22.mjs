// Offline check. No SSH, Electron, user-input simulation or device pixels.
import assert from 'node:assert/strict';
import {TrialHistory} from './app/history.ts';
import {observe} from './app/observe.mjs';
import {checkpoints,paintCheckpoints} from './app/checkpoint-89.mjs';
import {guardGrowth,resourceStats,verifySettled} from './app/soak-89-22.mjs';

const measured=(i,m=300000,h=120)=>[i*5000,i*100,m,i*500,m,i*700,m,h,h,h];
const bad=fn=>assert.throws(fn,assert.AssertionError);
for(const minutes of [15,120]){
  const rows=Array.from({length:minutes*12},(_,i)=>measured(i));
  const elapsed=minutes*60000;
  assert.equal(resourceStats(rows,elapsed,5000).samples,minutes*12);
  guardGrowth(rows);
  bad(()=>resourceStats(rows.slice(0,-6),elapsed,5000));
  const copy=structuredClone(rows);
  copy[2][3]=0;
  bad(()=>resourceStats(copy,elapsed,5000));
  bad(()=>resourceStats([...rows.slice(0,2),...rows.slice(12)],elapsed,5000));
}
for(const fn of [i=>measured(i,300000+i*3000),i=>measured(i,300000,120+i*8)])
  bad(()=>guardGrowth(Array.from({length:80},(_,i)=>fn(i))));
bad(()=>guardGrowth([measured(0,1200000)]));
bad(()=>guardGrowth([measured(0,10000,7000)]));

// Model an inspector read that interrupts eviction before Map.delete.
// A checkpoint must run on the next event loop turn.
const ledger=new TrialHistory(true);
const add=n=>ledger.record(n,{begin:1,input:1,enterUs:1,lockedUs:1,admittedUs:1,doneUs:3,mvsUs:1,rawUs:0});
for(let n=1;n<=4096;n++)add(n);
const take=checkpoints();
take(ledger.summary());
const remove=ledger.rows.delete.bind(ledger.rows);
let snapshot;
ledger.rows.delete=n=>{
  snapshot=ledger.summary();
  return remove(n);
};
add(4097);
bad(()=>take(snapshot));
assert.equal(take(ledger.summary(),true).serials,1);
const hole=new TrialHistory(true);
hole.record(2,{input:0});hole.record(4098,{input:0});
bad(()=>checkpoints()(hole.summary(),true));

const strip=Buffer.alloc(7680);
strip[963]=strip[6716]=255;
let update,mark=0;
const canvas={width:2560,height:1440,isConnected:true,closest:()=>null,dataset:{},
  getContext:()=>({getImageData(x,y,w,h){
    const data=new Uint8ClampedArray(w*h*4);
    if(w===1024){
      const code=(165<<24)|(mark<<16)|((255-mark)<<8)|90;
      for(let j=0;j<32;j++)if(code>>>(31-j)&1)for(const d of [-5,0,5]){
        const p=((5+d)*1024+16+j*32+d)*4;
        data.fill(255,p,p+3);
      }
    }else{
      assert.equal(w,320);
      for(let i=0;i<strip.length;i++)if(strip[i])data.fill(255,i*4,i*4+3);
    }
    return {data};
  }})};
globalThis.window={};
globalThis.document={querySelector:()=>canvas};
globalThis.MutationObserver=class{constructor(f){update=f}observe(){}disconnect(){update=null}};
try{
  observe({mask:strip.toString('base64'),segmented:true,settle:true});
  let serial=0;
  const paint=paintCheckpoints();
  for(const id of [60,1,17,33,49,60]){
    mark=id;
    Object.assign(canvas.dataset,{frame:++serial,posted:Date.now(),received:Date.now()});
    update();
    if(serial>2)await new Promise(resolve=>setTimeout(resolve,620));
    const batch=window.takePassportPaints();
    assert.deepEqual(batch.marked,serial===1?[]:[serial]);
    assert.equal(paint(batch).length,1);
  }
  const end=window.finishPassportChart();
  assert.deepEqual(end.marked,[]);
  assert.equal(paint(end,true).length,0);
  assert.deepEqual(end.marks.map(m=>m.id),[1,17,33,49,60]);
  verifySettled(end.restored);
  bad(()=>verifySettled(end.restored.slice(1)));
  for(const i of [0,1,2,3,5]){
    const rows=structuredClone(end.restored);rows[1][i]+=400;
    bad(()=>verifySettled(rows));
  }
  assert(!update&&!window.takePassportPaints&&!window.finishPassportChart);
  // Window already painted the previous final mark. Wait for the next
  // confirmed source change even if the receiver misses the very first ID.
  canvas.dataset.frame='22680';
  assert.deepEqual(observe({inspectReset:true}),{id:60,serial:22680,visible:true});
  observe({mask:strip.toString('base64'),segmented:true,settle:true,boundary:true});
  assert.deepEqual(window.passportLabProgress(),{last:0,serial:22680,reset:true,visible:true});
  mark=0;
  assert.deepEqual(observe({inspectReset:true}),{id:0,serial:22680,visible:true});
  assert(window.passportLabProgress().reset);
  document.visibilityState='hidden';
  assert(!window.passportLabProgress().visible);
  assert.deepEqual(observe({inspectReset:true}),{id:-1,serial:22680,visible:false});
  document.visibilityState='visible';
  mark=13;
  assert(!window.passportLabProgress().visible);
  mark=2;canvas.dataset.frame='22681';update();
  const missed=window.finishPassportChart();
  assert.deepEqual(missed.marks.map(m=>m.id),[2]);
  assert.deepEqual(missed.marked,[22681]);
  mark=0;
  observe({mask:strip.toString('base64'),segmented:true,settle:true});
  assert(!window.passportLabProgress().visible);
  window.finishPassportChart();
}finally{delete globalThis.window;delete globalThis.document;delete globalThis.MutationObserver;}
console.log('resource limits, interval ordering, rollover and text recovery passed');
