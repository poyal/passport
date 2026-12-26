param([Parameter(Mandatory)][string]$DecoderRoot,[string]$Node='node')
. "$PSScriptRoot/inputs.ps1"
function Get-OfflineSection([string]$file,[string]$first,[string]$last){
    $body=Get-Content -Raw -LiteralPath "$PSScriptRoot/$file"
    $begin=$body.IndexOf($first,[StringComparison]::Ordinal)
    $end=$body.IndexOf($last,[StringComparison]::Ordinal)
    if($begin -lt 0 -or $end -le $begin){throw 'Source changed'}
    $body.Substring($begin,$end-$begin)
}
$code=@'
using System;
using System.IO;
using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Runtime.Intrinsics;
using System.Runtime.Intrinsics.X86;
using System.Text.Json;
using System.Diagnostics;
using System.Collections.Generic;
using System.Linq;
public static class Trial63 {
'@
$code+=Get-Content -Raw -LiteralPath "$PSScriptRoot/../PixelRows.cs"
$code+=Get-OfflineSection '../offline-60/Trial.cs' 'static bool FastMvs' '// Fixed work'
$pipe=Get-OfflineSection '../MvsLive.cs' 'sealed class MvsPipe' 'public static void CheckDecoder()'
# Only change which module the isolated process loads. Keep Apply and the worker unchanged.
$module='Path.Combine(DecoderRoot,"ard","decoders","mvs.js")'
$anchor='if(FastMvs)info.ArgumentList.Add("--allow-fs-read="'
if(!$pipe.Contains($module) -or !$pipe.Contains($anchor)){throw 'Unexpected module selection'}
$pipe=$pipe.Replace($module,'Sparse?Path.Combine(adapter,"adapter.mjs"):'+$module)
$pipe=$pipe.Replace($anchor,@'
string adapter=Path.Combine(Path.GetDirectoryName(DecoderScript),"offline-63");
if(Sparse)info.ArgumentList.Add("--allow-fs-read="+adapter);
if(FastMvs||Sparse)info.ArgumentList.Add("--allow-fs-read="
'@)
$pipe=$pipe.Replace('worker=Process.Start(info);',@'
if(Sparse){
    info.ArgumentList.Add("offline63");
    info.ArgumentList.Add(Path.Combine(DecoderRoot,"ard","decoders","mvs.js"));
}
worker=Process.Start(info);
'@)
$code+=$pipe+(Get-Content -Raw -LiteralPath "$PSScriptRoot/Pipe.cs")+'}'
Add-Type -TypeDefinition $code -CompilerOptions '/optimize+'
$inputFrames=& $Node @opt "$PSScriptRoot/pipe-input.mjs" $src
if($LASTEXITCODE -or $inputFrames.Count -ne 12){throw 'Fixture generation failed'}
[Trial63]::Run($Node,(Resolve-Path "$PSScriptRoot/../mvs-worker.mjs").Path,$root,$inputFrames)
