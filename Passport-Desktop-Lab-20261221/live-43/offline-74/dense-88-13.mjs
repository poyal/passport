// Offline, numeric only. Run separately for the diagnostic and timing builds.
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const [d]=JSON.parse(await readFile(new URL('./live-88-13.json',import.meta.url),'utf8'));
export const dense=d.shapeRows.flatMap(([f,s],i)=>f&&!s?
  [[...d.pathRows[i].slice(0,2),d.detailRows[i][0],d.detailRows[i][3]]]:[]);
assert.equal(dense.length,430);
if(import.meta.main){
  for(const key of ['denseLeft','denseUp']){
    const result=spawnSync(resolve(process.argv[2]),[key,'8813'],{
      input:dense.map(a=>a.join(' ')).join('\n')+'\n',encoding:'utf8',
      timeout:180000,windowsHide:true,maxBuffer:2**20,env:{SystemRoot:process.env.SystemRoot}
    });
    if(result.error)throw result.error;
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stderr,'');process.stdout.write(result.stdout);
  }
}
