    // The same authenticated RFB reader is used by the isolated tab and
    // the standalone viewer. No password, metadata, paths or logs in the pipe.
    public static bool TabOutput;
    TabWriter tabFeed;
    sealed class TabWriter:IDisposable {
        readonly Stream output;
        readonly int stride;
        readonly byte[] packet;
        int cursor=8,count;
        internal readonly bool Timed=Environment.GetEnvironmentVariable("PASSPORT_LAB_STAGES")=="1";
        long firstMs,queueAge;
        int serial;
        internal void BeginUpdate(bool pendingData,ReadAhead reader){
            if(!Timed)return;
            firstMs=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            double head=pendingData?0:reader?.HeadPublishedMs??0;
            queueAge=head>0?Math.Max(0,(long)(ClockMs()-head)):-1;
        }
        static void Put(byte[] dest,int offset,int value)=>
            System.Buffers.Binary.BinaryPrimitives.WriteInt32LittleEndian(dest.AsSpan(offset),value);
        internal TabWriter(int w,int h,bool half,Stream output){
            Require(w>=1&&h>=1&&w<=5120&&h<=2880&&output.CanWrite,"tab_geometry");
            this.output=output;
            stride=w*4;
            packet=new byte[checked(stride*h+1048576+512*24+8)];
            byte[] start=new byte[16];
            Put(start,0,0x34375250);Put(start,4,w);Put(start,8,h);Put(start,12,half?1:0);
            output.Write(start);
            output.Flush();
        }
        void Begin(int x,int y,int w,int h,int type,int bytes){
            Require(count<512&&bytes>0&&cursor<=packet.Length-bytes-24,"tab_limit");
            Put(packet,cursor,x);Put(packet,cursor+4,y);
            Put(packet,cursor+8,w);Put(packet,cursor+12,h);
            Put(packet,cursor+16,type);Put(packet,cursor+20,bytes);
            cursor+=24;count++;
        }
        internal void Mvs(int x,int y,int w,int h,byte[] bytes){
            Begin(x,y,w,h,1011,bytes.Length);
            Buffer.BlockCopy(bytes,0,packet,cursor,bytes.Length);
            cursor+=bytes.Length;
        }
        internal void Raw(int x,int y,int w,int h,byte[] frame){
            Begin(x,y,w,h,0,checked(w*h*4));
            for(int row=0;row<h;row++){
                Buffer.BlockCopy(frame,(y+row)*stride+x*4,packet,cursor,w*4);
                cursor+=w*4;
            }
        }
        // Only complete, validated updates become visible downstream.
        internal bool Commit(){
            if(count==0)return false;
            Put(packet,0,cursor-4);Put(packet,4,count);
            if(Timed){
                long end=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                Console.Error.WriteLine($"receive {++serial} {(firstMs>0?firstMs:end)} {end} {queueAge}");
            }
            output.Write(packet,0,cursor);
            output.Flush();
            Array.Clear(packet,0,cursor);
            cursor=8;count=0;
            return true;
        }
        internal void Complete(){
            Require(count==0,"partial_tab_message");
            output.Write(new byte[4]);output.Flush();
        }
        public void Dispose(){Array.Clear(packet);}
    }
    void StreamToTab(){
        Require(WholeDisplay&&width==5120&&height==2880&&PushCompare&&MvsTrial&&MatchedPush&&Rgb565&&
                !Measuring&&!ComparePipeline&&!PaceTrial&&!SparseMvs&&NativeWorker==null,"tab_mode");
        ReadSecureArea(true,null,false,Geometry);
        ReadSecureArea(false,(w,h,raw)=>{
            Require(w==width&&h==height,"tab_shape");
            using var output=Console.OpenStandardOutput();
            using var channel=new TabWriter(w,h,true,output);
            tabFeed=channel;
            var scratch=new byte[262144];
            using var z=new ZReader(Data);
            try{
                tabFeed.Raw(0,0,w,h,raw);
                tabFeed.Commit();
                time.Restart();
                liveActive=true;
                AttachReader();
                Send(request565);
                pushing=true;
                ActivateMvs();
                try{while(!closing&&MillisLeft>0)Delta(raw,z,scratch);}
                catch(InvalidDataException e)when(MillisLeft==0&&e.Message=="deadline"){}
                tabFeed.Complete();
            }finally{
                closing=true;tabFeed=null;
                Array.Clear(scratch);
                wire.Dispose();
            }
        },true,Geometry);
    }
    public static void TabFixture(int frames){
        Require(TabOutput&&PushCompare&&MvsTrial&&Rgb565&&frames>=1&&frames<=4096,"fixture_mode");
        const int w=321,h=181;
        using var test=new DisplayProbe{time=Stopwatch.StartNew(),wire=new MemoryStream(),width=w,height=h,
            mvsArmed=true,pushing=true};
        using var output=Console.OpenStandardOutput();
        using var writer=new TabWriter(w,h,false,output);
        test.tabFeed=writer;
        using var z=new ZReader(test.Data);
        using var stream=new MemoryStream();
        using var deflate=new System.IO.Compression.ZLibStream(stream,System.IO.Compression.CompressionLevel.Fastest,true);
        var raw=new byte[w*h*4];
        var scratch=new byte[4096];
        try{
            for(int i=0;i<raw.Length;i+=4){raw[i]=30;raw[i+1]=57;raw[i+2]=83;raw[i+3]=255;}
            writer.Raw(0,0,w,h,raw);
            for(int i=1;i<=frames;i++){
                string m=i==1?"000f1900000958368001ca56d0":i%2==0?"010e1340a9436bb398":"010e13405286d76730";
                byte[] marker=BitConverter.GetBytes((ushort)(0xf800|(i&2047)));
                int enc=i%2==0?6:0;
                if(enc==6){
                    int pos=(int)stream.Position;
                    deflate.Write(marker);deflate.Flush();
                    marker=stream.GetBuffer().AsSpan(pos,(int)stream.Position-pos).ToArray();
                }
                string size=enc==6?marker.Length.ToString("x8"):"";
                string body=$"000000020000000000100008000003f3{m.Length/2:x8}{m}014000b400010001{enc:x8}{size}"+Convert.ToHexString(marker);
                test.pending=Hex(body);test.at=0;
                test.Delta(raw,z,scratch);
                Require(test.at==test.pending.Length&&test.sent==0,"tab_boundary");
                Array.Clear(test.pending);
                System.Threading.Thread.Sleep(27);
            }
            writer.Complete();
        }finally{Array.Clear(raw);Array.Clear(scratch);}
    }
