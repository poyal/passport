# Compile both variants from the historical probe. No network, UI or user data.
$ErrorActionPreference='Stop'
$code=Get-Content -LiteralPath (Join-Path $PSScriptRoot '../client-checks/DisplayProbe.cs') -Raw
function Remove-ProbeSection([string]$src,[string]$start,[string]$end) {
    $a=$src.IndexOf($start);$b=$src.IndexOf($end)
    if($a -lt 0 -or $b -le $a){throw "Unexpected probe layout: $start"}
    $src.Remove($a,$b-$a)
}
$code=Remove-ProbeSection $code '    [StructLayout' '    Stream wire;'
$code=Remove-ProbeSection $code '    void Check(string host,' '    void Authenticate('
$code=$code.Substring(0,$code.IndexOf('    public static bool Run(')).Replace('tcp.Dispose();','')
$code=$code.Replace('Console.WriteLine(line); Console.Out.Flush();','')
if($code -match 'TcpClient|ConnectAsync|CredUI|DllImport'){throw 'Network or interactive path found'}
$base=$code.Replace('DisplayProbe','BaselineProbe')
$code=& (Join-Path $PSScriptRoot 'guarded.ps1')
if(!$code.Contains('return Pack(name.AsSpan(0,k),secret.AsSpan(0,q));')){throw 'Skipped strict packing'}
$code=Remove-ProbeSection $code '    [StructLayout' '    Stream wire;'
$code=Remove-ProbeSection $code '    void Check(string host,' '    void Authenticate('
$code=$code.Substring(0,$code.IndexOf('    public static bool Run(')).Replace('tcp.Dispose();','')
$code=$code.Replace('Console.WriteLine(line); Console.Out.Flush();','')
if($code -match 'TcpClient|ConnectAsync|CredUI|DllImport'){throw 'Network or interactive path found'}
$frames=Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../client-checks/Fixture.ps1')
$i=$frames.IndexOf('    static void Reject(')
$j=$frames.IndexOf('    public static void Test()')
if($i -lt 0 -or $j -le $i){throw 'Invalid duplex fixture'}
$code+=$frames.Substring($i,$j-$i)
$fixture=@'
    sealed class Drip: MemoryStream {
        public long elapsed;
        public int timeout=4700;
        public Drip(byte[] data):base(data){}
        public override bool CanTimeout=>true;
        public override int ReadTimeout {get=>timeout; set=>timeout=value;}
        public override int Read(byte[] b,int offset,int n) {elapsed+=100; return base.Read(b,offset,Math.Min(n,1));}
        public override int Read(Span<byte> b) {elapsed+=100;return base.Read(b.Slice(0,Math.Min(b.Length,1)));}
    }
    static bool Inspect(byte[] payload) {
        using var p=new DisplayProbe();
        using var peer=new DisplayProbe();
        p.time=Stopwatch.StartNew();
        p.enabled=peer.enabled=true;
        peer.traffic.Key=p.traffic.Key;
        p.tiv=p.riv=peer.tiv=new byte[16];
        using var mem=new MemoryStream();
        peer.wire=p.wire=mem;
        peer.Send(payload);
        var input=mem.ToArray();
        mem.SetLength(0);
        // Reserve one outgoing control record before the full duplex response.
        mem.Write(new byte[50]);
        mem.Write(input);mem.Position=0;
        p.width=1920; p.height=1080;
        try {p.ConfirmStream();}
        catch(EndOfStreamException){}
        catch(InvalidDataException){}
        Require(p.sent==1 && p.received==1 && mem.Length==50+input.Length,"unexpected_request");
        if(!p.verifiedControl) {
            try {p.TinyUpdate();throw new Exception("unexpected pixels");}
            catch(InvalidDataException e) {Require(e.Message=="control_unverified","gate");}
            Require(p.sent==1,"unexpected_response");
        }
        return p.verifiedControl;
    }
'@
$base+=$fixture.Replace('DisplayProbe','BaselineProbe')+@'
    public static bool OldEmpty(){return Inspect(new byte[4]);}
    public static bool OldLate(){
        using var p=new BaselineProbe();
        var d=new Drip(new byte[300]); p.wire=d;p.time=Stopwatch.StartNew();
        return p.Read(300).Length==300 && d.elapsed>=26000;
    }
}
'@
$code+=$fixture+@'
    public static void Verify() {
        TestFrames();
        byte[] valid=Hex("000000010000000007800438ffffff21");
        Require(Inspect(valid),"valid");
        Require(Inspect(new byte[4].Concat(valid).ToArray()),"empty_then_size");
        Require(!Inspect(new byte[4]) && !Inspect(new byte[16]),"empty");
        foreach(int i in new[]{0,2,3,5,7,12,15}){
            var bad=(byte[])valid.Clone(); bad[i]^=2;
            Require(!Inspect(bad),"metadata "+i);
        }
        foreach(int size in new[]{0,7,8193,65535}){
            var bad=(byte[])valid.Clone();Put16(bad,8,size);
            Require(!Inspect(bad),"size");
        }
        var huge=(byte[])valid.Clone();Put16(huge,8,8192);Put16(huge,10,8192);
        Require(!Inspect(huge),"area");
        using var p=new DisplayProbe();var d=new Drip(new byte[300]);
        p.wire=d;p.testClock=()=>d.elapsed;
        Require(p.Read(10).Length==10 && d.timeout==4700,"early");
        try{p.Read(290);throw new Exception("late");}
        catch(InvalidDataException e){Require(e.Message=="deadline" && d.timeout==100 && d.Position==260,"slow");}
        foreach(string invalid in new[]{"","\ud800","x\0x",new string('a',64),new string('가',22)}){
            foreach(bool first in new[]{true,false}){
                try{Pack(first?invalid:"fixture",first?"value":invalid);throw new Exception("bad input");}
                catch(InvalidDataException){}
            }
        }
        var value=Pack(new string('a',63),new string('가',21));
        try{Require(value[63]==0 && value[127]==0 && value[126]!=0,"boundary");}
        finally{CryptographicOperations.ZeroMemory(value);}
    }
}
'@
Add-Type -TypeDefinition $base
Add-Type -TypeDefinition $code
if(![BaselineProbe]::OldEmpty() -or ![BaselineProbe]::OldLate()){throw 'Baseline changed'}
[DisplayProbe]::Verify()
[ordered]@{fixture='memory';baselineEmptyAccepted=$true;baselineFragmentedReadPastBudget=$true;guardedEmptyAccepted=$false;guardedFragmentDeadlineMs=26000;malformedOrOversizeFieldsRejected=10;metadataCases=16;syntheticRecordsIn=4;syntheticRecordsOut=2;networkConnections=0;realCredentials=0} | ConvertTo-Json
