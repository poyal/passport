import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {schedule} from './tab-89-13.mjs';

export function checkProfile(order,data){
  const {items}=schedule(order,true);
  assert.equal(data.length,items.length);
  for(const [i,r] of data.entries()){
    assert.equal(r.length,15);
    assert(r.every(x=>Number.isSafeInteger(x)&&x>=0));
    assert.deepEqual(r.slice(0,3),[i+1,items[i].kind,items[i].n]);
    assert(r[3]>0&&r[4]+r[5]+r[6]+r[9]+r[10]<=r[3]);
    assert(r[8]<=r[7]&&r[12]<=r[11]);
  }
}
if(import.meta.main){
  const [exe,mode]=process.argv.slice(2);
  assert(!mode||mode==='--fast');
  assert.match(exe,/[/\\]build[/\\]toolchains[/\\]continuous89-[a-f0-9]{10}[/\\]phase-89-15\.exe$/);
  for(const order of [1,2,3,4]){
    const {items}=schedule(order,true);
    const input=items.length+'\n'+items.map(r=>[r.kind,r.n,...r.spec].join(' ')).join('\n')+'\n';
    const run=spawnSync(exe,mode?[mode]:[],{input,timeout:90000,windowsHide:true,encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    const data=run.stdout.trim().split(/\r?\n/).map(s=>s.split(' ').map(Number));
    checkProfile(order,data);
    console.log(JSON.stringify(data));
  }
}
