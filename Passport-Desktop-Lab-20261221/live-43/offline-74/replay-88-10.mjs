// No sockets, recordings or intermediate packet files. The native runner
// receives only per-input counts and synthesizes the actual bytes in RAM.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';

export const [live]=JSON.parse(await readFile(new URL('./live-88-9.json',import.meta.url),'utf8'));
export const plan=live.pathRows.map((row,i)=>{
  const [a,b,c,d,e,g]=live.shapeRows[i];
  assert(a+c+d+e===1&&b<=a&&!g);
  assert.equal(row.length,12);
  const sample=[a?b?1:0:c?2:d?3:4,...row.slice(0,9),row[11]];
  assert(sample.every(v=>Number.isSafeInteger(v)&&v>=0));
  return sample;
});
assert.equal(plan.length,2141);
export function run(binary,mode,seed){
  assert(Number.isSafeInteger(seed)&&seed>0&&seed<=0xffffffff);
  const output=spawnSync(resolve(binary),[mode,String(seed)],{
    input:plan.map(a=>a.join(' ')).join('\n')+'\n',encoding:'utf8',
    windowsHide:true,timeout:540000,maxBuffer:2**22,env:{SystemRoot:process.env.SystemRoot}
  });
  if(output.error)throw output.error;
  assert.equal(output.status,0,output.stderr);
  assert.equal(output.stderr,'');
  return output.stdout.trim().split(/\r?\n/);
}
if(import.meta.main){
  const [, ,binary,mode,seed='8810']=process.argv;
  for(const line of run(binary,mode,Number(seed)))console.log(line);
}
