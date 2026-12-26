# Compile the same probe with the interactive and network entry points removed.
$ErrorActionPreference = 'Stop'
$src = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../client-checks/DisplayProbe.cs')
$start = $src.IndexOf('    void Check(string host,')
$end = $src.IndexOf('    void Authenticate(', $start)
if ($start -lt 0 -or $end -le $start) {throw 'Source contract changed'}
$src = $src.Remove($start,$end-$start)
$src = $src.Substring(0,$src.IndexOf('    public static bool Run('))
if ($src.Contains('ConnectAsync') -or $src.Contains('int result=CredUI')) {throw 'Interactive entry point present'}
$src += @'
  sealed class TestStream : Stream {
    readonly MemoryStream input;
    internal readonly MemoryStream output=new MemoryStream();
    internal TestStream(byte[] test) {input=new MemoryStream(test);}
    public override int Read(byte[] b,int i,int n)=>input.Read(b,i,Math.Min(n,1));
    public override void Write(byte[] b,int i,int n)=>output.Write(b,i,n);
    public override bool CanRead=>true; public override bool CanWrite=>true;
    public override bool CanSeek=>false; public override long Length=>input.Length;
    public override long Position{get=>input.Position;set=>throw new NotSupportedException();}
    public override long Seek(long o,SeekOrigin t)=>throw new NotSupportedException();
    public override void SetLength(long l)=>throw new NotSupportedException();
    public override void Flush(){}
    protected override void Dispose(bool d) {if(d){input.Dispose();output.Dispose();}base.Dispose(d);}
  }
  static void One(RSA fake,string scenario,byte[] inbound,string expected,int extra) {
    using var ch=new TestStream(inbound);
    using var p=new DisplayProbe();
    p.wire=ch;p.time=Stopwatch.StartNew();
    p.rsa.ImportSubjectPublicKeyInfo(fake.ExportSubjectPublicKeyInfo(),out _);
    var data=new byte[128];
    Encoding.UTF8.GetBytes("tester").CopyTo(data,0);
    Encoding.UTF8.GetBytes("test-가!😀").CopyTo(data,64);
    string outcome="accepted";
    try {p.Authenticate(data,"tester");if(scenario.StartsWith("mode-"))p.Secure();}
    catch (EndOfStreamException) {outcome="incomplete";}
    catch (InvalidDataException e){outcome=e.Message;}
    Require(data.All(b=>b==0),"wipe");
    Require(outcome==expected,scenario+" produced "+outcome);
    // 398-byte synthetic type 33 login, then ClientInit only on acceptance.
    Require(ch.output.Length==398+extra,scenario+" sent unexpected bytes "+ch.output.Length);
    Require(p.sent==0 && !p.verifiedControl,"early request");
    try {p.TinyUpdate();throw new Exception("unverified");}
    catch (InvalidDataException e) {Require(e.Message=="control_unverified","gate");}
    Require(ch.output.Length==398+extra,"late request");
    Note("case="+scenario+" result="+outcome+" screen=0");
  }
  public static void CheckOffline(){
    using var fake=RSA.Create(2048);
    var ok=new byte[8];
    var init=new byte[24]; Put16(init,0,1920);Put16(init,2,1080);
    var ready=ok.Concat(init).ToArray();
    One(fake,"rejected",Hex("0000000000000001"),"login_rejected_1",0);
    One(fake,"rejected-with-data",Hex("0000000301020300000002"),"login_rejected_2",0);
    One(fake,"cut-status",new byte[7],"incomplete",0);
    One(fake,"cut-init",ok,"incomplete",1);
    One(fake,"accepted-initial",ready,"accepted",1);
    Put32(init,20,22);
    var name=new byte[22];Put32(name,2,4);
    var console=ok.Concat(init).Concat(name).ToArray();
    byte[] Info(string user,int mask,int result){
      var info=new byte[13+user.Length];Put16(info,0,info.Length-2);
      Put32(info,4,mask);Encoding.UTF8.GetBytes(user).CopyTo(info,12);
      var status=new byte[8];Put16(status,0,6);Put32(status,4,result);
      return console.Concat(info).Concat(status).ToArray();
    }
    One(fake,"other-console",Info("other",2,0),"other_console",1);
    One(fake,"observe-only",Info("tester",0,0),"control_unavailable",1);
    One(fake,"denied-console",Info("tester",2,1),"console_not_granted",75);
    One(fake,"shared-console",Info("tester",2,0),"accepted",75);
    One(fake,"cut-selection",console,"incomplete",1);
    var pre=Hex("00000001000000000000000000000000");
    One(fake,"mode-raw",ready.Concat(pre).ToArray(),"pre_encoding_0",53);
    Put32(pre,12,1103);
    One(fake,"mode-cut",ready.Concat(pre).ToArray(),"incomplete",53);
    One(fake,"mode-not-full",ready.Concat(pre).Concat(new byte[36]).ToArray(),"no_full_encryption",53);
  }
}
'@
Add-Type -TypeDefinition $src
[DisplayProbe]::CheckOffline()
