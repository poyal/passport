# Memory-only Apple 33 test with a binary pipe for generated RGBA rectangles.
param([ValidateSet(1920,3840)][int]$Width=1920,[switch]$Negative)
$ErrorActionPreference='Stop'
$src=& "$PSScriptRoot/../offline-19-23/guarded.ps1"
function Set-LabSegment([string]$s,[string]$a,[string]$b,[string]$content=''){
    $from=$s.IndexOf($a)
    $to=$s.IndexOf($b,$from)
    if($from -lt 0 -or $to -le $from){throw "Missing fixture section $a"}
    $s.Remove($from,$to-$from).Insert($from,$content)
}
$src=Set-LabSegment $src '    [StructLayout' '    Stream wire;'
$src=Set-LabSegment $src '    void Check(string host,' '    void Authenticate('
$src=Set-LabSegment $src '    byte[] pending=' '    static readonly UTF8Encoding ExactUtf8' (Get-Content -Raw "$PSScriptRoot/Framebuffer.cs")
$src=$src.Substring(0,$src.IndexOf('    public static bool Run(')).Replace('tcp.Dispose();','')
$src=$src.Replace('Console.WriteLine(line); Console.Out.Flush();','')
$peer=Get-Content -Raw "$PSScriptRoot/../offline-24-26/FakeApple.cs"
$peer=$peer.Substring(0,$peer.IndexOf('    public static string Suite()'))
$peer=Set-LabSegment $peer '                case 8:' '        void Status(' (Get-Content -Raw "$PSScriptRoot/FixtureFrames.cs")
$peer=$peer.Replace('Put16(init,0,1920);Put16(init,2,1080);','Put16(init,0,W);Put16(init,2,H);')
$peer=$peer.Replace('if(mode=="huge")','Put16(meta,8,W);Put16(meta,10,H);if(mode=="huge")')
$peer=$peer.Replace('Math.Min(3,count)','Math.Min(16379,count)')
$src="using System.Collections.Generic;`n"+$src+$peer+(Get-Content -Raw "$PSScriptRoot/FullSuite.cs")
if($src -match 'TcpClient|ConnectAsync|CredUI|DllImport'){throw 'Unexpected entry'}
Add-Type -TypeDefinition $src
if($Negative){[DisplayProbe]::Negative()}else{[DisplayProbe]::Render($Width,[Console]::OpenStandardOutput())}
