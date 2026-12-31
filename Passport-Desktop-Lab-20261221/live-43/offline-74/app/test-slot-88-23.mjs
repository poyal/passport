// Invoke only inside the temporary Windows lab build. No screen data.
import assert from 'node:assert/strict';
import {realpath} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
import {join} from 'node:path';
const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const api=createRequire(import.meta.url)(join(root,'bin','slot.node'));
// The clipboard counter must be available in the manual build, but hidden
// tests never call it and do not inspect the user's clipboard.
assert.equal(typeof api.clipboardRevision,'function');
let rejected=0;
const bad=fn=>{assert.throws(fn);rejected++;};
const key=()=>randomBytes(16).toString('hex');
assert.equal(api.count(),0);
for(const name of ['',key()+'0','q'.repeat(32),null,0])bad(()=>api.create(name,4096));
for(const bytes of [0,-1,1.5,Infinity,NaN,5120*2880*4+1,4294967296,'4096'])bad(()=>api.create(key(),bytes));
bad(()=>api.close({}));
bad(()=>api.read({},1,1));
for(let i=0;i<32;i++){
  const name=key(),a=api.create(name,4096),b=api.create(key(),4096);
  try{
    bad(()=>api.create(name,4096));
    assert.equal(api.count(),2);
    for(const [id,size] of [[0,0],[1,0],[1,4096],[1,4097],[-1,1],[1,-1],[1.2,2],[4294967296,0]])
      bad(()=>api.read(a,id,size));
    api.close(a);api.close(a);
    assert.equal(api.count(),1);
    bad(()=>api.read(a,1,4096));
    const again=api.create(name,4096);
    api.close(again);
  }finally{
    api.close(a);api.close(b);
  }
  assert.equal(api.count(),0);
}
console.log('slotRejected='+rejected+' cycles=32 active='+api.count());
