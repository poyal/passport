param([Parameter(Mandatory)][string]$Scratch)
$ErrorActionPreference='Stop'
$dir=(Resolve-Path -LiteralPath $Scratch).Path
$src="$dir/freerdp-3.35.0"
$bin="$dir/native"
$vc='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207'
$kits='C:\Program Files (x86)\Windows Kits\10'
$env:PATH="$vc\bin\Hostx64\x64;$kits\bin\10.0.26100.0\x64;$env:PATH"
$env:INCLUDE="$vc\include;"+(('ucrt','shared','um','winrt'|ForEach-Object {"$kits\Include\10.0.26100.0\$_"})-join ';')
$env:LIB="$vc\lib\x64;$kits\Lib\10.0.26100.0\um\x64;$kits\Lib\10.0.26100.0\ucrt\x64"
$mac=(Resolve-Path "$PSScriptRoot/../mac-rdp").Path
$original=Get-Content -Raw -LiteralPath "$mac/session.c"
$original=$original.Replace('HANDLE handles[64];','labTick(); HANDLE handles[64];')
$original=$original.Replace('I(ServerPort, RDP_PORT);','I(ServerPort, RDP_PORT); if(!freerdp_settings_set_string(s, FreeRDP_ConfigPath, getenv("XDG_CONFIG_HOME"))) return 0;').Replace('strdup("MicrosoftAccount")','_strdup("MicrosoftAccount")')
$code=$original.Replace('#include <arpa/inet.h>','#include <ws2tcpip.h>').Replace('#include <pthread.h>','')
$code=$code.Replace('pthread_mutex_t queueLock = PTHREAD_MUTEX_INITIALIZER','SRWLOCK queueLock = SRWLOCK_INIT').Replace('pthread_mutex_lock','AcquireSRWLockExclusive').Replace('pthread_mutex_unlock','ReleaseSRWLockExclusive')
$code=$code.Replace('#define RDP_PORT 43989',"static int labPort;`n#define RDP_PORT labPort")
$code=[regex]::Replace($code,'(?s)static uint64_t nowMs\(void\)\s*\{.*?\}','static uint64_t nowMs(void){return GetTickCount64();}')
if(!$code.Contains('static int labPort;') -or !$code.Contains('strcmp(address, "127.0.0.1")')){throw 'Loopback guard'}
$dest=Join-Path $dir 'installed'
$code='#define WIN32_LEAN_AND_MEAN'+[Environment]::NewLine+'#include <winsock2.h>'+[Environment]::NewLine+$code
Set-Content -LiteralPath "$dir/portable.c" -Value $code -Encoding utf8
$flags=@('/nologo','/std:c17','/experimental:c11atomics','/MD','/O2','/utf-8','/W3','/D_CRT_SECURE_NO_WARNINGS','/DLOOPBACK_TEST','/D_WIN32_WINNT=0x0A00',"/I$mac","/I$bin/include","/I$bin/winpr/include","/I$src/include","/I$src/winpr/include","/I$dir/deps/Library/include","/I$dir")
Push-Location -LiteralPath $dir
try{
 foreach($target in 'peer','client'){
    $out=$target
    & cl.exe @flags "$PSScriptRoot/$target.c" "/Fo$dir/$target.obj" "/Fe$dest/$out.exe" /link "$bin/libfreerdp/freerdp3.lib" "$bin/winpr/libwinpr/winpr3.lib" "$dir/deps/Library/lib/libcrypto.lib" ws2_32.lib
    if($LASTEXITCODE){throw "Compile $target"}
 }
}finally{Pop-Location}
