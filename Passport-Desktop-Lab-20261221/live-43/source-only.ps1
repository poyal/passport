# SSH-only observation of the test chart. This never opens a VNC connection.
$ErrorActionPreference='Stop'
& "$PSScriptRoot/mac-frame.ps1" -Scope Live -Paired -CompileOnly
$geometry=& "$PSScriptRoot/check-mac.ps1"
if($geometry.Width -ne 2560 -or $geometry.Height -ne 1440 -or $geometry.Scale -ne 2){throw 'Chart does not match active mode'}
$chart=Get-Content -Raw -LiteralPath "$PSScriptRoot/stimulus.py" -Encoding utf8
$reader=Get-Content -Raw -LiteralPath "$PSScriptRoot/window-sample.py" -Encoding utf8
[DisplayProbe]::Paired=$true
[DisplayProbe]::Compare=$true
[DisplayProbe]::Stimulus=$chart.Replace('compare = False','compare = True').Replace('paired = False','paired = True').Replace('# INSERT_OWN_WINDOW_SAMPLER',$reader)
[DisplayProbe]::SshClient=Join-Path $env:SystemRoot 'System32/OpenSSH/ssh.exe'
[DisplayProbe]::VerifySource()
