# Compile the same guarded client without TCP, credential UI, or public Run().
$ErrorActionPreference='Stop'
$source=& "$PSScriptRoot/../offline-19-23/guarded.ps1"
foreach($range in @(@('    [StructLayout','    Stream wire;'),@('    void Check(string host,','    void Authenticate('))){
    $begin=$source.IndexOf($range[0])
    $end=$source.IndexOf($range[1])
    if($begin -lt 0 -or $end -le $begin){throw 'Probe changed'}
    $source=$source.Remove($begin,$end-$begin)
}
$source=$source.Substring(0,$source.IndexOf('    public static bool Run('))
$source=$source.Replace('tcp.Dispose();','').Replace('Console.WriteLine(line); Console.Out.Flush();','')
$source="using System.Collections.Generic;`n"+$source
$source+=Get-Content -Raw -LiteralPath "$PSScriptRoot/FakeApple.cs"
if($source -match 'TcpClient|DllImport|CredUI|ConnectAsync|Console\.'){throw 'Unexpected client side effects'}
Add-Type -TypeDefinition $source
[DisplayProbe]::Suite()
