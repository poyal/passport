param([string]$Work)
$ErrorActionPreference='Stop'
Add-Type -Namespace PassportTune -Name Window -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern System.IntPtr GetForegroundWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern uint GetWindowThreadProcessId(System.IntPtr hwnd, out uint processId);
'@
$targetFile=Join-Path $Work 'target.pid'
$log=Join-Path $Work 'foreground.jsonl'
$previous=''
while (!(Test-Path -LiteralPath (Join-Path $Work 'stop-observer'))) {
  if ([IO.File]::Exists($targetFile)) {
    $value=[IO.File]::ReadAllText($targetFile).Trim()
    if ($value -match '^\d+$') {
      [uint32]$frontPid=0
      [void][PassportTune.Window]::GetWindowThreadProcessId([PassportTune.Window]::GetForegroundWindow(),[ref]$frontPid)
      $front=([int]$value -eq $frontPid)
      $state="$value-$front"
      if($state -ne $previous) {
        $line=@{at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();pid=[int]$value;front=$front}|ConvertTo-Json -Compress
        [IO.File]::AppendAllText($log,$line+[char]10)
        $previous=$state
      }
    }
  }
  Start-Sleep -Milliseconds 150
}

