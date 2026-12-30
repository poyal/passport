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
  $extended=$env:LAB_HANDLES -eq "1"
  $period=[int]$env:LAB_SAMPLE_PERIOD
  $width=if($extended){10}else{7}
  :collect for($n=0;$n -lt [int]$env:LAB_SAMPLE_LIMIT;$n++){
    $v=[long[]]::new($width)
    $v[0]=$clock.ElapsedMilliseconds
    for($j=0;$j -lt $procs.Count;$j++){
      $p=$procs[$j]
      $p.Refresh()
      if($p.HasExited){break collect}
      $k=1+2*[Math]::Min(2,$j)
      $v[$k]+=[long]$p.TotalProcessorTime.TotalMilliseconds
      $v[$k+1]+=[long]($p.PrivateMemorySize64/1024)
      if($extended){$v[7+[Math]::Min(2,$j)]+=$p.HandleCount}
    }
    [Console]::WriteLine(($v -join ","))
    if($end.Wait([int][Math]::Max(1L,[long]$period*($n+1)-$clock.ElapsedMilliseconds))){break}
  }
}finally{$inputPipe.Dispose();foreach($p in $procs){$p.Dispose()}}
`;
export async function startMonitor(app,dir,duration=0){
  assert([0,15,20,120,900,7200].includes(duration));
  const period=duration>=900?5000:1000;
  const limit=duration?Math.ceil((duration+30)*1000/period):80;
  const ids=await app.evaluate(({app})=>{
    const [s]=globalThis.desktopLabWorkers.values();
    return [s.child.pid,s.history.helperPid,...app.getAppMetrics().map(m=>m.pid)];
  });
  assert(ids.length>=4&&ids.length<=32&&new Set(ids).size===ids.length&&ids.every(x=>Number.isSafeInteger(x)&&x>0));
  const child=spawn(join(process.env.ProgramFiles,'PowerShell','7','pwsh.exe'),
    ['-NoProfile','-NonInteractive','-Command',sample],{windowsHide:true,timeout:limit*period+5000,
    env:{SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir,TRIAL_PIDS:ids.join(','),
      LAB_SAMPLE_PERIOD:String(period),LAB_SAMPLE_LIMIT:String(limit),LAB_HANDLES:duration?'1':'0',
      POWERSHELL_TELEMETRY_OPTOUT:'1'}});
  console.log('monitorPid='+child.pid+' receiverPid='+ids[0]+' helperPid='+ids[1]);
  let raw='',done;
  const rows=[];
  let fault=false;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',b=>{
    raw+=b;
    const lines=raw.split(/\r?\n/);
    raw=lines.pop();
    for(const s of lines){
      const row=s.split(',').map(Number);
      if(rows.length>=limit||row.length!==(duration?10:7)||
         !/^\d+(,\d+)+$/.test(s)||!row.every(n=>Number.isSafeInteger(n)&&n>=0))fault=true;
      else rows.push(row);
    }
    if(raw.length>300){fault=true;raw='';}
  });child.stderr.resume();child.stdin.on('error',()=>{});
  const finished=once(child,'close').catch(()=>[-1]);
  const finish=async()=>{
    child.stdin.end('stop\n');
    const [status]=await finished;
    assert(!raw&&!fault,'Invalid resource sample');
    if(!duration)console.log('resourceRows='+JSON.stringify(rows));
    console.log('monitorExit='+status);
    if(duration)assert.equal(status,0,'Monitor did not exit cleanly');
    return rows;
  };
  return {stop(){return done??=finish()},latest(){assert(!fault);return rows.at(-1)??null}};
}
