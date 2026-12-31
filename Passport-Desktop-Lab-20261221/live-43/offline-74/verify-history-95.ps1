#requires -Version 7.4
# Only saved numeric ledgers, parsers and deterministic local fixtures.
# Do not grant child processes, network or writes to the verifier.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$node=(Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if(!$node -or [int](& $node -p "process.versions.node.split('.')[0]") -lt 24){
    $node=Join-Path $env:APPDATA 'fnm/node-versions/v26.13.0/installation/node.exe'
}
if(!(Test-Path -LiteralPath $node -PathType Leaf)){throw 'Node.js 24 이상이 필요합니다.'}
$jobs=@'
verify
verify-live
verify-84
verify-bursts
verify-bursts --regions
verify-85
verify-86
test-stages
verify-stages
verify-86-2
verify-87
verify-live-87
verify-88
test-flow
verify-live-88
verify-88-3
test-credits
verify-live-88-4
verify-88-5
verify-live-88-6
verify-88-7
test-paths-88-8
verify-live-88-8
verify-live-88-9
verify-88-10
verify-live-88-11
test-detail-88-12
verify-88-12
verify-live-88-13
verify-dense-88-13
verify-live-88-14
verify-88-15
verify-88-16
verify-live-88-17
verify-88-18
verify-88-19
verify-88-20
test-parts-88-21
verify-88-21
verify-88-22
latency-88-23
verify-88-23
verify-86 --slot
test-stages-88-24
verify-88-24
verify-89
overlap-89
verify-89-1
verify-89-2
verify-89-2 --sized
verify-89-3
verify-86 --slot-long
verify-86 --idle
verify-89-5
verify-89-2 --fixed
verify-89-7
verify-89-5 --soak
verify-89-7 --blocks
verify-86 --background
verify-86 --blocks
verify-live-89-9
verify-89-10
verify-89-11
verify-89-12
verify-89-13
queue-89-14
verify-89-15
test-streams-89-16
verify-89-16
verify-89-17
verify-live-89-18
verify-89-19
test-lookahead-89-20
verify-89-20
verify-live-89-21
test-paints-89-21
test-soak-89-22
verify-89-22
test-markers-89-23
verify-89-24
test-sightings-89-25
verify-89-25
verify-89-26
verify-retry-89-26
verify-faults-89-27
verify-cadence-89-27
test-batch-89-27
verify-wall-89-27
verify-89-28
verify-manual-89-29
verify-control-90
verify-shell-91
verify-recovery-92
verify-89-10 --recorded
verify-89-13 --stress-only
verify-88-3 --detail
verify-89-7 --loaded
'@
$before=$env:NODE_DISABLE_COMPILE_CACHE
Push-Location -LiteralPath (Resolve-Path -LiteralPath "$PSScriptRoot/..").Path
try{
    $env:NODE_DISABLE_COMPILE_CACHE='1'
    $count=0
    foreach($job in $jobs.Split([char]10)){
        $items=$job.Trim().Split(' ')
        $path=Join-Path './offline-74' ($items[0]+'.mjs')
        if((Get-Item -LiteralPath $path).LinkType){throw 'linked script'}
        $params=@('--permission','--allow-fs-read=.',$path)
        if($items.Count -gt 1){$params+=$items[1]}
        $result=@(& $node @params)
        if($LASTEXITCODE -ne 0){throw "검산 실패 ($job)"}
        $count++
    }
    if($count -ne 97){throw '검산 항목 수 불일치'}
    Write-Host "historicalChecks=$count"
}finally{
    Pop-Location
    [Environment]::SetEnvironmentVariable('NODE_DISABLE_COMPILE_CACHE',$before)
}
