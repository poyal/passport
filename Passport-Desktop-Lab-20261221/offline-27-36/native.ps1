param([Parameter(Mandatory)][string]$Scratch)
$ErrorActionPreference='Stop'
$work=(Resolve-Path -LiteralPath $Scratch).Path
$source=Join-Path $work 'freerdp-3.35.0'
$build='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools'
$vc=Join-Path $build 'VC\Tools\MSVC\14.44.35207'
$kits='C:\Program Files (x86)\Windows Kits\10'
$tools="$build\Common7\IDE\CommonExtensions\Microsoft\CMake"
$env:PATH="$vc\bin\Hostx64\x64;$kits\bin\10.0.26100.0\x64;$tools\Ninja;$tools\CMake\bin;$env:PATH"
$env:INCLUDE="$vc\include;"+(('ucrt','shared','um','winrt'|ForEach-Object {"$kits\Include\10.0.26100.0\$_"})-join ';')
$env:LIB="$vc\lib\x64;$kits\Lib\10.0.26100.0\um\x64;$kits\Lib\10.0.26100.0\ucrt\x64"
$lib=(Join-Path $work 'deps/Library').Replace('\','/')
$bin=Join-Path $work 'native'
$flags=@('-G','Ninja','-DCMAKE_BUILD_TYPE=Release','-DCMAKE_C_COMPILER=cl','-DCMAKE_CXX_COMPILER=cl','-DBUILD_SHARED_LIBS=ON',"-DCMAKE_PREFIX_PATH=$lib","-DOPENSSL_ROOT_DIR=$lib","-DZLIB_ROOT=$lib","-DOPENSSL_SSL_LIBRARY=$lib/lib/libssl.lib","-DOPENSSL_CRYPTO_LIBRARY=$lib/lib/libcrypto.lib","-DCMAKE_INSTALL_PREFIX=$work/prefix",'-DWITH_CLIENT_COMMON=ON','-DWITH_CLIENT=OFF','-DWITH_SERVER=OFF','-DWITH_SERVER_CHANNELS=OFF','-DWITH_SAMPLE=OFF','-DWITH_SHADOW=OFF','-DWITH_PROXY=OFF','-DWITH_CLIENT_SDL=OFF','-DWITH_FFMPEG=OFF','-DWITH_SWSCALE=OFF','-DWITH_MEDIACODEC=OFF','-DWITH_MEDIA_FOUNDATION=ON','-DWITH_WIN8=ON','-DWITH_WEBVIEW=OFF','-DWITH_CUPS=OFF','-DWITH_PKCS11=OFF','-DWITH_SMARTCARD_EMULATE=OFF','-DWITH_MANPAGES=OFF','-DWITH_OPUS=OFF','-DWITH_OPENH264=OFF','-DWITH_LIBUSB=OFF','-DWITH_FUSE=OFF','-DWITH_RDTK=OFF','-DWITH_AAD=OFF','-DWITH_DSP_FFMPEG=OFF','-DWITH_CLIENT_CHANNELS=ON','-DWITH_CHANNELS=ON','-DBUILD_TESTING=OFF','-DWITH_FREERDP_DEPRECATED=OFF','-DWITH_VERBOSE_WINPR_ASSERT=OFF','-DCMAKE_EXPORT_NO_PACKAGE_REGISTRY=ON','-DFETCHCONTENT_FULLY_DISCONNECTED=ON')
foreach($channel in 'URBDRC','CLIPRDR','DRIVE','PRINTER','PARALLEL','SERIAL','SMARTCARD','AUDIN','RDPSND','ECHO','ENCOMSP','LOCATION','REMDESK','RAIL','AINPUT','RDPEI','RDPECI','RDPEMSC','VIDEO','TELEMETRY','GEOMETRY','RDPDR'){
    $flags+="-DCHANNEL_$channel=OFF"
}
& cmake.exe -S $source -B $bin @flags *> "$work/configure.log"
if($LASTEXITCODE){Get-Content "$work/configure.log" -Tail 28;throw 'configure'}
& cmake.exe --build $bin --target freerdp-client --parallel 4 *> "$work/native.log"
if($LASTEXITCODE){Get-Content "$work/native.log" -Tail 18;throw 'build'}
Get-ChildItem -Path $bin -Recurse -File -Filter '*.dll'|Select-Object Name,Length
