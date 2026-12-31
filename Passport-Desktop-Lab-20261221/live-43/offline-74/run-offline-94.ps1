#requires -Version 7.4
# Entry point for local tests. No live switches, remote alias, clipboard
# override, target address, password or unrecognized options are accepted.
[CmdletBinding()]
param([switch]$IncludeLarge,[switch]$IncludeLong,[string]$OfflinePython)
$ErrorActionPreference='Stop'
$entry=Join-Path $PSScriptRoot 'start-mac-preview.ps1'
$steps=[ordered]@{
    Local=@{}
    Link=@{CheckNetwork=$true}
    Tabs=@{CheckTabs=$true}
    Files=@{CheckOfflineFiles=$true;IncludeLarge=$IncludeLarge.IsPresent}
}
if($OfflinePython){$steps.Files.OfflinePython=$OfflinePython}
if($IncludeLong){
    $steps.Canvas=@{CheckCanvas=$true}
    $steps.TabMemory=@{CheckTabMemory=$true}
    $steps.TransferSoak=@{CheckTransferSoak=$true}
    if($OfflinePython){$steps.TransferSoak.OfflinePython=$OfflinePython}
    $steps.Lifetime=@{CheckLifetime=$true}
    $steps.Endurance=@{CheckEndurance=$true}
}
foreach($name in $steps.Keys){
    $settings=$steps[$name]
    Write-Host "offlineStart=$name"
    $timer=[Diagnostics.Stopwatch]::StartNew()
    & $entry @settings
    if($LASTEXITCODE){throw "격리 검사에 실패했습니다 ($name)"}
    Write-Host "offlinePassed=$name elapsedMs=$($timer.ElapsedMilliseconds)"
}
Write-Host "offlineComplete=$($steps.Count)"
