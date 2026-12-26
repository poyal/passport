# Read only the active display mode, or separately render synthetic layers into
# an off-screen bitmap. Neither option captures the actual Mac desktop.
param([switch]$Pattern)
$ErrorActionPreference='Stop'
$ssh=Join-Path $env:SystemRoot 'System32/OpenSSH/ssh.exe'
$opts=@('-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','UpdateHostKeys=no',
    '-o','ForwardAgent=no','-o','ClearAllForwardings=yes','-o','ConnectTimeout=6',
    '-o','ConnectionAttempts=1','mac-mini-m4')
$OutputEncoding=[Text.UTF8Encoding]::new($false)
if($Pattern){
    $source=(Get-Content -LiteralPath "$PSScriptRoot/stimulus.py" -Raw -Encoding utf8).Replace('compare = False','compare = True')
    if(!$source.Contains('if "--audit" in sys.argv:') -or !$source.Contains('# INSERT_AUDIT_FOR_OFFSCREEN_ONLY')){throw 'Missing audit entry'}
    $source=$source.Replace('# INSERT_AUDIT_FOR_OFFSCREEN_ONLY',(Get-Content -LiteralPath "$PSScriptRoot/audit-source.py" -Raw))
    $source | & $ssh @opts '/usr/bin/python3 -IB - --audit'
    if($LASTEXITCODE){throw 'Pattern verification failed'}
    return
}
$mode=(Get-Content -LiteralPath "$PSScriptRoot/display-mode.py" -Raw) | & $ssh @opts '/usr/bin/python3 -IB -'
if($LASTEXITCODE){throw 'Display query failed'}
$info=$mode|ConvertFrom-Json
if($info.state -ne 'measured'){throw 'A unique active display was not found'}
[int]$w,[int]$h=$info.logical
[int]$pw,[int]$ph=$info.pixels
if($w -lt 1 -or $h -lt 1 -or $pw -gt 16384 -or $ph -gt 16384 -or $pw -lt $w -or $ph -lt $h -or $w*$ph -ne $pw*$h){throw 'Invalid geometry'}
[pscustomobject]@{Width=$w;Height=$h;PixelWidth=$pw;PixelHeight=$ph;Scale=$pw/$w}
