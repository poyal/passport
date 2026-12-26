param([Parameter(Mandatory)][string]$OutputDirectory)
$ErrorActionPreference='Stop'
if(![System.Runtime.Intrinsics.X86.Avx2]::IsSupported){throw 'AVX2 needed for this separate trial'}
$vswhere=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$vs=& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if(!$vs){throw 'MSVC x64 is required'}
$tools=(Get-ChildItem -Directory "$vs/VC/Tools/MSVC" | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName
$kits=Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10'
$sdk=(Get-ChildItem -Directory "$kits/Include" | Where-Object {Test-Path "$($_.FullName)/ucrt/stdio.h"} | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).Name
$dest=Get-Item -LiteralPath $OutputDirectory
if(!$dest.PSIsContainer -or $dest.LinkType -or @(Get-ChildItem -LiteralPath $dest.FullName -Force).Count){throw 'Supply an empty trial directory'}
$oldTmp=$env:TMP
Push-Location -LiteralPath $dest.FullName
try{
    $env:TMP=$dest.FullName
    & "$tools/bin/Hostx64/x64/cl.exe" /nologo /O2 /EHsc /W4 /std:c++20 /arch:AVX2 /MT /X "/I$tools/include" "/I$kits/Include/$sdk/ucrt" "/I$kits/Include/$sdk/shared" "/I$kits/Include/$sdk/um" "$PSScriptRoot/render.cpp" /Fe:tiles63.exe /link "/LIBPATH:$tools/lib/x64" "/LIBPATH:$kits/Lib/$sdk/ucrt/x64" "/LIBPATH:$kits/Lib/$sdk/um/x64" /INCREMENTAL:NO
    if($LASTEXITCODE){throw 'MSVC failed'}
}finally{$env:TMP=$oldTmp;Pop-Location}
