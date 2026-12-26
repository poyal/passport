# Use an isolated folder with the two public, pinned archives described in README.md.
param([Parameter(Mandatory)][string]$Scratch,[string]$Node='node',[switch]$ReplayMedia)
$ErrorActionPreference='Stop'
$work=(Resolve-Path -LiteralPath $Scratch).Path
$env:TMP=$work
$env:TEMP=$work
$env:NODE_COMPILE_CACHE=Join-Path $work 'node-cache'
$prev=Join-Path $PSScriptRoot '../offline-19-23'
if((Get-FileHash -LiteralPath "$work/novnc.tgz").Hash -ne '32689F18D6ABE96BC6530828A6BD0B9AE33BDA07C083A6575ED255B5A8F2E903'){throw 'Unexpected noVNC package'}
if($ReplayMedia){
    $media=(Get-Content -Raw -LiteralPath "$prev/measurements.json"|ConvertFrom-Json).media
    $media|ConvertTo-Json -Depth 8|Set-Content -LiteralPath "$work/media.json" -Encoding utf8
}
$baseline=(& "$prev/verify.ps1" -Node $Node -Scratch $work -Replay:$ReplayMedia)|ConvertFrom-Json
$gate=(& "$PSScriptRoot/gate.ps1" -Scratch $work)|ConvertFrom-Json
function Invoke-LabCase([string]$name,[string[]]$paramsList) {
    $out=& $Node "$PSScriptRoot/$name.cjs" @paramsList
    if($LASTEXITCODE){throw "$name failed"}
    ($out -join [Environment]::NewLine)|ConvertFrom-Json
}
$resize=Invoke-LabCase 'resize' @("$work/display.exe")
$safety=Invoke-LabCase 'safety'
$stress=Invoke-LabCase 'stress'
$apple=Invoke-LabCase 'apple-render' @((Get-Command pwsh).Source)
if(($apple.cases|Where-Object {$_.PSObject.Properties.Name -contains 'tile'})){throw 'Pixels must not be included'}
$report=[ordered]@{time=(Get-Date -Format o);scope='isolated';mediaReplayed=$ReplayMedia.IsPresent;baseline=$baseline;gate=$gate;resize=$resize;safety=$safety;stress=$stress;apple=$apple}
$report|ConvertTo-Json -Depth 14
