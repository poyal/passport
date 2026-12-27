import {make,pack} from '../offline-63/patterns.mjs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const word=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
const data=[];
for(const [w,h] of [[1024,512],[1031,515]]){
  const n=Math.ceil(w/8)*Math.ceil(h/8),packets=[];
  const patch=code=>Buffer.concat([Buffer.from([1,0,0]),pack(code+'011011010111011001110011')]);
  const cache=patch('1100000000000000001'+'00'.repeat(n-1));
  const mixed=make('mixed',w,h,970);
  packets.push(mixed,patch('0100000000'.repeat(n)));
  for(let j=0;j<10;j++){
    const codes=Array.from({length:n},(_,k)=>(k+j)%9<2?'0100000000':'00');
    packets.push(patch(codes.join('')));
  }
  packets.push(patch('00'.repeat(n)),make('texture',w,h,258));
  for(let j=0;j<9;j++)packets.push(patch('0100000000'.repeat(n)));
  packets.push(cache);
  // Nonzero chroma and nontrivial AC must still use the complete tile.
  packets.push(make('repeat',w,h),make('partial',w,h),cache);
  const dc=make('dc',w,h,887);
  dc[1]=0;
  packets.push(dc,patch('010000000000'.repeat(n)),cache);
  for(const t of [1,5,14,15,16,31,60,62,63,64,255]){
    const b=Buffer.from(mixed);b[1]=t;
    packets.push(b,patch('0100000000'.repeat(n)));
  }
  packets.push(cache);
  data.push(word(w),word(h),word(packets.length),...packets.flatMap(b=>[word(b.length),b]));
}
const p=spawnSync(process.argv[2],['--single'],{input:Buffer.concat(data),windowsHide:true,timeout:45000});
if(p.error)throw p.error;
assert.equal(p.status,0,String(p.stderr));
process.stdout.write(p.stdout);
