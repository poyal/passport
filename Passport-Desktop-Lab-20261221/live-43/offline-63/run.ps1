# Offline-only. PowerShell 7.4+ is needed for the native binary pipe.
# Use a verified, temporary decoder directory outside this source folder.
#Requires -Version 7.4
param([Parameter(Mandatory)][string]$DecoderRoot,[string]$Node='node',[switch]$SampleCpu,[switch]$Raw)
. "$PSScriptRoot/inputs.ps1"
$env:NODE_DISABLE_COMPILE_CACHE='1'
function Invoke-Lab63Node([string]$File){
    $value=& $Node @opt "$PSScriptRoot/$File" $src
    if($LASTEXITCODE -or !$value){throw "Failed $File"}
    $value|ConvertFrom-Json -Depth 12
}
$temp=Join-Path $PSScriptRoot ('work-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $temp
try{
    & "$PSScriptRoot/build-native.ps1" -OutputDirectory $temp | Out-Host
    $bench=Invoke-Lab63Node 'bench.mjs'
    $samples=$null
    if($SampleCpu){
        # Only the local synthetic profiler uses this flag. It never opens a server.
        $p=& $Node @opt --allow-inspector "$PSScriptRoot/bench.mjs" $src profile
        if($LASTEXITCODE){throw 'CPU sampling failed'}
        $samples=$p|ConvertFrom-Json
    }
    $tiles=Invoke-Lab63Node 'tiles.mjs'
    $native=& $Node @opt "$PSScriptRoot/tiles.mjs" $src emit | & "$temp/tiles63.exe"
    if($LASTEXITCODE -or $native.Count -ne 5){throw 'Native verification failed'}
    $pipe=& pwsh -NoProfile -NonInteractive -File "$PSScriptRoot/pipe.ps1" -DecoderRoot $root -Node $Node
    if($LASTEXITCODE){throw 'Pipe comparison failed'}
    $doc=@{bench=$bench;tiles=$tiles;native=@($native|ForEach-Object {$_|ConvertFrom-Json});pipe=($pipe|ConvertFrom-Json -Depth 12);samples=$samples}
    $text=$doc|ConvertTo-Json -Depth 12 -Compress
    $report=$text|& $Node --permission "--allow-fs-read=$PSScriptRoot" "$PSScriptRoot/replay.mjs" --stdin
    if($LASTEXITCODE){throw 'Results did not pass replay'}
    if($Raw){$text}else{$report}
}finally{
    if((Get-Item -LiteralPath $temp).LinkType){throw 'Unexpected trial link'}
    foreach($name in 'render.obj','tiles63.exe'){
        $path=Join-Path $temp $name
        if(Test-Path -LiteralPath $path -PathType Leaf){Remove-Item -LiteralPath $path -Force}
    }
    [IO.Directory]::Delete($temp,$false)
}
