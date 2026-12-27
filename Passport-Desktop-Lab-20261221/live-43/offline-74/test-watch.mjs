// Windows synthetic RFB source only. Discard binary fixture output at the OS boundary.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {TrialHistory} from './app/history.ts';
import {chartOutcome} from './app/observe.mjs';
assert.equal(process.platform,'win32');
const script=fileURLToPath(new URL('./apple-feed.ps1',import.meta.url));
const shell=join(process.env.ProgramFiles,'PowerShell','7','pwsh.exe');
for(const count of [1,4]){
  const result=spawnSync(shell,['-NoProfile','-NonInteractive','-File',script,'-Fixture','-Frames',String(count)],{
    stdio:['ignore','ignore','pipe'],env:{...process.env,PASSPORT_LAB_STAGES:'1',POWERSHELL_TELEMETRY_OPTOUT:'1'},
    timeout:20000,windowsHide:true,encoding:'utf8'
  });
  assert.equal(result.status,0,'synthetic helper did not exit normally');
  const h=new TrialHistory(true);
  for(const line of result.stderr.split(/\r?\n/))h.line(line,'helper');
  assert.equal(h.rows.size,count);
  assert.equal(h.summary().invalid,0);
  const w=h.watch;
  assert(w&&w.reads===count&&w.deltas===count-1&&w.enables===0&&w.tickles===0);
  assert.equal(w.firstMs===-1,count===1);
  const chart={valid:true,summary:{all:{total:48,confirmed:48,shown:0}}};
  const outcome=chartOutcome(chart,h.rows.size);
  assert.equal(outcome,count===1?'initial-only':'incomplete');
  console.log('fixture='+count+' deltas='+w.deltas+' outcome='+outcome);
}
