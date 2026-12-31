// Collect only aggregate counters from this isolated Electron instance and
// its own live decoder processes. No process command lines or profile data.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
import path from 'node:path';
const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
export async function readProcesses(app){
  const {electron,native,helper,slots}=await app.evaluate(({app})=>({
    electron:app.getAppMetrics().map(it=>it.pid),
    native:[...globalThis.desktopLabWorkers.values()].map(it=>it.child.pid),
    helper:[...globalThis.desktopLabWorkers.values()].map(it=>it.history?.helperPid).filter(Boolean),
    slots:globalThis.desktopLabSlotCount()
  }));
  assert.equal(slots,native.length);
  const ids=[...electron,...native,...helper];
  assert(ids.length>0&&ids.length<64&&ids.every(pid=>Number.isSafeInteger(pid)&&pid>0));
  assert.equal(new Set(ids).size,ids.length);
  const command='$ErrorActionPreference="Stop";@(Get-Process -Id '+ids.join(',')+
    ' | Select-Object Id,HandleCount,PrivateMemorySize64,WorkingSet64) | ConvertTo-Json -Compress';
  const {stdout}=await promisify(execFile)(ps,['-NoProfile','-NonInteractive','-Command',command],
    {windowsHide:true,timeout:10000,maxBuffer:16384});
  const rows=[JSON.parse(stdout)].flat();
  assert.equal(rows.length,ids.length);
  function sum(group){
    const total={count:0,handles:0,private:0,working:0};
    for(const row of rows)if(group.includes(row.Id)){
      total.count++;
      total.handles+=row.HandleCount;
      total.private+=row.PrivateMemorySize64;
      total.working+=row.WorkingSet64;
    }
    assert.equal(total.count,group.length);
    for(const n of Object.values(total))assert(Number.isSafeInteger(n)&&n>=0);
    return total;
  }
  return {electron:sum(electron),native:sum(native),...(helper.length?{helper:sum(helper)}:{}),slots};
}
