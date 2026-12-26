param([ValidateSet('Soak','Check','Repair')][string]$Mode='Check',[ValidateRange(10,3600)][int]$Seconds=300)
$ErrorActionPreference='Stop'
$parts=@('ReadAhead.cs','Pipeline.cs')
if($Mode -eq 'Check'){$parts+='PipeTests.cs'}
if($Mode -eq 'Repair'){$parts+=@('StripRefresh.cs','RepairTests.cs')}
$source=@'
using System;
using System.IO;
using System.IO.Compression;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using System.Text.Json;
public static class Lab58 {
'@
foreach($file in $parts){$source+=[Environment]::NewLine+(Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot $file))}
Add-Type -TypeDefinition ($source+[Environment]::NewLine+'}') -CompilerOptions '/optimize+'
if($Mode -eq 'Repair'){
    foreach($name in 'mvs.json','matched.json'){[Lab58]::Repair((Join-Path $PSScriptRoot "../$name"))}
    return
}
if($Mode -eq 'Soak'){[Lab58]::Soak($Seconds)}else{[Lab58]::TestAll()}
