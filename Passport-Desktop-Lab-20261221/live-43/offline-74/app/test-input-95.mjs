// The same coordinate conversion and small RFB allowlist as the preload.
// Exhaust every on-screen pixel at 1:1. Probe letterboxes, fractional zoom,
// drags and modifier handling separately. No system input is generated.
import {build} from 'esbuild';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {root} from './test-fixture-93.mjs';
await build({entryPoints:['stream/control-90.ts'],bundle:true,format:'esm',platform:'node',
  outfile:join(root,'stream/input-check-95.mjs')});
const {point,buttonMask,validInput,keysym,release,command}=await import('./input-check-95.mjs');
let pixels=0,scaled=0;
const native={left:0,top:0,width:2560,height:1440};
for(let y=0;y<1440;y++)for(let x=0;x<2560;x++){
  if(point(native,x,y)!==y*65536+x)throw Error('pixel');
  pixels++;
}
const sizes=[[760,333],[844,527],[1024,782],[1220,740],[2560,1440],[3840,2160],[5120,2880],
  [207.3,96.6],[1387,651],[909,1630],[1440,2560],[590.125,770.75],[2,1]];
for(const [width,height] of sizes){
  const r={width,height,left:-53.375,top:7.125};
  const ratio=Math.min(width/2560,height/1440);
  const l=r.left+(width-2560*ratio)/2,t=r.top+(height-1440*ratio)/2;
  for(const [dx,dy] of [[-0.1,720],[2560.1,720],[1280,-0.1],[1280,1440.1]]){
    assert.equal(point(r,l+ratio*dx,t+ratio*dy),undefined);
    const where=point(r,l+ratio*dx,t+ratio*dy,true);
    assert.equal(where,Math.max(0,Math.min(2559,Math.round(dx)))+65536*Math.max(0,Math.min(1439,Math.round(dy))));
  }
  for(let i=0;i<8192;i++){
    const px=(i*2311)%2560,py=(i*1429)%1440;
    const p=point(r,l+(px+.125)*ratio,t+(py+.125)*ratio);
    assert.equal(p,py*65536+px);assert(validInput([-1,p,buttonMask(i%8)]));scaled++;
  }
}
for(const bad of [NaN,Infinity,-Infinity]){
  assert.equal(point(native,bad,6),undefined);
  assert.equal(point(native,80,bad,true),undefined);
}
for(const width of [0,-1,NaN])assert.equal(point({...native,width},1,2),undefined);
assert.deepEqual([...Array(8).keys()].map(buttonMask),[0,1,4,5,2,3,6,7]);
for(let mask=-1;mask<256;mask++)assert.equal(validInput([-1,1439*65536+2559,mask]),mask>=0&&mask<24);
for(const value of [null,{},[],[0,0,0],[-1,2560,0],[-1,1440*65536,0],[-1,-1,0],
  [-3,1,0],[-2,command,2],[-2,NaN,1],[-2,0x1f600,1],[-2,0,0],[-2,32.5,1],[-2,32,1,0]])
  assert(!validInput(value));
for(const code of ['ShiftRight','ControlRight','ArrowUp','Home','End','Backspace','NumpadEnter',
    'PageDown','Delete','MetaLeft','AltRight','F1','F12','Escape']){
  const k=keysym(code,'');assert(validInput([-2,k,1])&&validInput([-2,k,0]));
}
assert(validInput(release()));assert.equal(keysym('KeyT','ㅅ'),116);
assert.equal(keysym('KeyT','ㅅ',true),84);assert.equal(keysym('F13','F13'),0);
assert.equal(keysym('constructor','Unidentified'),0);
console.log('inputReport='+JSON.stringify({pixels,scaled,layouts:sizes.length,masks:257}));
