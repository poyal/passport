$ErrorActionPreference='Stop'
$s=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'DisplayProbe.cs') -Raw
# The fixture has no UI or credentials. Use the same packing and envelope code with generated data.
$i=$s.IndexOf('int result=CredUIPromptForCredentialsW(')
$j=$s.IndexOf('Require(result==0',$i)
if($i -lt 0 -or $j -lt $i){throw 'fixture'}
$s=$s.Substring(0,$i)+'int result=0; example.CopyTo(0,secret,0,example.Length);'+$s.Substring($j)
$s=$s.Replace('void Authenticate(byte[] blob,string user)', 'byte[] TestEnvelope(byte[] blob,string user)')
$i=$s.IndexOf('wire.Write(login);')
$j=$s.IndexOf('void Enable(',$i)
$s=$s.Substring(0,$i)+'return login; } '+$s.Substring($j)
$s=$s.Substring(0,$s.IndexOf('public static bool Run('))+@'
    static string example;
    static void Reject(Action a,string name){
        try{a();} catch(InvalidDataException){Note(name+"=blocked");return;}
        throw new Exception(name+" unexpected acceptance");
    }
    sealed class Duplex : Stream {
        internal readonly MemoryStream incoming=new MemoryStream(), outgoing=new MemoryStream();
        public override void Write(byte[] b,int o,int c)=>outgoing.Write(b,o,c);
        public override int Read(byte[] b,int o,int c)=>incoming.Read(b,o,Math.Min(c,3));
        public override bool CanRead=>true; public override bool CanWrite=>true;
        public override bool CanSeek=>false;
        public override long Position{get=>incoming.Position;set=>throw new NotSupportedException();}
        public override long Length=>incoming.Length;
        public override long Seek(long d,SeekOrigin whence)=>throw new NotSupportedException();
        public override void SetLength(long l)=>throw new NotSupportedException();
        public override void Flush(){}
    }
    static void TestFrames(){
        using var viewer=new DisplayProbe();
        using var demo=new DisplayProbe();
        var wireTest=new Duplex();
        viewer.wire=wireTest;
        using var encoded=new MemoryStream();
        demo.wire=encoded;
        var block=new byte[36];
        block[3]=1;
        viewer.auth.GenerateKey();
        demo.auth.Key=viewer.auth.Key;
        viewer.auth.EncryptEcb(RandomNumberGenerator.GetBytes(32),PaddingMode.None).CopyTo(block,4);
        demo.Enable(block);
        var header=Hex("0000000100000000000000000000044F");
        wireTest.incoming.Write(header);
        wireTest.incoming.Write(block);
        var meta=Hex("000000010000000004000300FFFFFF21");
        demo.Send(meta[..7]); demo.Send(meta[7..]);
        demo.Send(Hex("00000001000000000008000800000000"));
        demo.Send(RandomNumberGenerator.GetBytes(256));
        wireTest.incoming.Write(encoded.ToArray());
        wireTest.incoming.Position=0;
        viewer.time=Stopwatch.StartNew();
        viewer.Secure();
        Reject(()=>viewer.TinyUpdate(),"beforeVerifiedControl");
        Require(viewer.sent==0,"no_early_request");
        long ack=wireTest.outgoing.Length;
        viewer.ConfirmStream();viewer.TinyUpdate();
        var output=wireTest.outgoing.ToArray();
        int pos=checked((int)ack);
        foreach(string expected in new[]{"0200000200000000ffffff21","03000000000000080008"}){
            int count=U16(output,pos);pos+=2;
            var recovered=demo.Decode(output.AsSpan(pos,count).ToArray());
            Require(recovered.SequenceEqual(Hex(expected)),"message");
            pos+=count;
        }
        Require(pos==output.Length && viewer.received==4 && demo.received==2,"record_count");
        Note("syntheticRecords=4_in_2_out");
        using var silence=new DisplayProbe();
        var silentWire=new Duplex();
        silence.wire=silentWire;silence.auth.Key=viewer.auth.Key;silence.Enable(block);
        silence.time=Stopwatch.StartNew();
        try{silence.ConfirmStream();throw new Exception("control");}catch(EndOfStreamException){}
        Reject(()=>silence.TinyUpdate(),"closedBeforeControl");
        Require(silence.sent==1,"only_metadata");
    }
    public static void Test(){
        using var p=new DisplayProbe();
        using var peer=RSA.Create(2048);
        p.rsa.ImportSubjectPublicKeyInfo(peer.ExportSubjectPublicKeyInfo(),out int read);
        int count=0;
        foreach(string input in new[]{"lab-secret", "대문자Ab!42","space and * ? # ^",new string('x',63), new string('한',21)}) {
            example=input;var raw=Credentials("test.invalid","mac-lab");
            var b=p.TestEnvelope(raw,"mac-lab");
            Require(raw.All(x=>x==0),"clear");
            Require(U32(b)==394 && b.AsSpan(4,8).SequenceEqual(Hex("0100525341310001")) &&
              BinaryPrimitives.ReadUInt16LittleEndian(b.AsSpan(140))==256,"format");
            using var aes=Aes.Create();
            aes.Key=peer.Decrypt(b[142..],RSAEncryptionPadding.Pkcs1);
            var payload=aes.DecryptEcb(b[12..140],PaddingMode.None);
            Require(Encoding.UTF8.GetString(payload,0,Array.IndexOf(payload,(byte)0))=="mac-lab","account");
            Require(Encoding.UTF8.GetString(payload,64,Array.IndexOf(payload,(byte)0,64)-64)==input,"password");
            count++;
        }
        Note("syntheticAuthRoundTrips="+count);
        example=new string('한',22);Reject(()=>Credentials("test.invalid","mac-lab"),"overLimit");
        example="";Reject(()=>Credentials("test.invalid","mac-lab"),"empty");
        Reject(()=>p.Send(new byte[]{3}),"preEncryptionFrame");
        Reject(()=>p.Send(new byte[]{4}),"preEncryptionKey");
        Reject(()=>p.Enable(new byte[36]),"wrongMode");
        Reject(()=>p.Enable(new byte[0]),"noMode");
        var offer=new byte[36];offer[3]=1;
        p.auth.EncryptEcb(RandomNumberGenerator.GetBytes(32),PaddingMode.None).CopyTo(offer,4);
        p.Enable(offer);
        Reject(()=>p.Enable(offer),"duplicateMode");
        Reject(()=>p.Decode(new byte[31]),"truncatedRecord");
        TestFrames();
        Note("noNetwork=true");
    }
}
'@
if($s.Contains('int result=CredUIPromptForCredentialsW(') -or $s.Contains('public static bool Run(')){throw 'unexpected interactive code'}
Add-Type -TypeDefinition $s
[DisplayProbe]::Test()
