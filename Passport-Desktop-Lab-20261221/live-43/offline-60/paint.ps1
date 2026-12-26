$ErrorActionPreference='Stop'
function Read-TrialSource([string]$file) {Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot $file)}
function Get-TrialPart([string]$source,[string]$from,[string]$to){
    $i=$source.IndexOf($from,[StringComparison]::Ordinal)
    $j=$source.IndexOf($to,[StringComparison]::Ordinal)
    if($i -lt 0 -or $j -le $i){throw 'Trial source has changed'}
    $source.Substring($i,$j-$i)
}
$source=@'
using System;
using System.IO;
using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Runtime.Intrinsics;
using System.Runtime.Intrinsics.X86;
using System.Text.Json;
using System.Diagnostics;
using System.Threading;
using System.Collections.Generic;
using System.Linq;
public static class Paint60 {
'@
$source+=(Read-TrialSource '../PixelRows.cs')
$source+=@'
    static void Require(bool ok,string msg){if(!ok)throw new InvalidDataException(msg);}
'@
$source+=(Read-TrialSource 'Pending.cs')+[Environment]::NewLine
$source+=Get-TrialPart (Read-TrialSource '../Live43.cs') 'void Scale(byte[] raw' 'void ReceiveLive('
$source+=Read-TrialSource 'PaintTest.cs'
Add-Type -TypeDefinition ($source+'}') -CompilerOptions '/optimize+'
[Paint60]::CheckPaint()
