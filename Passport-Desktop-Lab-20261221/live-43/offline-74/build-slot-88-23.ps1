param([Parameter(Mandatory)][string]$AppFolder)
$ErrorActionPreference='Stop'
$root=Get-Item -LiteralPath $AppFolder
if($root.LinkType -or $root.FullName -notmatch '\\build\\toolchains\\tabs68-[0-9a-f]{8}$'){throw 'Isolated Windows build required'}
$repo=$root.Parent.Parent.Parent.FullName
$version=(Get-Content -LiteralPath "$repo/node_modules/electron/package.json" -Raw|ConvertFrom-Json).version
$headers="$env:USERPROFILE/.electron-gyp/$version"
$hook="$repo/node_modules/node-gyp/src/win_delay_load_hook.cc"
$target=Get-Item -LiteralPath "$AppFolder/bin"
if($target.LinkType -or (Test-Path "$AppFolder/bin/slot.node")){throw 'Use a fresh bin'}
$vswhere=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$vs=& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
$tools=(Get-ChildItem -Directory "$vs/VC/Tools/MSVC" | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName
$kits=Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10'
$sdk=(Get-ChildItem -Directory "$kits/Include" | Where-Object {Test-Path "$($_.FullName)/ucrt/stdio.h"} | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).Name
$oldTmp=$env:TMP
Push-Location -LiteralPath $target.FullName
try{
  $env:TMP=$target.FullName
  & "$tools/bin/Hostx64/x64/cl.exe" /nologo /O2 /EHsc /W4 /std:c++20 /LD /MT /X "/I$tools/include" "/I$kits/Include/$sdk/ucrt" "/I$kits/Include/$sdk/shared" "/I$kits/Include/$sdk/um" "/I$headers/include/node" '/DHOST_BINARY="node.exe"' "$PSScriptRoot/map-88-23.cpp" $hook /link /OUT:slot.node "/LIBPATH:$tools/lib/x64" "/LIBPATH:$kits/Lib/$sdk/ucrt/x64" "/LIBPATH:$kits/Lib/$sdk/um/x64" "$headers/x64/node.lib" delayimp.lib /DELAYLOAD:node.exe /INCREMENTAL:NO
  if($LASTEXITCODE){throw 'MSVC slot module failed'}
}finally{$env:TMP=$oldTmp;Pop-Location}
