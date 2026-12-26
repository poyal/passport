# Separate build with the experimental encoder/decoder disabled, for the fixed GDI test only.
param([Parameter(Mandatory)][string]$Scratch,[string]$Node='node')
$ErrorActionPreference='Stop'
$top=(Resolve-Path -LiteralPath $Scratch).Path
$dir=Join-Path $top 'gdi'
$null=New-Item -ItemType Directory -Path $dir
$previous=(Resolve-Path -LiteralPath "$PSScriptRoot/../offline-27-36").Path
$openssl=(Get-Content -Raw "$previous/dependencies.json"|ConvertFrom-Json)[0]
$openssl|ConvertTo-Json -AsArray -Depth 6|Set-Content -LiteralPath "$dir/dependencies.json" -Encoding utf8
foreach($f in @('novnc.tgz','freerdp-3.35.0.tar.xz',[IO.Path]::GetFileName($openssl.basename))){
    Copy-Item -LiteralPath "$top/$f" -Destination $dir
}
if((Get-FileHash -LiteralPath "$dir/freerdp-3.35.0.tar.xz").Hash -ne '67FCD6A45D752FCCFECDF098089ADA262B448FD3BCEDE7DA9D38219CF3F72313'){throw 'Source hash'}
& "$env:SystemRoot\System32\tar.exe" -xf "$dir/freerdp-3.35.0.tar.xz" -C $dir
if($LASTEXITCODE){throw 'unpack'}
& "$previous/../offline-19-23/unpack.ps1" -Scratch $dir
Copy-Item -LiteralPath "$previous/deps.ps1" -Destination $dir
& "$dir/deps.ps1" -Scratch $dir -Node $Node
$base=Get-Content -Raw "$previous/native.ps1"
if(!$base.Contains('-DWITH_MEDIA_FOUNDATION=ON')){throw 'Check native settings'}
$base=$base.Replace('-DWITH_MEDIA_FOUNDATION=ON','-DWITH_MEDIA_FOUNDATION=OFF').Replace('"-DZLIB_ROOT=$lib",','')
$base|Set-Content -LiteralPath "$dir/native.ps1" -Encoding utf8
& "$dir/native.ps1" -Scratch $dir
$pack=Get-Content -Raw "$previous/package.ps1"
$check='if(!$cfg.Contains(''#define WITH_MEDIA_FOUNDATION'') -or !$cfg.Contains(''#define WITH_GFX_H264'')){throw ''Missing feature''}'
if(!$pack.Contains($check)){throw 'Check package settings'}
$pack=$pack.Replace($check,'if($cfg.Contains(''#define WITH_MEDIA_FOUNDATION'')){throw ''Unexpected experimental build''}').Replace('mediaFoundationCompiled=$true','mediaFoundationCompiled=$false')
$pack|Set-Content -LiteralPath "$dir/package.ps1" -Encoding utf8
& "$dir/package.ps1" -Scratch $dir -Node $Node | Set-Content -LiteralPath "$dir/bundle.json" -Encoding utf8
& "$previous/smoke.ps1" -Scratch $dir -Manifest "$dir/bundle.json"
& "$PSScriptRoot/build.ps1" -Scratch $dir
& "$PSScriptRoot/certificates.ps1" -Scratch $dir
