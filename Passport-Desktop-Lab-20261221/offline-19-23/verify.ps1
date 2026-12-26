# Run in a new pwsh process, with an isolated scratch directory and local verified archives.
param([Parameter(Mandatory)][string]$Scratch,[string]$Node='node',[switch]$Replay)
$ErrorActionPreference='Stop'
$work=(Resolve-Path -LiteralPath $Scratch).Path
$env:TEMP=$work
$env:TMP=$work
$env:NODE_COMPILE_CACHE=Join-Path $work 'node-cache'
$tar=Join-Path $work 'freerdp-3.35.0.tar.xz'
$hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $tar).Hash
if($hash -ne '67FCD6A45D752FCCFECDF098089ADA262B448FD3BCEDE7DA9D38219CF3F72313'){throw 'Unexpected FreeRDP source'}
if(!(Test-Path -LiteralPath (Join-Path $work 'freerdp-3.35.0'))){
    & "$env:SystemRoot\System32\tar.exe" -xf $tar -C $work
    if($LASTEXITCODE){throw 'Archive failed'}
}
if(!(Test-Path -LiteralPath (Join-Path $work 'package'))){
    & "$PSScriptRoot/unpack.ps1" -Scratch $work
}
function Invoke-NodeCheck([string]$program,[string[]]$inputs){
    $result=& $Node (Join-Path $PSScriptRoot $program) @inputs
    if($LASTEXITCODE){throw "$program failed"}
    ($result -join [Environment]::NewLine)|ConvertFrom-Json
}
$auth=& "$PSScriptRoot/auth.ps1" |ConvertFrom-Json
$guard=& "$PSScriptRoot/guarded.ps1"
Add-Type -TypeDefinition ($guard.Replace('DisplayProbe','BuildCheck'))
$disp=& "$PSScriptRoot/display.ps1" -Scratch $work
$display=$disp[-1] |ConvertFrom-Json
$broker=Invoke-NodeCheck 'check.cjs'
$file=Join-Path $work 'media.json'
if(!$Replay){
    $measured=Invoke-NodeCheck 'media.cjs'
    $measured | ConvertTo-Json -Depth 8 | Set-Content -Encoding utf8 -LiteralPath $file
}
$media=Get-Content -Raw -LiteralPath $file|ConvertFrom-Json
if($media.runs.Count -ne 3 -or $media.noVNC.complete -ne 30 -or !$media.noVNC.type33.closed){throw 'Unverified browser result'}
foreach($r in $media.runs){
    if(!$r.ordered -or !$r.gated -or !$r.resumed -or $r.errors.Count -or $r.count -ne $r.chunks){throw 'Invalid media result'}
}
$feedback=Invoke-NodeCheck 'adaptive.cjs' @($file)
$libs=@()
foreach($item in @(@('FreeRDP 3.35.0','freerdp-3.35.0.tar.xz','freerdp-3.35.0'),@('noVNC 1.7.0','novnc.tgz','package'))){
    $src=Join-Path $work $item[1]
    $files=Get-ChildItem -LiteralPath (Join-Path $work $item[2]) -File -Recurse -Force
    $libs+=[ordered]@{name=$item[0];archiveBytes=(Get-Item -LiteralPath $src).Length;sha256=(Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash;fileCount=$files.Count;unpackedBytes=($files|Measure-Object -Property Length -Sum).Sum}
}
[ordered]@{fixture='local-only';node=(& $Node -v);browserRun=(Get-Item -LiteralPath $file).LastWriteTime.ToString('o');auth=$auth;display=$display;media=$media;adaptive=$feedback;broker=$broker;distributionSources=$libs}|ConvertTo-Json -Depth 10
