// One short-lived Windows sampler, restricted to the session's exact processes.
// Cumulative CPU milliseconds and current private KiB, grouped in stable order.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {join} from 'node:path';
const sample=`
$ErrorActionPreference="Stop"
$ids=$env:TRIAL_PIDS.Split(",")
$procs=@(foreach($n in $ids){[Diagnostics.Process]::GetProcessById([int]$n)})
$clock=[Diagnostics.Stopwatch]::StartNew()
$inputPipe=[IO.StreamReader]::new([Console]::OpenStandardInput())
$end=$inputPipe.ReadLineAsync()
try {
  :collect for($n=0;$n -lt 80;$n++){
    $v=[long[]]::new(7)
    $v[0]=$clock.ElapsedMilliseconds
    for($j=0;$j -lt $procs.Count;$j++){
      $p=$procs[$j]
      $p.Refresh()
      if($p.HasExited){break collect}
      $k=1+2*[Math]::Min(2,$j)
      $v[$k]+=[long]$p.TotalProcessorTime.TotalMilliseconds
      $v[$k+1]+=[long]($p.PrivateMemorySize64/1024)
    }
    [Console]::WriteLine(($v -join ","))
    if($end.Wait([int][Math]::Max(1L,1000L*($n+1)-$clock.ElapsedMilliseconds))){break}
  }
}finally{$inputPipe.Dispose();foreach($p in $procs){$p.Dispose()}}
`;
export async function startMonitor(app,dir){
  const ids=await app.evaluate(({app})=>{
    const [s]=globalThis.desktopLabWorkers.values();
    return [s.child.pid,s.history.helperPid,...app.getAppMetrics().map(m=>m.pid)];
  });
  assert(ids.length>=4&&ids.length<=32&&new Set(ids).size===ids.length&&ids.every(x=>Number.isSafeInteger(x)&&x>0));
  const child=spawn(join(process.env.ProgramFiles,'PowerShell','7','pwsh.exe'),
    ['-NoProfile','-NonInteractive','-Command',sample],{windowsHide:true,timeout:85000,
    env:{SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir,TRIAL_PIDS:ids.join(','),POWERSHELL_TELEMETRY_OPTOUT:'1'}});
  console.log('monitorPid='+child.pid+' receiverPid='+ids[0]+' helperPid='+ids[1]);
  let raw='',done;
  child.stdout.on('data',b=>raw+=b);child.stderr.resume();child.stdin.on('error',()=>{});
  const finished=once(child,'close').catch(()=>[-1]);
  const finish=async()=>{
    child.stdin.end('stop\n');
    const [status]=await finished;
    const rows=raw.trim().split(/\r?\n/).filter(Boolean).map(s=>s.split(',').map(Number));
    assert(rows.every(r=>r.length===7&&r.every(n=>Number.isSafeInteger(n)&&n>=0)));
    console.log('resourceRows='+JSON.stringify(rows));
    console.log('monitorExit='+status);
  };
  return {stop(){return done??=finish()}};
}
