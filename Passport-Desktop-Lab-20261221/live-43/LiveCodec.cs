    // RFB encoding 6 uses a single inflater for the whole connection. Never use
    // the length supplied by a peer to allocate an output buffer.
    sealed class ZBlocks : Stream {
        internal int left;
        internal Func<int,byte[]> source;
        public override int Read(byte[] dest,int off,int len){
            int n=Math.Min(65536,Math.Min(len,left));
            if(n==0)return 0;
            var b=source(n);
            try{Buffer.BlockCopy(b,0,dest,off,n);left-=n;return n;}
            finally{Array.Clear(b);}
        }
        public override bool CanRead=>true;
        public override bool CanSeek=>false;
        public override bool CanWrite=>false;
        public override long Length=>throw new NotSupportedException();
        public override long Position{get=>throw new NotSupportedException();set=>throw new NotSupportedException();}
        public override long Seek(long a,SeekOrigin b)=>throw new NotSupportedException();
        public override void Flush(){}
        public override void SetLength(long n)=>throw new NotSupportedException();
        public override void Write(byte[] d,int o,int n)=>throw new NotSupportedException();
    }
    sealed class ZReader:IDisposable{
        readonly ZBlocks blocks=new ZBlocks();
        readonly System.IO.Compression.ZLibStream decoder;
        internal ZReader(Func<int,byte[]> source){
            blocks.source=source;
            decoder=new System.IO.Compression.ZLibStream(blocks,System.IO.Compression.CompressionMode.Decompress);
        }
        internal void Start(int size,int expected){
            Require(blocks.left==0&&size>0&&size<=expected+expected/100+65536,"zlib_length");
            blocks.left=size;
        }
        internal void Read(Span<byte> dest)=>decoder.ReadExactly(dest);
        internal void End()=>Require(decoder.ReadByte()==-1&&blocks.left==0,"zlib_boundary");
        public void Dispose(){decoder.Dispose();blocks.Dispose();}
    }
    int zlibRects,rawRects,metadata;
    long payloadBytes,readTicks,scaleTicks,wireBytes;
    long waitTicks,initialWait;
    readonly List<int> assemblyMs=new List<int>();
    static readonly byte[] liveEncodings=Hex("0200000500000006ffffff0100000000ffffff2100000451");
    byte[] Incremental(){
        var request=Hex("03010000000000000000");
        Put16(request,6,width);Put16(request,8,height);
        return request;
    }
    readonly List<int> updateMs=new List<int>();
    static int Percentile(List<int> samples,int pct) {
        if(samples.Count==0)return 0;
        samples.Sort();
        return samples[(int)Math.Ceiling(pct/100.0*samples.Count)-1];
    }
    // Check for the already independently verified dimensions and 2x scale.
    // Do not emit unknown fields, display identifiers or opaque payloads.
    void Geometry(int w,int h){
        int n=U16(Data(2));
        Require(n>0&&n<=4096,"display_info_length");
        var b=Data(n);
        try{
            if(metadata++>0)return;
            var s=b.AsSpan();
            bool big=s.IndexOf(Hex("4000000000000000"))>=0;
            bool little=s.IndexOf(Hex("0000000000000040"))>=0;
            bool pair=s.IndexOf(Hex("14000b40"))>=0||s.IndexOf(Hex("0000140000000b40"))>=0||
                      s.IndexOf(Hex("0014400b"))>=0||s.IndexOf(Hex("00140000400b0000"))>=0;
            Note($"displayInfo=1105 length={n} headerMatches={w==width&&h==height} pixelPair={pair} candidate2xBE={big} candidate2xLE={little}");
        }finally{Array.Clear(b);}
    }
    int cornerProbes,targetRequests,cornerOnly;
    public static bool Repair;
    public static bool Wide;
    int overlayHits,wholeOverlayHits,visibleFixes;
    public static bool Settle;
    byte[] recentRefresh;
    long recentAt;
    int quietCount,quietRequests;
    // Restrict follow-up work to a recently damaged region while the network
    // is quiet. The normal incremental request stays outstanding while waiting.
    void QuietRefresh(){
        if(!Settle||repairPending||recentRefresh==null||quietCount>=2||at!=pending.Length||
           !(wire is NetworkStream network)||quietRequests>=96)return;
        long due=Math.Max(recentAt+(quietCount==0?195:535),time.ElapsedMilliseconds+85);
        if(due>recentAt+1000)return;
        while(!closing&&MillisLeft>0&&!network.DataAvailable){
            if(time.ElapsedMilliseconds>=due){
                if(time.ElapsedMilliseconds>recentAt+1000)return;
                Send(recentRefresh);
                quietRequests++;quietCount++;
                repairPending=true;
                break;
            }
            System.Threading.Thread.Sleep(4);
        }
    }
    int repairs,repairChanged;
    long lastRepair=-1000,repairBytes;
    bool repairPending;
    // Independent of the source, marker location, clock sync and instrumentation.
    // One bounded, non-incremental refresh near a small damaged rectangle.
    // The response to a refresh must not trigger another refresh.
    byte[] LocalRefresh(int x,int y,int w,int h){
        if(w>1600||h>1600||w*h>512*1024)return null;
        int padX=w>=h?640:384,padY=w>=h?384:640;
        if(Wide){
            // Extend horizontally across nearby columns even for a tall, thin
            // change. Clip to the physical desktop and cap decoded pixel work.
            padX=width/4;
            padY=Math.Min(256,Math.Max(96,(3*1024*1024/(w+2*padX)-h)/2));
        }
        int left=Math.Max(x-padX,0),top=Math.Max(y-padY,0);
        int rw=Math.Min(width,x+w+padX)-left;
        int rh=Math.Min(height,y+h+padY)-top;
        if(rw*rh>3*1024*1024)return null;
        var q=Hex("03000000000000000000");
        Put16(q,2,left);Put16(q,4,top);Put16(q,6,rw);Put16(q,8,rh);
        return q;
    }
    long targetAt;
    // Diagnostic only. The corner is unrelated to the test marker. The targeted
    // requests are deliberately limited to the known test chart for comparison.
    void TrialWait(){
        if(!IdleTrial||trialPart!=1||cornerProbes>=80||at!=pending.Length||!(wire is NetworkStream network))return;
        var waited=Stopwatch.StartNew();
        while(!closing&&trialPart==1&&MillisLeft>0&&!network.DataAvailable){
            if(waited.ElapsedMilliseconds>=145){
                Send(Hex("03000000000000080008"));cornerProbes++;break;
            }
            System.Threading.Thread.Sleep(4);
        }
    }
    void NextRequest(){
        if(IdleTrial&&trialPart==2&&targetRequests<80){
            int wait=(int)(targetAt-time.ElapsedMilliseconds);
            if(wait>0)System.Threading.Thread.Sleep(Math.Min(125,wait));
            if(closing||MillisLeft==0)return;
            targetAt=time.ElapsedMilliseconds+125;
            var q=Incremental();
            q[1]=0;Put16(q,2,1504);Put16(q,4,1344);Put16(q,6,2112);Put16(q,8,192);
            Send(q);targetRequests++;
        }else Send(Incremental());
    }
    void Delta(byte[] raw,ZReader z,byte[] scratch){
        if(stages==null){ReadUpdate(raw,z,scratch);return;}
        stages.Move(Step.Work,ClockMs());
        try{ReadUpdate(raw,z,scratch);}
        finally{stages.Move(Step.Gap,ClockMs());}
    }
    void ReadUpdate(byte[] raw,ZReader z,byte[] scratch){
        remainingRecords=512+(width*height*4+8191)/8192;
        long start=Stopwatch.GetTimestamp();
        TrialWait();
        QuietRefresh();
        WaitOrSweep();
        int tag;
        if(PushCompare){
            if(!AwaitPushData())return;
            tabFeed?.BeginUpdate(at<pending.Length,wire as ReadAhead);
            tag=ReadPushTag();
            firstPixelHeader=ClockMs();
            stages?.Move(Step.Work,firstPixelHeader);
            if(HandlePushControl(tag))return;
        }else{
            tag=Data(1)[0];
            for(int bell=0;tag==2&&bell<8;bell++)tag=Data(1)[0];
        }
        Require(tag==0,"message_"+tag);
        int count=U16(Data(3),1);
        Require(count<=512,"rect_count");
        long first=Stopwatch.GetTimestamp();
        // One future request at most. Never issue one for a second time while
        // the server is still waiting for a screen change.
        bool refreshReply=repairPending;
        bool bandReply=bandPending;
        bandPending=false;
        repairPending=false;
        bool tryRepair=!SuppressPolling&&Repair&&!refreshReply&&count==1&&(Adaptive||time.ElapsedMilliseconds-lastRepair>=(Settle||Wide?160:280));
        bool defer=tryRepair||IdleTrial&&(trialPart==1||trialPart==2);
        if(!SuppressPolling&&!defer&&count>0&&!closing&&MillisLeft>0)NextRequest();
        var dirty=new List<(int X,int Y,int W,int H)>();
        int area=0;
        int firstChanged=height,endChanged=0;
        bool covers=false;
        bool coversFull=false;
        ushort chartMask=0;
        bool completeRectangle=false;
        long total=0;
        for(int i=0;i<count;i++){
            var hdr=Data(12);
            int x=U16(hdr),y=U16(hdr,2),w=U16(hdr,4),h=U16(hdr,6),enc=U32(hdr,8);
            if(IdleTrial&&count==1&&x==0&&y==0&&w<=10&&h<=10)cornerOnly++;
            if(enc==-223){Require(x==0&&y==0&&w==width&&h==height,"size_changed");continue;}
            if(enc==1105){
                Geometry(w,h);
                if(LongChart&&tabFeed?.Chart!=null)
                    Console.Error.WriteLine($"screenEvent {tabFeed.Serial} {time.ElapsedMilliseconds} 1");
                continue;
            }
            if(MvsTrial&&enc==1011){
                Require(x+w<=width&&y+h<=height,"mvs_bounds");
                ReadMvs(x,y,w,h,raw,dirty,ref total,ref area,i+1==count);
                chartMask|=ChartCoverage(x,y,w,h);
                continue;
            }
            Require(enc==6||enc==0,"encoding_"+enc);
            Require(w>0&&h>0&&x+w<=width&&y+h<=height,"bounds");
            if(Paired){
                chartMask|=ChartCoverage(x,y,w,h);
                completeRectangle|=x==0&&y==0&&w==width&&h==height;
            }
            if(tryRepair&&!closing&&MillisLeft>0){
                byte[] q=Adaptive?plan.Damage(x,y,w,h,time.ElapsedMilliseconds):LocalRefresh(x,y,w,h);
                if(q!=null){
                    Send(q);lastRepair=time.ElapsedMilliseconds;
                    repairPending=true;repairs++;
                    if(Settle){recentRefresh=q;recentAt=lastRepair;quietCount=0;}
                }else Send(Incremental());
                defer=false;
            }
            if(Settle&&!refreshReply&&w*h>2*1024*1024)recentRefresh=null;
            if(x<3584&&x+w>1536&&y<1504&&y+h>1376)covers=true;
            if(x<=1536&&x+w>=3584&&y<=1376&&y+h>=1504)coversFull=true;
            int bytes=w*h*(Rgb565?2:4);
            long startBytes=total;
            area+=w*h;
            Require(area<=width*height,"area");
            bool compressed=enc==6;
            if(compressed){
                int size=U32(Data(4));
                z.Start(size,bytes);
                total+=size;zlibRects++;
            }else{total+=bytes;rawRects++;}
            Require(total<=raw.Length+1024*1024,"payload_limit");
            bool changed=false;
            int rowBytes=w*(Rgb565?2:4),rowsPerChunk=scratch.Length/rowBytes;
            for(int row=0;row<h;){
                int rows=Math.Min(h-row,rowsPerChunk);
                int n=rows*rowBytes;
                byte[] b=compressed?scratch:Data(n);
                try{
                    if(compressed)z.Read(b.AsSpan(0,n));
                    for(int j=0;j<rows;j++){
                        Span<byte> src=b.AsSpan(j*rowBytes,rowBytes);
                        Span<byte> dst=raw.AsSpan(((y+row+j)*width+x)*4,w*4);
                        bool lineChanged=Rgb565?Expand565(src,dst):!src.SequenceEqual(dst);
                        if(lineChanged){
                            if(!Rgb565)src.CopyTo(dst);
                            changed=true;
                            if(Focused){
                                firstChanged=Math.Min(firstChanged,y+row+j);
                                endChanged=Math.Max(endChanged,y+row+j+1);
                            }
                        }
                    }
                }finally{Array.Clear(b,0,n);}
                row+=rows;
            }
            if(compressed)z.End();
            // The tab worker owns MVS reference pixels. Its copy can differ
            // from a previous Raw tile even when our local Raw cache matches.
            tabFeed?.Raw(x,y,w,h,raw);
            if(changed&&(nativePipe!=null||SparseMvs))ImportPixels(x,y,w,h,raw);
            if(RepairWindow)repairStrips.Accept(time.ElapsedMilliseconds,width,height,x,y,w,h,total-startBytes);
            if(Rgb565&&compressed&&zlibRects==1)Note("verifiedBytesPerPixel=2");
            rawBytes+=bytes;
            if(changed)dirty.Add((x,y,w,h));
        }
        Remaining();
        if(tabFeed!=null){
            if(tabFeed.Commit()){
                controlsInRow=0;
                pushLastPixel=time.ElapsedMilliseconds;
            }
            return;
        }
        if(MeasureQueue)ObserveNextMessage();
        long got=Stopwatch.GetTimestamp();
        payloadBytes+=total;
        if(area==0){if(!SuppressPolling&&(count==0||defer)&&!closing&&MillisLeft>0)NextRequest();return;}
        if(PushCompare){
            controlsInRow=0;
            beforeScale=ClockMs();
            if(pushing){pushPixels++;pushLastPixel=time.ElapsedMilliseconds;}
            else if(PullMode)pull.Picture(time.ElapsedMilliseconds);
        }
        if(Focused){
            if(!completeRectangle&&endChanged-firstChanged>=height/3)lastLargeChange=time.ElapsedMilliseconds;
            if(Transition)motion.Observe(time.ElapsedMilliseconds,Math.Max(0,endChanged-firstChanged),height,completeRectangle);
            if(bandReply){band.Debit(total);regionalReturns++;regionalBytes+=total;}
            if(firstChanged<endChanged)band.Observe(firstChanged,endChanged,height,time.ElapsedMilliseconds);
        }
        if(refreshReply){
            repairBytes+=total;
            if(Adaptive)plan.Charge((int)total);
            if(dirty.Count>0)repairChanged++;
            if(Measuring&&covers)overlayHits++;
            if(Measuring&&coversFull)wholeOverlayHits++;
        }
        stages?.Move(Step.Lock,ClockMs());
        lock(imageLock){
            stages?.Move(Step.Image,ClockMs());
            if(dirty.Count>0){
                foreach(var r in dirty)Scale(raw,r.X,r.Y,r.W,r.H);
                int old=activeMark;
                AuditRaw(raw);
                Detect();
                if(PushCompare&&activeMark>0&&activeMark!=old)markerPaths[markSince]=(firstPixelHeader,beforeScale,currentQueue);
                if(refreshReply&&activeMark>0&&activeMark!=old)visibleFixes++;
                changes++;
            }
            generation++;
            if(Measuring)updates.Add((ClockMs(),covers,activeMark));
            if(Paired){
                if(dirty.Count>0)lastActivity=time.ElapsedMilliseconds;
                if(completeRectangle){fullReplies++;fullPayload+=total;}
                double stamp=ClockMs();
                if(Repeats>0)cycleTraffic.Add((stamp,total));
                else byArm[fullOnIdle?1:0]+=total;
                trace.Add((stamp,chartMask,activeMark,completeRectangle));
            }
            stages?.Move(Step.Work,ClockMs());
        }
        if(Adaptive&&dirty.Count>0)ReadyToPaint();
        readTicks+=got-start;
        initialWait+=first-start;
        scaleTicks+=Stopwatch.GetTimestamp()-got;
        updateMs.Add((int)Stopwatch.GetElapsedTime(start).TotalMilliseconds);
        assemblyMs.Add((int)Stopwatch.GetElapsedTime(first).TotalMilliseconds);
        if(MeasureQueue)ObserveNextMessage();
        if(!SuppressPolling&&defer&&!closing&&MillisLeft>0)NextRequest();
    }
