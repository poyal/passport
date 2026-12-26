    // In-memory peer. Only this synthetic session can provide a render sample.
    sealed class Server:Stream {
        readonly string mode;
        readonly RSA key;
        readonly DisplayProbe peer=new DisplayProbe();
        readonly Queue<byte> inbox=new Queue<byte>();
        internal int logins,controls,pixels,selected;
        int step;
        const string Account="lab-user", Password="fixture-가!1";
        internal Server(RSA pair,string test){
            key=pair;mode=test;
            Push(Encoding.ASCII.GetBytes(test=="version"?"RFB 003.008\n":"RFB 003.889\n"));
        }
        void Push(byte[] b){foreach(byte x in b)inbox.Enqueue(x);}
        public override int Read(byte[] buffer,int start,int count) {
            int n=Math.Min(Math.Min(3,count),inbox.Count);
            for(int i=0;i<n;i++)buffer[start+i]=inbox.Dequeue();
            return n;
        }
        public override void Write(byte[] data,int start,int count) {
            if(inbox.Count!=0)throw new Exception("premature write");
            var b=data.AsSpan(start,count).ToArray();
            switch(step++){
                case 0:
                    Require(Encoding.ASCII.GetString(b)=="RFB 003.008\n","client_version");
                    Push(mode=="only30"?Hex("011E"):mode=="only33"?Hex("0121"):mode=="none"?Hex("0101"):mode=="reverse"?Hex("02211e"):Hex("031e0121"));
                    break;
                case 1:
                    Require(b.SequenceEqual(Hex("210000000a01005253413100000000")),"selection");
                    selected=33;
                    var pub=mode=="pkcs1"?key.ExportRSAPublicKey():key.ExportSubjectPublicKeyInfo();
                    var head=new byte[10];Put32(head,0,pub.Length+6);head[4]=1;
                    Put16(head,8,pub.Length+(mode=="bad-length"?1:0));Push(head);Push(pub);
                    break;
                case 2:
                    logins++;
                    Require(logins==1&&b.Length==398&&U32(b)==394&&b[4..12].SequenceEqual(Hex("0100525341310001"))&&
                            BinaryPrimitives.ReadUInt16LittleEndian(b.AsSpan(140))==256,"login_shape");
                    byte[] session=key.Decrypt(b.AsSpan(142),RSAEncryptionPadding.Pkcs1);
                    try {peer.auth.Key=session;}finally{CryptographicOperations.ZeroMemory(session);}
                    var fields=peer.auth.DecryptEcb(b.AsSpan(12,128),PaddingMode.None);
                    try{
                        Require(Encoding.UTF8.GetString(fields,0,Array.IndexOf(fields,(byte)0))==Account,"identity");
                        Require(Encoding.UTF8.GetString(fields,64,Array.IndexOf(fields,(byte)0,64)-64)==Password,"packing");
                    }finally{CryptographicOperations.ZeroMemory(fields);}
                    Push(mode=="denied"?Hex("0000000000000001"):new byte[8]);
                    break;
                case 3:
                    Require(b.SequenceEqual(Hex("c1")),"init");
                    var init=new byte[24];Put16(init,0,1920);Put16(init,2,1080);
                    if(mode=="simple"){Push(init);step++;break;}
                    Put32(init,20,22);Push(init);
                    var name=new byte[22];Put32(name,2,4);Push(name);
                    var user=Encoding.UTF8.GetBytes(mode=="other"?"other-user":Account);
                    var info=new byte[13+user.Length];Put16(info,0,info.Length-2);Put32(info,4,mode=="observe"?0:2);
                    user.CopyTo(info,12);Push(info);
                    break;
                case 4:
                    Require(b.Length==74&&U16(b)==72&&U16(b,2)==1&&b[8]==1,"choice");
                    if(mode=="pending"||mode=="pending-denied"){Status(2);Status(3);}
                    if(mode=="stalled"){for(int i=0;i<8;i++)Status(2);break;}
                    Status(mode=="pending"?4:mode=="pending-denied"?1:0);
                    break;
                case 5:
                    Require(b.Length==52&&b[0]==10&&b[4]==2&&U32(b,8)==1103&&U32(b,12)==-223&&b[20]==0&&b[34]==16&&b[35]==8&&b[36]==0&&b[40]==18,"setup");
                    var header=Hex("0000000100000000000000000000044f");
                    if(mode=="early-pixels"){Put32(header,12,0);Push(header);break;}
                    Push(header);
                    var block=new byte[36];Put32(block,0,mode=="keys-only"?0:1);
                    peer.auth.EncryptEcb(RandomNumberGenerator.GetBytes(32),PaddingMode.None).CopyTo(block,4);
                    if(mode!="keys-only")peer.Enable(block);
                    Push(block);break;
                case 6:
                    Require(b.SequenceEqual(Hex("1200000200010000")),"ack");break;
                case 7:
                    CheckRecord(b,"0200000200000000ffffff21");
                    controls++;
                    if(mode=="empty"){Record(new byte[16]);break;}
                    if(mode=="timeout")break;
                    var meta=Hex("000000010000000007800438ffffff21");
                    if(mode=="huge")Put16(meta,8,65535);
                    if(mode=="early-empty")Record(new byte[4]);
                    Record(meta[..7]);Record(meta[7..]);break;
                case 8:
                    CheckRecord(b,"03000000000000080008");pixels++;
                    if(mode=="resize"){Record(Hex("0000000100000000050002d0ffffff21"));break;}
                    var tile=new byte[256];
                    for(int i=0;i<64;i++){
                        tile[4*i]=(byte)(210-i);
                        tile[4*i+1]=(byte)(50+i);
                        tile[4*i+2]=(byte)i;
                    }
                    var first=Hex("00000002000000000008000400000000");
                    if(mode=="partial")first[3]=1;
                    Record(first);Record(tile[..128]);
                    if(mode=="partial")break;
                    Record(mode=="overlap"?Hex("000000000008000400000000"):Hex("000000040008000400000000"));
                    if(mode!="truncated")Record(tile[128..]);
                    break;
                default:throw new Exception("duplicate or unexpected request");
            }
        }
        void Status(int code){var b=new byte[8];Put16(b,0,6);Put32(b,4,code);Push(b);}
        void CheckRecord(byte[] b,string expected){
            Require(U16(b)==b.Length-2&&peer.Decode(b[2..]).SequenceEqual(Hex(expected)),"request");
        }
        void Record(byte[] body){
            using var stream=new MemoryStream();
            peer.wire=stream;peer.Send(body);Push(stream.ToArray());
        }
        public override bool CanRead=>true;
        public override bool CanWrite=>true;
        public override bool CanSeek=>false;
        public override long Length=>throw new NotSupportedException();
        public override long Position{get=>throw new NotSupportedException();set=>throw new NotSupportedException();}
        public override long Seek(long n,SeekOrigin o)=>throw new NotSupportedException();
        public override void SetLength(long n)=>throw new NotSupportedException();
        public override void Flush(){}
        protected override void Dispose(bool d){if(d){peer.Dispose();inbox.Clear();}base.Dispose(d);}
    }
    public static string Suite(){
        using var pair=RSA.Create(2048);
        string pin=Convert.ToHexString(SHA256.HashData(pair.ExportSubjectPublicKeyInfo()));
        var checks=new Dictionary<string,string>{
            ["only33"]="ok",["mixed"]="ok",["reverse"]="ok",["pkcs1"]="ok",["pending"]="ok",
            ["early-empty"]="ok",["simple"]="ok",["only30"]="type33",["none"]="type33",["version"]="banner",
            ["wrong-key"]="pin",["bad-length"]="key_length",["denied"]="login_rejected_1",
            ["other"]="other_console",["observe"]="control_unavailable",["pending-denied"]="console_not_granted",
            ["stalled"]="console_pending",["early-pixels"]="pre_encoding_0",["keys-only"]="no_full_encryption",
            ["empty"]="no_metadata",["timeout"]="incomplete",["huge"]="geometry",["partial"]="partial_tile",
            ["overlap"]="partial_tile",["resize"]="resize",["truncated"]="incomplete"
        };
        var report=new List<object>();
        foreach(var (mode,expected) in checks){
            using var p=new DisplayProbe();
            var peer=new Server(pair,mode);
            p.wire=peer;p.time=Stopwatch.StartNew();
            string result="ok";byte[] tile=null,borrowed=null;
            try{
                p.Negotiate(mode=="wrong-key"?new string('0',64):pin);
                var payload=Pack("lab-user","fixture-가!1");
                try{p.Authenticate(payload,"lab-user");}
                finally{Require(payload.All(v=>v==0),"uncleared");}
                p.Secure();p.ConfirmStream();
                p.ReadTile(bytes=>{borrowed=bytes;tile=bytes.ToArray();});
            }catch(EndOfStreamException){result="incomplete";}
             catch(InvalidDataException e){result=e.Message;}
            if(result!=expected)throw new Exception(mode+" received "+result);
            Require((tile!=null)==(expected=="ok"),"early display");
            if(tile!=null)Require(borrowed.All(v=>v==0),"wipe");
            bool beforeLogin=new[]{"only30","none","version","wrong-key","bad-length"}.Contains(mode);
            bool afterControl=new[]{"partial","overlap","resize","truncated"}.Contains(mode)||result=="ok";
            Require(peer.logins==(beforeLogin?0:1)&&peer.pixels==(afterControl?1:0),"sequence");
            report.Add(new{mode,result,peer.selected,peer.logins,peer.controls,peer.pixels,tile});
        }
        return System.Text.Json.JsonSerializer.Serialize(report);
    }
}
