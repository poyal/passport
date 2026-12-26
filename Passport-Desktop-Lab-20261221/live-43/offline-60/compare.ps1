param([Parameter(Mandatory)][string]$DecoderRoot,[string]$Node='node')
$ErrorActionPreference='Stop'
$Node=(Get-Command $Node -CommandType Application | Select-Object -First 1).Source
$root=(Get-Item -LiteralPath $DecoderRoot).FullName
$files=@{
    'ard/decoders/mvs.js'='Gmo5e5stSoHCUcjgdXxFlOhS5x/UVlqqR8M6xPS6k2A='
    'ard/decoders/mvs-idct.js'='tctQvbWUwBmS9AbaIPqtU9X4dRGIyLpe7rMz1qXo9Js='
    'ard/decoders/mvs-tables.js'='++aINjRNQ/WHJ0F2/XaRUq34CQh3L07BI/19FuE/HLI='
    'ard/decoders/mvs-bitstream.js'='t/vKY2whlKpPySqcqce/NftsK+MqAnGNDSMVlFAtxMc='
    'ard/decoders/mvs-rice.js'='CLEflxU2EaIasO1qcBr6EqgSaJexEOXY6nLFPXCJHIU='
    'ard/decoders/mvs-huffman.js'='1CsW3VO6ESq1U8M1NfISUCbHEuAsNsCpKP87+NmMJHs='
    'ard/tests/test.mvs.js'='ob4GEaRfAJOAlFKNxIVgj8s3nmYAc/W4lckjb99DX6w='
    'noVNC/core/util/logging.js'='75yo/FoW6hg8QREpnQRrcZ016zIs5FWwzQv1RBpP2Ks='
    'package.json'='icR9t4UficrsctpPIV68Ic8eKUru87RdJYNWLYRqsDU='
}
foreach($pair in $files.GetEnumerator()){
    $file=Get-Item -LiteralPath (Join-Path $root $pair.Key)
    if($file.LinkType -or [Convert]::ToBase64String([Security.Cryptography.SHA256]::HashData([IO.File]::ReadAllBytes($file.FullName))) -cne $pair.Value){throw "Pinned input required $($pair.Key)"}
}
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
public static class Trial60 {
'@
$source+=(Read-TrialSource '../PixelRows.cs')
$source+=(Read-TrialSource '../offline-58/ReadAhead.cs')
$source+=Get-TrialPart (Read-TrialSource '../MvsLive.cs') 'sealed class MvsPipe' 'public static void CheckDecoder()'
$source+=(Read-TrialSource 'Trial.cs')
Add-Type -TypeDefinition ($source+'}') -CompilerOptions '/optimize+'
$make=Get-TrialPart (Read-TrialSource '../offline-58/codec.mjs') 'let seed=' 'function canvas('
$make+=@'
for(const kind of ['mono','solid','dct']) console.log(make(kind,256,144).toString('base64'));
for(const kind of ['mono','mono','mono','mono','dct','repeat']) console.log(make(kind,1280,720).toString('base64'));
'@
$env:NODE_DISABLE_COMPILE_CACHE='1'
$fixtures=& $Node --permission --no-addons --disable-proto=throw --disallow-code-generation-from-strings -e $make
if($LASTEXITCODE -or $fixtures.Count -ne 9){throw 'fixtures'}
$worker=(Get-Item -LiteralPath (Join-Path $PSScriptRoot '../mvs-worker.mjs')).FullName
[Trial60]::Run($Node,$worker,$root,$fixtures)
