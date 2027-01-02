param([int]$RootProcess,[string]$OutputFile)
$ErrorActionPreference='Stop'
Add-Type -Name Awake -Namespace PassportLab -MemberDefinition '[System.Runtime.InteropServices.DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
[void][PassportLab.Awake]::SetThreadExecutionState([uint32]2147483651)
while (Get-Process -Id $RootProcess -ErrorAction SilentlyContinue) {
 $nodes=@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,WorkingSetSize,KernelModeTime,UserModeTime)
 $owned=@{}; $owned[$RootProcess]='app'
 for ($i=0;$i -lt 16;$i++) {
  $before=$owned.Count
  foreach($n in $nodes) {
   $id=[int]$n.ProcessId; $parent=[int]$n.ParentProcessId
   if($owned.ContainsKey($id) -or !$owned.ContainsKey($parent)){continue}
   $role=$owned[$parent]
   if($n.Name -match '^(ssh|cmd|bash|zsh|powershell|conhost|OpenConsole)\.exe$'){$role='terminal'}
   $owned[$id]=$role
  }
  if($before -eq $owned.Count){break}
 }
 $rows=@(foreach($n in $nodes){$id=[int]$n.ProcessId;if($owned.ContainsKey($id)){@{id=$id;role=$owned[$id];name=$n.Name;bytes=[long]$n.WorkingSetSize;cpuMs=([long]$n.KernelModeTime+[long]$n.UserModeTime)/10000}}})
 $line=@{at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();processes=$rows}|ConvertTo-Json -Compress -Depth 4
 [IO.File]::AppendAllText($OutputFile,$line+[char]10)
 Start-Sleep -Seconds 2
}
