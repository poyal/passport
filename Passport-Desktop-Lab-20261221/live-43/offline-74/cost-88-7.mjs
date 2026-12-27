import {make,pack} from '../offline-63/patterns.mjs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const w=5120,h=2880,keep=w/8*9;
const bits='00'.repeat(keep)+('0100000000'+'00'.repeat(8)).repeat((w*h/64-keep)/9);
const sparse=Buffer.concat([Buffer.from([1,0,0]),pack(bits+'011011010111011001110011')]);
const frame=b=>{
  const head=Buffer.alloc(4);head.writeUInt32LE(b.length);return [head,b];
};
const input=Buffer.concat([make('mixed',w,h,886),make('texture',w,h,886),sparse].flatMap(frame));
const mode=process.argv.includes('--fast')?'--profile-fast':'--profile';
const p=spawnSync(process.argv[2],[mode],{input,windowsHide:true,timeout:30000});
if(p.error)throw p.error;
assert.equal(p.status,0,String(p.stderr));
process.stdout.write(p.stdout);
