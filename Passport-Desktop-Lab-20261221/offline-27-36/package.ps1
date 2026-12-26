param([Parameter(Mandatory)][string]$Scratch,[string]$Node='node')
$ErrorActionPreference='Stop'
$work=(Resolve-Path -LiteralPath $Scratch).Path
$tool="C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64"
$tar="$env:SystemRoot\System32\tar.exe"
$bundle=Join-Path $work 'bundle'
if(!(Test-Path -LiteralPath "$bundle/notices")){
    $null=New-Item -ItemType Directory -Path "$bundle/notices"
}
$files=@('native/client/common/freerdp-client3.dll','native/libfreerdp/freerdp3.dll','native/winpr/libwinpr/winpr3.dll','deps/Library/bin/libssl-3-x64.dll','deps/Library/bin/libcrypto-3-x64.dll')
$imports=@()
foreach($f in $files){
    Copy-Item -LiteralPath "$work/$f" -Destination $bundle
    $lines=& "$tool/dumpbin.exe" /dependents "$work/$f"
    if($LASTEXITCODE){throw 'dumpbin failed'}
    $imports+=($lines|Where-Object {$_ -match '^    \S+\.dll$'}|ForEach-Object {$_.Trim().ToLowerInvariant()})
}
$external=@($imports|Sort-Object -Unique|Where-Object {!(Test-Path -LiteralPath "$bundle/$_")})
foreach($name in $external){
    if($name -notmatch '^api-ms-win-' -and !(Test-Path -LiteralPath "$env:SystemRoot/System32/$name")){throw "Missing dependency $name"}
}
Copy-Item -LiteralPath "$work/freerdp-3.35.0/LICENSE" -Destination "$bundle/notices/FreeRDP.txt"
Copy-Item -LiteralPath "$work/package/LICENSE.txt","$work/package/docs/LICENSE.MPL-2.0","$work/package/AUTHORS" -Destination "$bundle/notices"
$pkg=(Get-Content -Raw "$PSScriptRoot/dependencies.json"|ConvertFrom-Json)[0]
$archive=Join-Path $work ([IO.Path]::GetFileName($pkg.basename))
if((Get-FileHash -LiteralPath $archive).Hash -ne $pkg.hash){throw 'OpenSSL archive'}
$info=[IO.Path]::GetFileNameWithoutExtension($archive)
& $tar -xf $archive -C $work "info-$info.tar.zst"
if($LASTEXITCODE){throw 'metadata extraction'}
& $Node -e "const fs=require('node:fs');fs.writeFileSync(process.argv[2],require('node:zlib').zstdDecompressSync(fs.readFileSync(process.argv[1])))" "$work/info-$info.tar.zst" "$work/sslmeta.tar"
if($LASTEXITCODE){throw 'metadata decompress'}
& $tar -xf "$work/sslmeta.tar" -C $work 'info/licenses/LICENSE.txt'
if($LASTEXITCODE){throw 'license extraction'}
Copy-Item -LiteralPath "$work/info/licenses/LICENSE.txt" -Destination "$bundle/notices/OpenSSL.txt"
& $Node -e "const esbuild=require('../../passport/node_modules/esbuild');esbuild.buildSync({stdin:{contents:process.argv[1],resolveDir:process.argv[2]},format:'esm',platform:'browser',minify:true,bundle:true,legalComments:'inline',outfile:process.argv[3]})" "export {default as Display} from './core/display.js';export {default as RawDecoder} from './core/decoders/raw.js';" "$work/package" "$bundle/viewer.mjs"
if($LASTEXITCODE){throw 'esbuild'}
$cache=Get-Content -Raw "$work/native/CMakeCache.txt"
foreach($flag in @('RDPDR','CLIPRDR','DRIVE','URBDRC','PRINTER','SMARTCARD','RDPSND','AUDIN')){
    if(!$cache.Contains("CHANNEL_" + $flag + ":BOOL=OFF")){throw "Unexpected setting $flag"}
}
foreach($flag in @('DISP','DRDYNVC','RDPGFX')){
    if(!$cache.Contains("CHANNEL_" + $flag + ":BOOL=ON")){throw "Unexpected setting $flag"}
}
$cfg=Get-Content -Raw "$work/native/include/freerdp/config.h"
if(!$cfg.Contains('#define WITH_MEDIA_FOUNDATION') -or !$cfg.Contains('#define WITH_GFX_H264')){throw 'Missing feature'}
$zip="$work/runtime.zip"
[IO.Compression.ZipFile]::CreateFromDirectory($bundle,$zip)
[IO.Compression.ZipFile]::ExtractToDirectory($zip,"$work/installed")
$inventory=foreach($item in (Get-ChildItem -LiteralPath $bundle -Recurse -File)){
    $name=[IO.Path]::GetRelativePath($bundle,$item.FullName)
    $hash=(Get-FileHash -LiteralPath $item.FullName).Hash
    if((Get-FileHash -LiteralPath "$work/installed/$name").Hash -ne $hash){throw 'Zip mismatch'}
    [ordered]@{file=$name;bytes=$item.Length;sha256=$hash}
}
$sum=0
foreach($item in $inventory){$sum+=$item.bytes}
[ordered]@{platform='Windows x64';build='Release';version='FreeRDP 3.35.0';bytes=$sum;compressed=(Get-Item -LiteralPath $zip).Length;external=$external;artifacts=$inventory;mediaFoundationCompiled=$true;disabledChannels=8;roundTrip=$true}|ConvertTo-Json -Depth 5
