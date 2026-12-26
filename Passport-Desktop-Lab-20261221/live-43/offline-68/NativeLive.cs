    // One decoder and reference plane per connection. The native worker
    // receives only MVS payloads and already decoded pixels, never credentials.
    public static string NativeWorker;
    Bridge nativePipe;
    void SeedViewer(byte[] raw){
        Require(nativePipe==null&&decoderPipe==null,"duplicate decoder");
        if(SparseMvs)decoderPipe=new MvsPipe(true);
        else nativePipe=new Bridge(NativeWorker,width,height,false);
        ImportPixels(0,0,width,height,raw);
        Note(SparseMvs?"sparseDecoder=1":$"nativeBulk={(BulkCopy?1:0)}");
    }
    void ImportPixels(int x,int y,int w,int h,byte[] raw){
        if(SparseMvs){decoderPipe.Import(x,y,w,h,raw,width);return;}
        var b=nativePipe.Apply(x,y,w,h,raw,raw,width);
        Require(b.x==x&&b.y==y&&b.w==w&&b.h==h,"native import");
    }
    (int x,int y,int w,int h,int us) DecodeNative(int x,int y,int w,int h,byte[] body,byte[] raw){
        Require(body[0]<=2&&(body[0]!=2||body.Length==129),"native kind");
        var b=nativePipe.Apply(x,y,w,h,body,raw);
        Require(b.w==0?b.h==0&&body[0]!=0:body[0]!=2&&b.h>0&&b.x>=x&&b.y>=y&&
            b.x+b.w<=x+w&&b.y+b.h<=y+h,"native damage");
        return (b.x,b.y,b.w,b.h,b.us+b.displayUs);
    }
    // The real RFB parser, persistent inflater, native pipe and viewer scaler.
    // First copy the initial image. Alternate Raw and sync-flushed Zlib in
    // the same RFB message as a motion copy from the changed tile above it.
    public static void CheckNative(){
        static string Rect(int x,int y,int w,int h,int encoding,string data){
            string size=encoding==0?"":(data.Length/2).ToString("x8");
            return $"{x:x4}{y:x4}{w:x4}{h:x4}{encoding:x8}"+size+data;
        }
        const string above="000f1900000823686d";
        const int stride=16;
        bool saved=Rgb565;
        try{
            Rgb565=true;
            for(int session=0;session<2;session++){
                using var test=new DisplayProbe{time=Stopwatch.StartNew(),wire=new MemoryStream(),pushing=true,
                    mvsArmed=true,width=stride,height=16,scaled=new byte[2560*8*4]};
                var raw=new byte[16*16*4];var scratch=new byte[4096];
                for(int i=0;i<raw.Length;i+=4){raw[i]=(byte)(27+session);raw[i+3]=255;}
                using var z=new ZReader(test.Data);
                using var stream=new MemoryStream();
                using var deflate=new System.IO.Compression.ZLibStream(stream,System.IO.Compression.CompressionLevel.Fastest,true);
                void Feed(int n,string data){
                    test.pending=Hex($"0000{n:x4}"+data);test.at=0;
                    test.Delta(raw,z,scratch);
                    Require(test.at==test.pending.Length,"mixed boundary");
                }
                void AssertCopy(int x){
                    for(int j=0;j<8;j++){
                        int p=(j*stride+x)*4;
                        Require(raw.AsSpan(p,32).SequenceEqual(raw.AsSpan(p+8*stride*4,32)),"motion copy");
                    }
                    for(int j=0;j<4;j++){
                        int p=j*2560*4+x*2;
                        Require(test.scaled.AsSpan(p,16).SequenceEqual(test.scaled.AsSpan(p+4*2560*4,16)),"scale copy");
                    }
                }
                try{
                    test.SeedViewer(raw);
                    test.Scale(raw,0,0,16,16);
                    Feed(1,Rect(0,8,8,8,1011,above));
                    Require(raw[8*stride*4]==27+session,"initial seed");
                    AssertCopy(0);
                    for(int i=0;i<64;i++){
                        int x=i%4<2?0:8;
                        byte[] pixels=new byte[8*8*2];
                        for(int k=0;k<pixels.Length;k++)pixels[k]=(byte)(k+13*i);
                        int encoding=i%2==0?0:6;
                        if(encoding==6){
                            int pos=(int)stream.Position;
                            deflate.Write(pixels);deflate.Flush();
                            pixels=stream.ToArray()[pos..];
                        }
                        Feed(2,Rect(x,0,8,8,encoding,Convert.ToHexString(pixels))+Rect(x,8,8,8,1011,above));
                        AssertCopy(x);
                    }
                    Feed(1,Rect(0,0,16,8,1011,"000f1900000958368001ca56d0"));
                    Feed(1,Rect(0,0,16,8,1011,"010e1340a9436bb398"));
                    Require(raw[2]==151&&raw[1]==147&&test.scaled[2]==151,"partial refine");
                    Feed(1,Rect(0,0,16,8,1011,"010e13405286d76730"));
                    Require(raw[2]==148&&test.scaled[2]==148&&test.zlibRects==32&&test.rawRects==32&&
                        test.mvsFull==66&&test.mvsPart==2&&test.sent==0,"restore");
                    int changes=test.generation;
                    bool rejected=false;
                    try{Feed(1,Rect(0,0,8,8,1011,"03"));}
                    catch(InvalidDataException){rejected=true;}
                    Require(rejected&&test.generation==changes,"wire isolation");
                }finally{
                    test.nativePipe?.Dispose();test.decoderPipe?.Dispose();Array.Clear(raw);Array.Clear(test.scaled);
                }
            }
        }finally{Rgb565=saved;}
        Note((SparseMvs?"sparseSessions":"nativeSessions")+"=2 raw=64 zlib=64 mvsFull=132 mvsPartial=4 invalid=2");
    }
