// Emit a deterministic list of supported code points and pointer masks.
// PowerShell compares it with the native input encoder's complete list.
import {build} from 'esbuild';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const root=process.cwd();
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[0-9a-f]{8}$/);
await build({entryPoints:['stream/control-90.ts'],bundle:true,platform:'node',format:'esm',
  outfile:join(root,'stream/matrix-95.mjs')});
const {validInput}=await import('./matrix-95.mjs');
const keys=[],masks=[];
for(let k=0;k<65536;k++){
  const allowed=validInput([-2,k,1]);
  assert.equal(validInput([-2,k,0]),allowed);
  if(allowed)keys.push(k);
}
for(let n=0;n<256;n++)if(validInput([-1,2559+65536*1439,n]))masks.push(n);
assert.equal(keys.length,125);
assert.equal(masks.length,24);
console.log(keys.join(',')+'|'+masks.join(','));
