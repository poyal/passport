param([Parameter(Mandatory)][string]$Scratch)
$ErrorActionPreference='Stop'
$work=(Resolve-Path -LiteralPath $Scratch).Path
$source=Join-Path $work 'freerdp-3.35.0'
$build='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools'
$vc=Join-Path $build 'VC\Tools\MSVC\14.44.35207'
$kits='C:\Program Files (x86)\Windows Kits\10'
$env:PATH="$vc\bin\Hostx64\x64;$env:PATH"
$env:INCLUDE="$vc\include;"+(('ucrt','shared','um','winrt'|ForEach-Object {"$kits\Include\10.0.26100.0\$_"})-join ';')
$env:LIB="$vc\lib\x64;$kits\Lib\10.0.26100.0\um\x64;$kits\Lib\10.0.26100.0\ucrt\x64"
Push-Location -LiteralPath $work
try{
    & "$build\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe" "-DSRC=$source" "-DOUT=$work" -P "$PSScriptRoot\headers.cmake"
    if($LASTEXITCODE){throw 'Headers failed'}
    & cl.exe /nologo /std:c++17 /Zc:__cplusplus /EHsc /O2 /W4 /WX /D_WIN32_WINNT=0x0A00 /DWIN32_LEAN_AND_MEAN /DNOMINMAX "/I$work" "/I$source\winpr\include" "/I$source\include" "$PSScriptRoot\display.cpp" /Fe:display.exe
    if($LASTEXITCODE){throw 'Compile failed'}
    & .\display.exe
    if($LASTEXITCODE){throw 'Checks failed'}
}finally{Pop-Location}
