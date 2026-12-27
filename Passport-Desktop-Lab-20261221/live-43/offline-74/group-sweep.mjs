import {make,pack} from '../offline-63/patterns.mjs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

// Read the first tile from above and make the remainder white.
function fromAbove(n){
  let tags='0'+'0100'+'00011111';
  for(let v=n-1-17;;v>>>=7){
    tags+=((v&127)|(v>=128?128:0)).toString(2).padStart(8,'0');
    if(v<128)break;
  }
  const header=pack(tags+'01101101'),prefix=Buffer.from([0,15,25,0,0,0]);
  prefix.writeUIntBE(6+header.length,3,3);
  return Buffer.concat([prefix,header,Buffer.from([109])]);
}
const word=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
const chunks=[];
for(const side of [1,2,4,8]){
  const w=3456/side,h=2560/side;
  chunks.push(word(w),word(h));
  for(const b of [make('mixed',w,h,747),make('repeat',w,h,746),make('partial',w,h,746),fromAbove(w*h/64)]){
    chunks.push(word(b.length),b);
  }
}
const proc=spawnSync(process.argv[2],['--groups'],{input:Buffer.concat(chunks),windowsHide:true,timeout:120000});
if(proc.error)throw proc.error;
process.stdout.write(proc.stdout);
assert.equal(proc.status,0,String(proc.stderr));
