    // The network worker receives only framebuffer updates. The UI takes the
    // latest complete image, with no unbounded queue of frames or rectangles.
    public static Action<DisplayProbe> ShowLive;
    readonly object imageLock=new object();
    byte[] scaled;
    int generation,painted,changes;
    long rawBytes;
    volatile bool closing,liveActive;
    System.Threading.Tasks.Task reader;
    // Only the isolated tab helper can select a longer, bounded live session.
    public static int TabMinutes {get;set;}
    static bool LongChart=>TabOutput&&(TabMinutes==15||TabMinutes==120);
    static int fixtureBudget;
    static int duration=>TabOutput&&fixtureBudget>0?fixtureBudget:LongChart
        ?TabMinutes*60000:Repeats>1?45000*Repeats:60000;
    public int MillisLeft=>Math.Max(0,duration-(int)time.ElapsedMilliseconds);
    public bool Finished=>MillisLeft==0||reader.IsCompleted||test?.IsCompleted==true;
    public int Frames=>System.Threading.Volatile.Read(ref generation);
    public int Deltas=>System.Threading.Volatile.Read(ref changes);
    public bool CopyLatest(IntPtr target){
        lock(imageLock){
            if(generation==painted||closing)return false;
            if(Adaptive)CopyDirty(target);else Marshal.Copy(scaled,0,target,scaled.Length);
            bitmapMark=activeMark;
            bitmapSince=markSince;
            AuditBitmap(target);
            if(MvsTrial)ScoreGlyphs();
            painted=generation;
            return true;
        }
    }
    // Recompute touched 2x2 cells including unchanged neighbours at odd edges.
    void Scale(byte[] raw,int x,int y,int w,int h){
        if(Adaptive)Dirty(x,y,w,h);
        for(int j=y/2;j<(y+h+1)/2;j++){
            int a=4*(2*j*width+2*(x/2)),b=a+4*width,o=4*(j*2560+x/2);
            int i=x/2,end=(x+w+1)/2;
            if(FastPixels&&Avx2.IsSupported&&end-i>=4){
                int n=(end-i)&~3;
                ReduceRow(raw.AsSpan(a,8*n),raw.AsSpan(b,8*n),scaled.AsSpan(o,4*n));
                i+=n;a+=8*n;b+=8*n;o+=4*n;
            }
            for(;i<end;i++,a+=8,b+=8,o+=4){
                for(int c=0;c<3;c++)
                    scaled[o+c]=(byte)((raw[a+c]+raw[a+c+4]+raw[b+c]+raw[b+c+4]+2)/4);
                scaled[o+3]=255;
            }
        }
    }
    void ReceiveLive(byte[] raw){
        var scratch=new byte[262144];
        using var z=new ZReader(Data);
        try{
            if(NativeWorker!=null||SparseMvs)SeedViewer(raw);
            if(Rgb565){
                Send(request565);
                Note("requestedPixelFormat=RGB565");
            }
            // The single-chart comparison starts in automatic mode just like
            // the tab. Do not precede it with a pair of pull-mode trials.
            if(NativeChart)pushing=true;
            if(PaceTrial||ComparePipeline)ActivateMvs();
            else {
                Send(liveEncodings);
                if(MvsTrial)StartPush();else Send(Incremental());
            }
            while(!closing&&MillisLeft>0){
                long before=time.ElapsedMilliseconds;
                Delta(raw,z,scratch);
                int delay=(int)(12-(time.ElapsedMilliseconds-before));
                if(!PacedUpdates&&delay>0)System.Threading.Thread.Sleep(delay);
            }
        }catch(Exception e)when((closing||MillisLeft==0) &&
          (e is IOException||e is ObjectDisposedException||e is InvalidDataException d&&d.Message=="deadline")){}
        finally{Array.Clear(scratch);decoderPipe?.Dispose();nativePipe?.Dispose();}
    }
    void AttachReader(){
        Require(MvsTrial&&PushCompare&&wire is NetworkStream,"read_ahead_mode");
        wire.ReadTimeout=duration;
        wire=new ReadAhead(wire,128*1024,stages!=null||tabFeed?.Timed==true);
    }
    void StreamLive(){
        if(TabOutput){StreamToTab();return;}
        Require(WholeDisplay&&width==5120&&height==2880&&ShowLive!=null,"live_display");
        ReadSecureArea(true,null,false,Geometry);
        ReadSecureArea(false,(w,h,raw)=>{
            Require(w==width&&h==height,"live_shape");
            scaled=new byte[2560*1440*4];
            try{
                Scale(raw,0,0,w,h);
                generation=1;rawBytes=raw.Length;
                wireBytes=0;
                time.Restart();
                liveActive=true;
                if(Adaptive)plan=new RefreshPlan(width,height);
                if(BufferedReader&&!ComparePipeline)AttachReader();
                reader=System.Threading.Tasks.Task.Run(()=>ReceiveLive(raw));
                if(Measuring)test=System.Threading.Tasks.Task.Run(Measure);
                try{ShowLive(this);}
                finally{
                    lock(changeReader){closing=true;}
                    try{wire.Dispose();}
                    finally{
                        try{reader.GetAwaiter().GetResult();}
                        finally{test?.GetAwaiter().GetResult();}
                    }
                    if(wire is ReadAhead rb)Note($"readAheadPeak={rb.Peak} pauses={rb.Pauses} cleared={rb.Cleared}");
                }
            }finally{
                Note($"liveMs={time.ElapsedMilliseconds} frames={generation} changed={changes} rawBytes={rawBytes}");
                Note($"deltaWireBytes={wireBytes} payload={payloadBytes} zlibRects={zlibRects} rawRects={rawRects} geometry={metadata}");
                Note($"deltaCount={updateMs.Count} p50Ms={Percentile(updateMs,50)} p95Ms={Percentile(updateMs,95)} readMs={readTicks*1000/Stopwatch.Frequency} scaleMs={scaleTicks*1000/Stopwatch.Frequency}");
                Note($"socketMs={waitTicks*1000/Stopwatch.Frequency} firstHeaderMs={initialWait*1000/Stopwatch.Frequency} bodyP50Ms={Percentile(assemblyMs,50)} bodyP95Ms={Percentile(assemblyMs,95)}");
                if(Repair)Note($"repairs={repairs} changedRepairs={repairChanged} repairBytes={repairBytes}");
                if(RepairBands)Note($"stripRequests={repairStrips.Requested} stripCovers={repairStrips.Confirmed} stripBytes={repairStrips.Bytes} stripTimeouts={repairStrips.Timeouts}");
                if(Settle)Note($"quietRequests={quietRequests}");
                if(Repair&&Measuring)Note($"overlayHits={overlayHits} fullHits={wholeOverlayHits} fixed={visibleFixes}");
                if(Adaptive)AuditSummary();
                Array.Clear(scaled);scaled=null;
            }
        },true,Geometry);
    }
