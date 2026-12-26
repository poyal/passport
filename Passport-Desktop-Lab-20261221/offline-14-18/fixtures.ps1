param([Parameter(Mandatory=$true)][string]$NodePath)
$ErrorActionPreference='Stop'
$node=(Get-Command $NodePath -CommandType Application).Source
$pwsh=(Get-Process -Id $PID).Path
if ((Get-Item -LiteralPath $PSScriptRoot -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected path'}
$dir=Join-Path $PSScriptRoot ('fixture-'+[guid]::NewGuid().ToString('N'))
$created=(New-Item -ItemType Directory -Path $dir).FullName
$oldTmp=$env:TMP; $oldTemp=$env:TEMP
$env:TMP=$created;$env:TEMP=$created
Push-Location -LiteralPath $dir
try{
 $old=@(& $pwsh -NoLogo -NoProfile -NonInteractive -File (Join-Path $PSScriptRoot '../client-checks/Fixture.ps1'))
 if ($LASTEXITCODE -or 'noNetwork=true' -notin $old -or 'syntheticAuthRoundTrips=5' -notin $old) {throw 'round trips'}
 $log=@(& $pwsh -NoLogo -NoProfile -NonInteractive -File (Join-Path $PSScriptRoot 'auth.ps1'))
 if($LASTEXITCODE){throw 'auth cases'}
 $cases=@($log|Where-Object {$_ -match '^case=[a-z-]+ result=[a-z_0-9]+ screen=0$'})
 if($cases.Count -ne 13){throw 'missing cases'}
 $result=& $node (Join-Path $PSScriptRoot '../client-checks/lifecycle.cjs')
 if($LASTEXITCODE){throw 'lifecycle'}
 $life=$result|ConvertFrom-Json
 if($life.exited -ne $life.spawned -or $life.sockets -or $life.slots){throw 'residual resources'}
 $out=[ordered]@{authOriginal=$old;authResponses=$cases;worker=$life}
 $out|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $PSScriptRoot 'fixtures.json') -Encoding utf8NoBOM
 Write-Output "Auth responses $($cases.Count), workers $($life.exited), sockets $($life.sockets)"
}finally{
 Pop-Location
 $env:TMP=$oldTmp;$env:TEMP=$oldTemp
 if((Resolve-Path -LiteralPath $created).Path -ne $dir -or (Split-Path $created -Parent) -ne $PSScriptRoot){throw 'Unexpected work directory'}
 if((Get-Item -LiteralPath $created -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link'}
 if(@(Get-ChildItem -LiteralPath $created -Force -Recurse|Where-Object {$_.Attributes -band [IO.FileAttributes]::ReparsePoint}).Count){throw 'Unexpected link'}
 Remove-Item -LiteralPath $created -Recurse -Force
}
