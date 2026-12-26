# PowerShell 7 on Windows. Only compile the live entry point, never start it.
param([string]$Node='node',[ValidateRange(1,10)][int]$Runs=1)
$ErrorActionPreference='Stop'
$pwsh=(Get-Command pwsh -CommandType Application | Select-Object -First 1).Source
$Node=(Get-Command $Node -CommandType Application | Select-Object -First 1).Source
function Invoke-OfflineScript([string[]]$Options){
    & $pwsh -NoProfile -NonInteractive -File @Options
    if($LASTEXITCODE -ne 0){throw "Offline check failed in $($Options[0])"}
}
Push-Location -LiteralPath (Join-Path $PSScriptRoot '..')
try{
    $local=@('--permission','--allow-fs-read=.')
    Invoke-OfflineScript @('./check.ps1')
    Invoke-OfflineScript @('./check-repeat.ps1','-Path','./pipeline.json')
    & $Node @local ./offline-60/observe.mjs --check
    if($LASTEXITCODE -ne 0){throw 'Archived replay failed'}
    $paint=Invoke-OfflineScript @('./offline-60/paint.ps1') | ConvertFrom-Json
    if($paint.Count -ne 6 -or @($paint | Where-Object {$_.verified -lt 1 -or $_.peak -gt 64 -or $_.deferMs -gt 16}).Count){throw 'Paint mismatch'}
    Write-Output 'paintCases=6'
    Invoke-OfflineScript @('./mac-frame.ps1','-CompileOnly','-Scope','Live','-Repeat','4','-MvsCompare',
        '-MatchedPush','-FastPixels','-FastMvs','-ReadAhead','-MeasureQueue','-MeasureStages','-ComparePipeline')
    Write-Output 'compileOnly=ok'
    foreach($flags in @(@('-Scope','Live'),@('-Scope','Tile','-MeasureQueue','-PushCompare','-Repeat','4'),
                        @('-Scope','Live','-MeasureQueue','-MvsCompare','-Repeat','4','-DecoderCheck'))){
        $failure=& $pwsh -NoProfile -NonInteractive -File ./mac-frame.ps1 -CompileOnly -MeasureStages @flags 2>&1
        if($LASTEXITCODE -eq 0 -or ($failure -join ' ') -notmatch 'Use -MeasureStages'){throw 'Expected flag rejection'}
    }
    Write-Output 'invalidFlags=3'
    for($i=0;$i -lt $Runs;$i++){
        $run=Invoke-OfflineScript @('./check.ps1','-Stages')
        $run | & $Node @local ./offline-61/replay.mjs --check
        if($LASTEXITCODE -ne 0){throw 'Stage replay failed'}
        $stats=($run | ConvertFrom-Json).reported | & $Node @local ./offline-61/replay.mjs --stdin | ConvertFrom-Json
        if($LASTEXITCODE -ne 0 -or $stats.all.count -ne 192 -or $stats.all.shown -ne 189){throw 'Report stream mismatch'}
    }
}finally{Pop-Location}
