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
for(const [frames,startup,retry,count,enables] of [[1,'',0,1,0],[4,'',1,4,0],
    [4,'Silent',0,1,1],[4,'Silent',1,4,2],[4,'Ignored',1,1,2]]){
  const result=spawnSync(shell,['-NoProfile','-NonInteractive','-File',script,'-Fixture','-Frames',String(frames),
    ...(startup?['-Startup',startup]:[])],{
    stdio:['ignore','ignore','pipe'],env:{...process.env,PASSPORT_LAB_RETRY:String(retry),PASSPORT_LAB_STAGES:'1',POWERSHELL_TELEMETRY_OPTOUT:'1'},
    timeout:20000,windowsHide:true,encoding:'utf8'
  });
  assert.equal(result.status,0,'synthetic helper did not exit normally');
  const h=new TrialHistory(true);
  for(const line of result.stderr.split(/\r?\n/))h.line(line,'helper');
  assert.equal(h.rows.size,count);
  assert.equal(h.summary().invalid,0);
  const w=h.watch;
  assert(w&&w.reads===count&&w.deltas===count-1&&w.enables===enables&&w.tickles===0);
  if(startup)assert(result.stderr.includes('recovery '+enables+' '+Number(count>1)));
  if(startup==='Ignored'){
    assert(result.stderr.includes('boundary 10'));
    assert.equal(h.reader.bytes,262194);
    assert.equal(h.reader.peak,131072);
    assert.equal(h.reader.buffered,0);
    assert(h.reader.pauses>0);
    console.log('boundary=10 bytes='+h.reader.bytes+' peak='+h.reader.peak+' pauses='+h.reader.pauses);
  }
  assert.equal(w.firstMs===-1,count===1);
  const chart={valid:true,summary:{all:{total:48,confirmed:48,shown:0}}};
  const outcome=chartOutcome(chart,h.rows.size);
  assert.equal(outcome,count===1?'initial-only':'incomplete');
  console.log('fixture='+frames+' startup='+(startup||'normal')+' retry='+retry+' enables='+enables+' deltas='+w.deltas+' outcome='+outcome);
}
