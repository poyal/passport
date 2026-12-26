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
# The benchmark and viewer now share the same explicit adapter selection.
