// One interactive, pinned Apple Screen Sharing connection. No unattended credentials.
using System;
using System.IO;
using System.Text;
using System.Net;
using System.Net.Sockets;
using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Linq;
using System.Diagnostics;

public sealed class DisplayProbe : IDisposable
{
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct Prompt {
        public int size;
        public IntPtr parent;
        public string message, caption;
        public IntPtr banner;
    }
    [DllImport("credui.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern int CredUIPromptForCredentialsW(ref Prompt ui, string target, IntPtr context,
        int error, IntPtr user, int userSize, IntPtr password, int passwordSize,
        IntPtr save, int flags);
    readonly TcpClient tcp = new TcpClient(AddressFamily.InterNetwork);
    Stream wire;
    readonly RSA rsa = RSA.Create();
    readonly Aes auth = Aes.Create(), traffic = Aes.Create();
    byte[] tiv, riv;
    uint sent, received;
    bool enabled, verifiedControl;
    int width, height;
    Stopwatch time;
    static void Note(string line) { Console.WriteLine(line); Console.Out.Flush(); }
    static void Require(bool ok, string code) { if (!ok) throw new InvalidDataException(code); }
    static int U16(byte[] b,int i=0) => BinaryPrimitives.ReadUInt16BigEndian(b.AsSpan(i));
    static int U32(byte[] b,int i=0) => BinaryPrimitives.ReadInt32BigEndian(b.AsSpan(i));
    static void Put16(byte[] b,int i,int x) => BinaryPrimitives.WriteUInt16BigEndian(b.AsSpan(i),checked((ushort)x));
    static void Put32(byte[] b,int i,int x) => BinaryPrimitives.WriteInt32BigEndian(b.AsSpan(i),x);
    static byte[] Hex(string x) => Convert.FromHexString(x);
    byte[] Read(int n) {
        Require(n>=0 && n<=1024*1024,"size");
        Require(time.ElapsedMilliseconds<26000,"deadline");
        byte[] b=new byte[n];
        wire.ReadExactly(b);
        return b;
    }
    byte[] Sized(int n) { Require(n>=0 && n<=16384,"reply");return Read(n); }
    void Check(string host,string pin) {
        Require(pin.Length==64,"reference");
        time=Stopwatch.StartNew();
        tcp.NoDelay=true; tcp.ReceiveTimeout=4700;tcp.SendTimeout=3500;
        tcp.ConnectAsync(IPAddress.Parse(host),5900).WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
        wire=tcp.GetStream();
        Require(Encoding.ASCII.GetString(Read(12))=="RFB 003.889\n","banner");
        wire.Write(Encoding.ASCII.GetBytes("RFB 003.008\n"));
        var modes=Read(Read(1)[0]);
        Require(modes.Contains((byte)33),"type33");
        wire.Write(Hex("210000000A01005253413100000000"));
        var key=Sized(U32(Read(4)));
        Require(key.Length>=7 && (U16(key)==1 || U16(key)==256) && U16(key,2)==0,"key_header");
        int n=U16(key,4);
        Require(n>0 && 6+n<=key.Length,"key_length");
        rsa.ImportSubjectPublicKeyInfo(key.AsSpan(6,n),out int parsed);
        Require(parsed==n && rsa.KeySize>=2048 && rsa.KeySize<=8192,"key_format");
        Require(CryptographicOperations.FixedTimeEquals(SHA256.HashData(rsa.ExportSubjectPublicKeyInfo()),Hex(pin)),"pin");
        Note("pin=match type=33 keyBits="+rsa.KeySize);
    }
    static byte[] Credentials(string host,string user) {
        Require(user.Length>=1 && user.Length<64,"local_username");
        var info=new Prompt{size=Marshal.SizeOf<Prompt>(),caption="Passport Lab · Mac mini 화면 공유",
            message="Mac mini 로그인 암호를 입력하세요. 저장하지 않습니다.\n"+host+" · "+user+" · 화면 암호화 확인"};
        char[] name=new char[514],secret=new char[257];
        user.CopyTo(0,name,0,user.Length);
        var a=GCHandle.Alloc(name,GCHandleType.Pinned);
        var b=GCHandle.Alloc(secret,GCHandleType.Pinned);
        try {
            // GENERIC_CREDENTIALS | DO_NOT_PERSIST | ALWAYS_SHOW_UI | KEEP_USERNAME
            int result=CredUIPromptForCredentialsW(ref info,host,IntPtr.Zero,0,a.AddrOfPinnedObject(),name.Length,
                b.AddrOfPinnedObject(),secret.Length,IntPtr.Zero,0x40000|2|0x80|0x100000);
            Require(result==0,result==1223?"cancelled":"ui_"+result);
            int k=Array.IndexOf(name,'\0'),q=Array.IndexOf(secret,'\0');
            Require(k==user.Length && name.AsSpan(0,k).SequenceEqual(user.AsSpan()),"account");
            Require(q>0 && Encoding.UTF8.GetByteCount(secret,0,q)<64 && Encoding.UTF8.GetByteCount(user)<64,"credential_size");
            byte[] blob=RandomNumberGenerator.GetBytes(128);
            blob[Encoding.UTF8.GetBytes(name,0,k,blob,0)]=0;
            blob[64+Encoding.UTF8.GetBytes(secret,0,q,blob,64)]=0;
            return blob;
        } finally { Array.Clear(secret);Array.Clear(name);a.Free();b.Free(); }
    }
    void Authenticate(byte[] blob,string user) {
        auth.KeySize=128;auth.GenerateKey();
        var key=auth.Key;
        byte[] enc,wrapped;
        try {
            enc=auth.EncryptEcb(blob,PaddingMode.None);
            wrapped=rsa.Encrypt(key,RSAEncryptionPadding.Pkcs1);
        } finally {CryptographicOperations.ZeroMemory(key);CryptographicOperations.ZeroMemory(blob);}
        var login=new byte[142+wrapped.Length];
        Put32(login,0,login.Length-4);Hex("0100525341310001").CopyTo(login,4);
        enc.CopyTo(login,12);
        BinaryPrimitives.WriteUInt16LittleEndian(login.AsSpan(140),(ushort)wrapped.Length);
        wrapped.CopyTo(login,142);wire.Write(login);
        Note("credentialSubmission=1");
        Sized(U32(Read(4)));
        int statusCode=U32(Read(4));Require(statusCode==0,"login_rejected_"+statusCode);Note("login=accepted");
        wire.WriteByte(0xc1);
        var init=Read(24);width=U16(init);height=U16(init,2);
        var name=Sized(U32(init,20));
        bool select=name.Length>=22 && name[0]==0 && (U32(name,2)&4)!=0;
        Note($"init={width}x{height} select={select}");
        if(select) {
            var info=Sized(U16(Read(2)));
            Require(info.Length>=11,"select_info");
            int end=Array.IndexOf(info,(byte)0,10);
            Require(end>10 && Encoding.UTF8.GetString(info,10,end-10)==user,"other_console");
            Note("allowedChoices="+U32(info,2));
            Require((U32(info,2)&2)!=0,"control_unavailable");
            var command=new byte[74];Put16(command,0,72);Put16(command,2,1);command[8]=1;
            Encoding.UTF8.GetBytes(user).CopyTo(command,10);
            wire.Write(command);
            var status=Sized(U16(Read(2)));
            Require(status.Length>=6 && (U32(status,2)==0 || U32(status,2)==4),"console_not_granted");
            Note("console=shared");
        }
    }
    void Enable(byte[] block) {
        Require(!enabled && block.Length==36 && U32(block)==1,"no_full_encryption");
        byte[] material=auth.DecryptEcb(block.AsSpan(4),PaddingMode.None);
        try {traffic.Key=material.AsSpan(0,16).ToArray();tiv=material[16..];riv=material[16..];}
        finally {CryptographicOperations.ZeroMemory(material);}
        enabled=true;
    }
    void Secure() {
        // No automatic updates, clipboard, extra screens, keyboard or pointer requests.
        wire.Write(Hex("0A000000020000030000044Fffffff2100000000000000002018000100ff00ff00ff100800000000120000010001000100000001"));
        Note("encryption=requested");
        for (int i=0;i<8;i++) {
            byte tag=Read(1)[0];
            Require(tag==0,"unexpected_pre_"+tag);
            int count=U16(Read(3),1);Require(count<=12,"rect_count");
            for(int j=0;j<count;j++) {
                byte[] rect=Read(12);int encoding=U32(rect,8);
                if(encoding==-223) { width=U16(rect,4);height=U16(rect,6);continue; }
                Require(encoding==1103 && j==count-1,"pre_encoding_"+encoding);
                Enable(Read(36));
                wire.Write(Hex("1200000200010000"));
                Note("fullStream=1103");
                return;
            }
        }
        throw new InvalidDataException("no_encryption");
    }
    static byte[] Checksum(uint sequence, ReadOnlySpan<byte> body) {
        Span<byte> n=stackalloc byte[4];BinaryPrimitives.WriteUInt32BigEndian(n,sequence);
        using var hash=IncrementalHash.CreateHash(HashAlgorithmName.SHA1);
        hash.AppendData(n);hash.AppendData(body);return hash.GetHashAndReset();
    }
    void Send(byte[] message) {
        Require(enabled && message.Length<=64000,"not_encrypted");
        var frame=new byte[((message.Length+37)/16)*16];
        Put16(frame,0,message.Length);message.CopyTo(frame,2);
        Checksum(sent,frame.AsSpan(0,frame.Length-20)).CopyTo(frame,frame.Length-20);
        var cipher=traffic.EncryptCbc(frame,tiv,PaddingMode.None);
        tiv=cipher[^16..];var wireFrame=new byte[cipher.Length+2];
        Put16(wireFrame,0,cipher.Length);cipher.CopyTo(wireFrame,2);wire.Write(wireFrame);sent++;
    }
    byte[] Decode(byte[] cipher) {
        Require(enabled && cipher.Length>=32 && cipher.Length%16==0,"encrypted_size");
        var frame=traffic.DecryptCbc(cipher,riv,PaddingMode.None);
        try {
            Require(CryptographicOperations.FixedTimeEquals(Checksum(received,frame.AsSpan(0,frame.Length-20)),
                frame.AsSpan(frame.Length-20)),"integrity");
            int size=U16(frame);Require(size<=frame.Length-22,"length");
            riv=cipher[^16..];received++;return frame.AsSpan(2,size).ToArray();
        } finally {CryptographicOperations.ZeroMemory(frame);}
    }
    byte[] pending=Array.Empty<byte>();
    byte[] Data(int n) {
        Require(n>=0 && n<=1024*1024,"message_size");
        var buffer=new byte[n];int offset=0;
        while(offset<n) {
            if(pending.Length==0) {
                Require(received<256,"record_limit");
                var cipher=Read(U16(Read(2)));
                pending=Decode(cipher);
            }
            int part=Math.Min(pending.Length,n-offset);
            pending.AsSpan(0,part).CopyTo(buffer.AsSpan(offset));offset+=part;
            var rest=pending[part..];Array.Clear(pending);pending=rest;
        }
        return buffer;
    }
    void ConfirmStream() {
        // In this probe, require an encrypted control message before asking for any pixels.
        // A server which sends no metadata stays unverified. Do not request a screen on timeout.
        Send(Hex("0200000200000000ffffff21"));
        var head=Data(4);
        Require(head[0]==0 && U16(head,2)<=1,"control_required");
        if(U16(head,2)==1) {
            var rect=Data(12);
            Require(U32(rect,8)==-223,"control_required");
            width=U16(rect,4);height=U16(rect,6);
        }
        Require(width>0 && height>0 && sent>0 && received>0,"desktop_not_ready");
        verifiedControl=true;
    }
    void TinyUpdate() {
        // Only a small observation area once mode 1103 is active. No pixel output or storage.
        Require(verifiedControl,"control_unverified");
        Send(Hex("03000000000000080008"));
        for(int attempt=0;attempt<8;attempt++) {
            byte tag=Data(1)[0];if(tag==2)continue;
            Require(tag==0,"post_type_"+tag);
            int count=U16(Data(3),1);Require(count<=64,"post_rectangles");
            for (int i=0;i<count;i++) {
                var rect=Data(12);
                int w=U16(rect,4),h=U16(rect,6),enc=U32(rect,8);
                if(enc==-223) {width=w;height=h;continue;}
                Require(enc==0 && w>0 && h>0 && U16(rect)+w<=8 && U16(rect,2)+h<=8,"post_encoding_"+enc);
                Array.Clear(Data(checked(w*h*4)));
                Note($"encryptedResponse=verified area={w}x{h} desktop={width}x{height}");return;
            }
        }
        throw new InvalidDataException("no_pixels");
    }
    public void Dispose() {
        Array.Clear(pending);wire?.Dispose();tcp.Dispose();rsa.Dispose();auth.Dispose();traffic.Dispose();
        if(tiv!=null)Array.Clear(tiv);if(riv!=null)Array.Clear(riv);
    }
    public static bool Run(string address,string pin,string account,bool interactive) {
        byte[] credentials=null;
        using var p=new DisplayProbe();
        try {
            if(interactive) {
                using(var preview=new DisplayProbe())preview.Check(address,pin);
                Note("prompt=local");
                credentials=Credentials(address,account);
            }
            p.Check(address,pin);
            if (!interactive)return true;
            p.Authenticate(credentials,account);
            p.Secure();p.ConfirmStream();p.TinyUpdate();
            Note("result=ok");return true;
        } catch(InvalidDataException x) {Note("stop="+x.Message);return false;}
        catch(Exception x) {Note("stop="+x.GetType().Name+"_"+(x.InnerException as SocketException)?.SocketErrorCode);return false;}
        finally { if(credentials!=null)Array.Clear(credentials); Note($"sentRecords={p.sent} verifiedRecords={p.received} inputs=0"); }
    }
}
