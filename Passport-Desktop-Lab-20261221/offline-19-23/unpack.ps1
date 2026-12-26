param([Parameter(Mandatory)][string]$Scratch)
$ErrorActionPreference='Stop'
$dir=(Resolve-Path -LiteralPath $Scratch).Path
$tar="$env:SystemRoot\System32\tar.exe"
$archive=Join-Path $dir 'novnc.tgz'
$sha=[Convert]::ToBase64String([Security.Cryptography.SHA512]::HashData([IO.File]::ReadAllBytes($archive)))
if($sha -cne 'ucEJOx4T2avIRCleodk7YobZj5O2Ga2AeLfQ69A/yjG9HHba2+PDgwSkN3FttrmG+70ZGx21sElNFouK13RzyA=='){throw 'Invalid noVNC archive'}
$files=& $tar -tf $archive
if($LASTEXITCODE -or ($files|Where-Object {$_ -notmatch '^package/' -or $_ -match '(\.\.|[:\\])'})){throw 'Unexpected path'}
$items=& $tar -tvf $archive
if($LASTEXITCODE -or ($items|Where-Object {$_ -notmatch '^[-d]'})){throw 'Unexpected entry'}
if(Test-Path -LiteralPath (Join-Path $dir 'package')){throw 'Use empty work folder'}
& $tar -xf $archive -C $dir
if($LASTEXITCODE){throw 'Extraction failed'}
