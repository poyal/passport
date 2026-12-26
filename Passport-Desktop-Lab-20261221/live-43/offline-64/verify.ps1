#Requires -Version 7.4
param([Parameter(Mandatory)][string]$DecoderRoot,[string]$Node='node',
      [ValidateRange(0,14400)][int]$SoakSeconds=300)
. "$PSScriptRoot/../offline-63/inputs.ps1"
$dir=Join-Path $PSScriptRoot ('build-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $dir
$opt+="--allow-fs-read=$PSScriptRoot"
$report=@{}
try{
    & "$PSScriptRoot/build.ps1" -OutputDirectory $dir | Out-Null
    foreach($flavor in 'check','scalar'){
        $json=& $Node @opt "$PSScriptRoot/vectors.mjs" $src | & "$dir/$flavor.exe"
        if($LASTEXITCODE -or !$json){throw "Differential check failed for $flavor"}
        $report[$flavor]=$json|ConvertFrom-Json
    }
    $options=@('-NoProfile','-NonInteractive','-File',"$PSScriptRoot/compare.ps1",'-DecoderRoot',$root,'-Node',$Node,'-Worker',"$dir/worker.exe")
    $bench=& pwsh @options
    if($LASTEXITCODE){throw 'Shared memory comparison failed'}
    $report.bench=$bench|ConvertFrom-Json -Depth 12
    if($SoakSeconds){
        $soak=& pwsh @options -SoakSeconds $SoakSeconds
        if($LASTEXITCODE){throw 'Soak failed'}
        $report.soak=$soak|ConvertFrom-Json
        $report.seconds=$SoakSeconds
    }
    $report|ConvertTo-Json -Depth 12 -Compress|& $Node --permission "--allow-fs-read=$PSScriptRoot" "$PSScriptRoot/replay.mjs" --stdin
    if($LASTEXITCODE){throw 'Missing or inconsistent counters'}
}finally{
    if((Get-Item -LiteralPath $dir).LinkType){throw 'Unexpected work link'}
    foreach($file in 'check.exe','scalar.exe','worker.exe','check.obj','scalar.obj','worker.obj'){
        $p=Join-Path $dir $file
        if(Test-Path -LiteralPath $p -PathType Leaf){Remove-Item -LiteralPath $p -Force}
    }
    [IO.Directory]::Delete($dir,$false)
}
