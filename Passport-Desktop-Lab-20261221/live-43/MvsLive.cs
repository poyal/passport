    public static bool MvsTrial;
    public static bool SparseMvs;
    public static bool FastMvs,BufferedReader;
    public static bool ComparePipeline;
    public static bool FourWay;
    volatile int pipelineRoundReady;
    static bool TilesFor(int round)=>FourWay?round==2||round==3:PushArm(round);
    static string PipelineLabel(int round)=>PushArm(round)?(TilesFor(round)?"both":"reader"):(TilesFor(round)?"fast":"base");
    volatile bool pipelineSwitched;
    readonly object changeReader=new object();
    public static string DecoderHost,DecoderScript,DecoderRoot;
    public static byte[] TextPattern;
    volatile bool mvsArmed;
    // Keep the negotiated 565 format for any ordinary Zlib/Raw fallback.
    // MVS carries its own quantization and color information.
    static readonly byte[] preferMvs=Hex("02000006000003f300000006ffffff0100000000ffffff2100000451");
    MvsPipe decoderPipe;
    int mvsFull,mvsPart,mvsQuant;
    long mvsBytes,decoderUs,bridgeTicks;
    int fullStart,partStart,quantStart,zlibStart,rawStart;
    long byteStart,decoderStart,bridgeStart;
    sealed class MvsPipe:IDisposable{
        readonly Process worker;
        internal (long bytes,int handles) Resources(){
            worker.Refresh();return (worker.PrivateMemorySize64,worker.HandleCount);
        }
        readonly Stream input,output;
        readonly System.Threading.Timer watch;
        readonly byte[] reply=new byte[16],request=new byte[12];
        readonly bool sparse;
        public MvsPipe(bool sparse=false){
            this.sparse=sparse;
            Require(!sparse||(!FastMvs&&!ComparePipeline),"sparse mode");
            var info=new ProcessStartInfo(DecoderHost){UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,WorkingDirectory=DecoderRoot};
            info.Environment.Clear();
            info.Environment["SystemRoot"]=Environment.GetEnvironmentVariable("SystemRoot");
            info.Environment["NODE_DISABLE_COMPILE_CACHE"]="1";
            string adapter=Path.Combine(Path.GetDirectoryName(DecoderScript),"offline-63");
            if(sparse)info.ArgumentList.Add("--allow-fs-read="+adapter);
            if(FastMvs||sparse)info.ArgumentList.Add("--allow-fs-read="+Path.Combine(Path.GetDirectoryName(DecoderScript),"offline-58","mvs-fast.mjs"));
            foreach(var arg in new[]{"--permission","--allow-fs-read="+DecoderRoot,"--no-addons",
                "--disable-proto=throw","--disallow-code-generation-from-strings",DecoderScript,
                sparse?Path.Combine(adapter,"adapter.mjs"):Path.Combine(DecoderRoot,"ard","decoders","mvs.js")})info.ArgumentList.Add(arg);
            if(sparse){
                info.ArgumentList.Add("sparse63");
                info.ArgumentList.Add(Path.Combine(DecoderRoot,"ard","decoders","mvs.js"));
            }
            if(FastMvs)info.ArgumentList.Add(ComparePipeline?"switch-tiles":"fast-tiles");
            worker=Process.Start(info);
            input=worker.StandardInput.BaseStream;output=worker.StandardOutput.BaseStream;
            watch=new System.Threading.Timer(_=>{try{if(!worker.HasExited)worker.Kill();}catch{}},null,5000,-1);
            try{
                output.ReadExactly(reply,0,4);
                Require(U32(reply)==0x4d565331,"worker_init");
                watch.Change(-1,-1);
                Note("decoderPid="+worker.Id);
            }catch{Dispose();throw;}
        }
        public bool FastActive {get;private set;}
        public void Import(int x,int y,int w,int h,byte[] raw,int stride){
            Require(sparse&&x>=0&&y>=0&&w>0&&h>0&&x+w<=stride&&stride<=5120&&
                h+y<=2880&&4*(y+h)*stride<=raw.Length,"sparse rows");
            Put16(request,0,x);Put16(request,2,y);Put16(request,4,w);Put16(request,6,h);
            BinaryPrimitives.WriteUInt32BigEndian(request.AsSpan(8),0x80000000u|(uint)(4*w*h));
            watch.Change(6000,-1);
            try{
                input.Write(request);
                for(int j=y;j<y+h;j++)input.Write(raw,4*(j*stride+x),4*w);
                input.Flush();output.ReadExactly(reply,0,4);
                Require(U32(reply)==0x52474241,"sparse sync");
            }finally{watch.Change(-1,-1);}
        }
        public void SwitchFast(bool fast=true){
            Require(ComparePipeline,"pipeline_mode");
            watch.Change(5000,-1);
            try{
                var command=new byte[12];command[0]=fast?(byte)0:(byte)1;
                input.Write(command);input.Flush();output.ReadExactly(reply,0,4);
                Require(U32(reply)==(fast?0x4d565332:0x4d565330),"pipeline_ack");
                FastActive=fast;
            }finally{watch.Change(-1,-1);}
        }
        public void Dispose(){
            try{
                input.Dispose();
                if(!worker.WaitForExit(1500)){worker.Kill();worker.WaitForExit(2000);}
                Require(worker.HasExited,"worker_alive");
                Note($"decoderClosed={worker.Id} status={worker.ExitCode}");
            }finally{watch.Dispose();output.Dispose();worker.Dispose();}
        }
        public (int x,int y,int w,int h,int us) Apply(int x,int y,int w,int h,byte[] body,byte[] raw,int stride){
            Require(x>=0&&y>=0&&w>=0&&h>=0&&w<=5120-x&&h<=2880-y,"mvs_geometry");
            Require(body.Length>0&&body.Length<=32*1024*1024,"mvs_limit");
            int kind=body[0];
            Require(kind==2?body.Length==129:w*h>0&&(kind==0?body.Length>=8:kind==1&&body.Length>=6),"mvs_type");
            if(kind==0){
                int offset=body[3]*65536+body[4]*256+body[5];
                Require(offset>=6&&offset<=body.Length,"mvs_offset");
            }
            Put16(request,0,x);Put16(request,2,y);Put16(request,4,w);Put16(request,6,h);
            BinaryPrimitives.WriteInt32BigEndian(request.AsSpan(8),body.Length);
            watch.Change(6000,-1);
            try{
                input.Write(request);input.Write(body);input.Flush();
                output.ReadExactly(reply);
                Require(reply[0]==kind&&reply[1]==0,"mvs_decode_"+kind);
                int a=U16(reply,4),b=U16(reply,6),cw=U16(reply,8),ch=U16(reply,10),us=U32(reply,12);
                if(cw==0&&ch==0){Require(kind!=0,"mvs_empty");return(0,0,0,0,us);}
                Require(kind!=2&&a>=x&&b>=y&&cw>0&&ch>0&&a+cw<=x+w&&b+ch<=y+h,"mvs_output");
                Require(stride>=a+cw&&raw.Length>=4*stride*(b+ch),"mvs_buffer");
                if(a==0&&cw==stride)output.ReadExactly(raw,4*b*stride,4*ch*stride);
                else for(int j=b;j<b+ch;j++)output.ReadExactly(raw,4*(j*stride+a),cw*4);
                for(int j=b;j<b+ch;j++)SwizzleRow(raw.AsSpan(4*(j*stride+a),4*cw));
                return (a,b,cw,ch,us);
            }finally{watch.Change(-1,-1);}
        }
    }
    public static void CheckDecoder(){
        using var worker=new MvsPipe();
        byte[] raw=new byte[16*8*4];
        var r=worker.Apply(0,0,16,8,Hex("000f1900000958368001ca56d0"),raw,16);
        Require(r.w==16&&r.h==8&&raw[0]==148&&raw[1]==148&&raw[2]==148&&raw[508]==148,"mvs_known_gray");
        if(ComparePipeline){
            worker.SwitchFast();
            worker.Apply(0,0,16,8,Hex("010e1340a9436bb398"),raw,16);
            Require(raw[2]==151&&raw[1]==147&&raw[34]==148,"pipeline_delta");
            if(FourWay)worker.SwitchFast(false);
            worker.Apply(0,0,16,8,Hex("010e13405286d76730"),raw,16);
            Require(raw[2]==148&&raw[1]==148,"pipeline_restore");
            if(FourWay){
                Require(!worker.FastActive&&string.Join(",",Enumerable.Range(1,4).Select(PipelineLabel))=="base,fast,both,reader","pipeline_order");
                worker.SwitchFast();
                worker.Apply(0,0,16,8,Hex("010e1340a9436bb398"),raw,16);
                Require(raw[2]==151&&raw[1]==147&&raw[34]==148,"pipeline_reentry");
                worker.SwitchFast(false);
                worker.Apply(0,0,16,8,Hex("010e13405286d76730"),raw,16);
                Require(raw[2]==148&&raw[1]==148,"pipeline_second_restore");
                Note("fourWayReferences=verified");
            }
            Note("pipelineReferences=verified");
        }
        if(PaceTrial){
            // Synthetic 16x8 MVS base, Cr step, restoration. Compare raw BGR
            // and the reduced pixels through the same Delta path as live data.
            static string Wrap(string body)=>"000000010000000000100008000003f3"+(body.Length/2).ToString("x8")+body;
            using var fake=new DisplayProbe{time=Stopwatch.StartNew(),wire=new MemoryStream(),
                decoderPipe=worker,mvsArmed=true,cycle=1,width=16,height=8,scaled=new byte[2560*4*4]};
            using var z=new ZReader(fake.Data);
            var frame=new byte[512];var scratch=new byte[128];
            bool prior=PushCompare;
            try{
                PushCompare=true;fake.pull.Start(0);
                fake.pending=Hex(Wrap("000f1900000958368001ca56d0")+Wrap("010e1340a9436bb398")+Wrap("010e13405286d76730"));
                fake.Delta(frame,z,scratch);
                Require(fake.scaled[2]==148&&fake.pull.Pictures==1&&fake.at<fake.pending.Length,"pull_mvs_base");
                if(MeasureQueue)Require(fake.backlog.HasSample&&fake.currentQueue.Origin==0,"mvs_queue_base");
                fake.Delta(frame,z,scratch);
                Require(frame[0]==148&&frame[1]==147&&frame[2]==151&&fake.scaled[2]==151&&
                    fake.scaled[18]==148&&fake.pull.Pictures==2,"pull_mvs_color");
                fake.Delta(frame,z,scratch);
                Require(fake.scaled[2]==148&&fake.at==fake.pending.Length&&fake.sent==0&&fake.pull.Pictures==3&&
                    fake.pull.Next(1000,false)==1&&fake.pull.Next(1016,false)==0,"pull_mvs_restore");
                if(MeasureQueue)Require(fake.currentQueue.Origin==1&&!fake.backlog.HasSample,"mvs_queue_restore");
                fake.pushing=true;fake.cycle=3;
                fake.pending=Hex(Wrap("010e1340a9436bb398"));fake.at=0;
                fake.Delta(frame,z,scratch);
                Require(fake.pushPixels==1&&fake.sent==0&&fake.pull.Pictures==3&&fake.scaled[2]==151&&
                    fake.mvsFull==1&&fake.mvsPart==3,"push_mvs_state");
                Note("pacedDecoderFrames=4");
                if(MeasureQueue){
                    // Two rectangles in a single frame must not be mistaken for two frames.
                    string rect=Wrap("000f1900000958368001ca56d0").Substring(8);
                    fake.pending=Hex("00000002"+rect+rect);fake.at=0;
                    fake.Delta(frame,z,scratch);
                    Require(fake.currentQueue.Origin==0&&!fake.backlog.HasSample&&fake.sent==0,"mvs_queue_multirect");
                    Note("bufferedMvs=ok");
                }
            }finally{PushCompare=prior;fake.decoderPipe=null;Array.Clear(frame);Array.Clear(fake.scaled);}
        }
        int fails=0;
        foreach(var bad in new[]{"","fe0000","020000","000102ffffff0000","01000000"}){
            try{worker.Apply(0,0,16,8,Hex(bad),raw,16);}
            catch(InvalidDataException){fails++;}
        }
        Require(fails==5,"mvs_negative");
        Array.Clear(raw);Note($"decoderFixture=ok negatives={fails}");
        using var audit=new DisplayProbe();
        audit.scaled=new byte[2560*1440*4];audit.bitmapMark=1;audit.bitmapSince=1;
        audit.ScoreGlyphs();
        Require(audit.glyphScores.Count==0,"no_glyph_alignment");
        for(int i=0;i<TextPattern.Length;i++){
            int p=((768+i/320)*2560+768+i%320)*4;
            audit.scaled.AsSpan(p,3).Fill(TextPattern[i]);
        }
        audit.ScoreGlyphs();
        Require(audit.glyphScores[1]==(0,0,0,0),"glyph_identity");
        int ink=Enumerable.Range(0,TextPattern.Length).First(i=>i%320>=8&&i%320<160&&TextPattern[i]==255);
        audit.scaled.AsSpan(((768+ink/320)*2560+768+ink%320)*4,3).Clear();
        audit.bitmapSince=2;audit.ScoreGlyphs();
        Require(audit.glyphScores[2]==(1,0,1,255),"glyph_missing_pixel");
        Array.Clear(audit.scaled);Note("glyphTests=3");
        // An independently constructed MVS black/white update. One run of
        // 120 tiles, no row shortcuts. This only tests exact bitmap coding.
        var packed=new List<byte>(Hex("000f1900000a3fb3b680"));
        for(int ty=0;ty<24;ty+=8)for(int tx=0;tx<320;tx+=8){
            packed.Add(0);
            for(int y=ty;y<ty+8;y++){
                int mask=0;
                for(int x=tx;x<tx+8;x++)mask=mask*2+(TextPattern[y*320+x]>0?1:0);
                packed.Add((byte)mask);
            }
        }
        packed.Add(0x6d);
        var textBuffer=new byte[320*24*4];
        var text=worker.Apply(0,0,320,24,packed.ToArray(),textBuffer,320);
        Require(text.w==320&&text.h==24,"mvs_text_extent");
        for(int i=0;i<TextPattern.Length;i++)for(int c=0;c<3;c++)
            Require(textBuffer[4*i+c]==TextPattern[i],"mvs_text_pixel");
        Array.Clear(textBuffer);Note("bitmapGlyphRoundtrip=7680");
        // Synthetic white tile runs isolate the local transfer path. They
        // are not a proxy for desktop compression or network performance.
        foreach(var sample in new[]{(2560,1440,"000f1900000c0ff7e081b6806d"),(5120,2880,"000f1900000c0ff7c38736806d")}){
            var buf=new byte[sample.Item1*sample.Item2*4];
            var data=Hex(sample.Item3);
            if(FastPixels&&sample.Item1==5120){
                using var target=new DisplayProbe{width=5120,height=2880,scaled=new byte[2560*1440*4]};
                var combined=new[]{new List<int>(),new List<int>()};
                var decode=new[]{new List<int>(),new List<int>()};
                var js=new[]{new List<int>(),new List<int>()};
                try{
                    for(int pair=-3;pair<21;pair++)for(int order=0;order<2;order++){
                        int k=(pair&1)^order;FastPixels=k==1;
                        long begin=Stopwatch.GetTimestamp();
                        var pic=worker.Apply(0,0,5120,2880,data,buf,5120);
                        long ready=Stopwatch.GetTimestamp();
                        target.Scale(buf,0,0,5120,2880);
                        long done=Stopwatch.GetTimestamp();
                        Require(pic.w==5120&&pic.h==2880&&target.scaled.AsSpan().IndexOfAnyExcept((byte)255)<0,"solid_5k");
                        if(pair<0)continue;
                        js[k].Add(pic.us);
                        decode[k].Add((int)Stopwatch.GetElapsedTime(begin,ready).TotalMicroseconds);
                        combined[k].Add((int)Stopwatch.GetElapsedTime(begin,done).TotalMicroseconds);
                    }
                    for(int k=0;k<2;k++)Note($"combined5k={k} n=21 jsUs={Percentile(js[k],50)} decodePipeSwapUs={Percentile(decode[k],50)} totalUs={Percentile(combined[k],50)} p95Us={Percentile(combined[k],95)}");
                }finally{FastPixels=true;Array.Clear(target.scaled);Array.Clear(buf);}
                continue;
            }
            var overall=new List<int>();var core=new List<int>();
            for(int n=0;n<6;n++){
                long begin=Stopwatch.GetTimestamp();
                var pic=worker.Apply(0,0,sample.Item1,sample.Item2,data,buf,sample.Item1);
                if(n>0){
                    overall.Add((int)Math.Round(Stopwatch.GetElapsedTime(begin).TotalMilliseconds));
                    core.Add((int)Math.Round(pic.us/1000d));
                }
                Require(pic.w==sample.Item1&&pic.h==sample.Item2&&buf[0]==255&&buf[^4]==255,"solid_transfer");
            }
            Note($"solidWidth={sample.Item1} samples=5 coreMs={Percentile(core,50)} pipeAndDecodeMs={Percentile(overall,50)}");
            Array.Clear(buf);
        }
    }
    void ActivateMvs(){
        Require((pushing||PullMode||ComparePipeline)&&!pushFallback&&enabled&&Rgb565&&!mvsArmed,"mvs_state");
        if(tabFeed==null&&nativePipe==null&&decoderPipe==null)decoderPipe=new MvsPipe();
        Send(preferMvs);
        var q=Incremental();q[1]=0;Send(q);
        if(PullMode)pull.Start(time.ElapsedMilliseconds);
        else if(DeferFirstSubscription){
            Require(TabOutput&&tabFeed?.Chart!=null&&LongChart&&pushing&&pushEnables==0,"deferred_subscription");
            pushLastPixel=pushLastEnable=time.ElapsedMilliseconds;
        }
        else {EnablePush();pushLastPixel=pushLastEnable;pushing=true;}
        mvsArmed=true;
        Note("mvsOffered=1011");
    }
    void ReadMvs(int x,int y,int w,int h,byte[] raw,List<(int X,int Y,int W,int H)> dirty,ref long total,ref int area,bool lastRect){
        Require(mvsArmed&&(tabFeed!=null||decoderPipe!=null||nativePipe!=null),"mvs_unrequested");
        int length=U32(Data(4));
        Require(length>=1&&length<=32*1024*1024&&(total+=length)<=raw.Length+1024*1024,"mvs_length");
        if(tabFeed!=null&&tabFeed.FastFeed&&length>262144){
            // Assemble chunks directly into the bounded, clear-on-dispose
            // packet. Nothing is committed until every rectangle is valid.
            int type=tabFeed.ReadLarge(x,y,w,h,length,Data);
            if(type!=2){area+=w*h;Require(area<=2*width*height,"mvs_area");}
            return;
        }
        // Data already returns an owned, clearable buffer for one chunk.
        bool direct=tabFeed!=null&&tabFeed.Pipeline&&length<=262144;
        var body=direct?Data(length):new byte[length];
        try{
            for(int i=direct?length:0;i<length;){
                var chunk=Data(Math.Min(262144,length-i));
                try{Buffer.BlockCopy(chunk,0,body,i,chunk.Length);i+=chunk.Length;}
                finally{Array.Clear(chunk);}
            }
            if(body[0]!=2){
                area+=w*h;
                Require(area<=2*width*height,"mvs_area");
            }
            if(tabFeed!=null){tabFeed.Mvs(x,y,w,h,body);return;}
            if(lastRect&&MeasureQueue)ObserveNextMessage();
            stages?.Move(Step.Mvs,ClockMs());
            long start=Stopwatch.GetTimestamp();
            var r=nativePipe==null?decoderPipe.Apply(x,y,w,h,body,raw,width):DecodeNative(x,y,w,h,body,raw);
            bridgeTicks+=Stopwatch.GetTimestamp()-start;
            stages?.Move(Step.Work,ClockMs());
            decoderUs+=r.us;mvsBytes+=length;
            if(body[0]==2)mvsQuant++;
            else if(body[0]==0)mvsFull++;
            else mvsPart++;
            if(r.w>0){dirty.Add((r.x,r.y,r.w,r.h));rawBytes+=r.w*r.h*4;}
            if(mvsFull+mvsPart==1&&body[0]!=2)Note("mvsPixels=confirmed");
        }finally{Array.Clear(body);}
    }
    readonly Dictionary<double,(int kor,int ascii,int lost,int mae)> glyphScores=new();
    // Only the synthetic strip. Require three fiducials before scoring.
    int GlyphLuma(int x,int y){
        int p=((768+y)*2560+768+x)*4;
        return (scaled[p]+2*scaled[p+1]+scaled[p+2])/4;
    }
    void ScoreGlyphs(){
        if(bitmapMark==0||glyphScores.ContainsKey(bitmapSince))return;
        if(GlyphLuma(3,3)<180||GlyphLuma(3,20)>75||GlyphLuma(316,20)<180||GlyphLuma(316,3)>75)return;
        int kor=0,ascii=0,lost=0,error=0;
        for(int y=0;y<24;y++)for(int x=8;x<312;x++){
            int expected=TextPattern[y*320+x],actual=GlyphLuma(x,y);
            error+=Math.Abs(actual-expected);
            if((actual>=128)!=(expected>=128)){
                if(x<160)kor++;else ascii++;
                if(expected!=0)lost++;
            }
        }
        glyphScores.Add(bitmapSince,(kor,ascii,lost,error));
    }
    string GlyphResult(double paint){
        var stamp=paintedMarks.FirstOrDefault(p=>p.at==paint).since;
        if(paint==0||!glyphScores.TryGetValue(stamp,out var s))return " glyph=0";
        return $" glyph=1 koreanDiff={s.kor} asciiDiff={s.ascii} lostInk={s.lost} lumaError={s.mae}";
    }
    void StartMvsStats(){
        glyphScores.Clear();
        fullStart=mvsFull;partStart=mvsPart;quantStart=mvsQuant;
        byteStart=mvsBytes;decoderStart=decoderUs;bridgeStart=bridgeTicks;
        rawStart=rawRects;zlibStart=zlibRects;
    }
    void NoteMvsStats(){
        if(ComparePipeline||nativePipe!=null)Note($"pipelineRound={Round} fastTiles={(decoderPipe?.FastActive==true?1:0)} buffered={(wire is ReadAhead?1:0)} native={(nativePipe!=null?1:0)}");
        Note($"codecRound={Round} mvsFull={mvsFull-fullStart} mvsPartial={mvsPart-partStart} quant={mvsQuant-quantStart} mvsBytes={mvsBytes-byteStart} zlib={zlibRects-zlibStart} raw={rawRects-rawStart} decodeUs={decoderUs-decoderStart} pipeAndDecodeMs={(bridgeTicks-bridgeStart)*1000/Stopwatch.Frequency}");
    }
