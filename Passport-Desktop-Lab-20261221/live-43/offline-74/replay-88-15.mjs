// Numeric counts only. Per-input times exclude the synthetic baselines.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
export const [live]=JSON.parse(await readFile(new URL('./live-88-13.json',import.meta.url),'utf8'));
export const patches=live.pathRows.flatMap((p,i)=>{
  if(!p[5])return [];
  const d=live.detailRows[i];
  assert.equal(live.shapeRows[i][2],1);
  return [{id:i+1,counts:[p[5],p[7],d[0],d[3],p[6],p[11],d[6],d[7]]}];
});
assert.equal(patches.length,1621);
if(import.meta.main){
  const [binary,...modes]=process.argv.slice(2);
  assert(modes.length>0);
  for(const mode of modes){
    assert(/^[pq][0-3][ab]$/.test(mode));
    console.log('begin='+mode);
    const job=spawnSync(resolve(binary),[mode,'8815'],{
      input:patches.map(p=>p.counts.join(' ')).join('\n')+'\n',
      encoding:'utf8',windowsHide:true,maxBuffer:2**20,timeout:360000,
      env:{SystemRoot:process.env.SystemRoot}
    });
    if(job.error)throw job.error;
    assert.equal(job.status,0,job.stderr);
    assert.equal(job.stderr,'');process.stdout.write(job.stdout);
  }
}
