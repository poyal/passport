param([Parameter(Mandatory)][string]$Scratch,[string]$Node='node')
$ErrorActionPreference='Stop'
$work=(Resolve-Path -LiteralPath $Scratch).Path
$folder=Join-Path $work 'deps'
$null=New-Item -ItemType Directory -Path $folder
$tar="$env:SystemRoot\System32\tar.exe"
foreach($d in (Get-Content -Raw "$PSScriptRoot/dependencies.json"|ConvertFrom-Json)){
    $file=Join-Path $work ([IO.Path]::GetFileName($d.basename))
    if((Get-FileHash -LiteralPath $file).Hash -ne $d.hash){throw 'Package integrity'}
    $pkg=@(& $tar -tf $file | Where-Object {$_ -match '^pkg-[a-z0-9_.-]+\.tar\.zst$'})
    if($pkg.Count -ne 1){throw 'Package contents'}
    & $tar -xf $file -C $work $pkg[0]
    if($LASTEXITCODE){throw 'Package extraction'}
    $src=Join-Path $work $pkg[0]
    $out=Join-Path $work ($pkg[0].Replace('.zst',''))
    & $Node -e "const fs=require('node:fs');fs.writeFileSync(process.argv[2],require('node:zlib').zstdDecompressSync(fs.readFileSync(process.argv[1])))" $src $out
    if($LASTEXITCODE){throw 'Zstd extraction'}
    $files=& $tar -tf $out
    if($LASTEXITCODE -or ($files|Where-Object {$_ -match '(^/|\.\.|[:\\])'})){throw 'Unexpected path'}
    $entries=& $tar -tvf $out
    if($LASTEXITCODE -or ($entries|Where-Object {$_ -notmatch '^[-d]'})){throw 'Unexpected entry'}
    & $tar -xf $out -C $folder
    if($LASTEXITCODE){throw 'Tar extraction'}
}
