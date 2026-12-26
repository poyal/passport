    // Compiled only by check.ps1 -Stages. No listener, credentials or display.
    static string SyntheticStages(int mode){
        var t=new ReceiverStages(32,900);
        t.Move(Step.Work,950);
        var sample=new QueueSample(0,0,2000);
        switch(mode){
            case 0:
                t.Move(Step.Mvs,1000);t.Move(Step.Lock,1680);t.Move(Step.Image,1685);
                t.Move(Step.Gap,1710);t.Move(Step.Work,1735);
                sample=new QueueSample(3,695000,2000,1040,1735);
                break;
            case 1:t.Move(Step.Await,1000);break;
            case 2:t.Move(Step.Read,980);break;
            case 3:t.Move(Step.Lock,975);break;
            default:throw new ArgumentOutOfRangeException();
        }
        t.Move(Step.Tag,1735);
        t.Move(Step.Work,1737);t.Move(Step.Read,1737);
        t.Move(Step.Mvs,1762);t.Move(Step.Lock,1822);
        t.Move(Step.Image,1827);t.Move(Step.Work,1842);t.Move(Step.Gap,1843);
        var pre=t.Split(1000,1737);
        var body=t.Split(1737,1842);
        Require(pre.Sum()==737000&&pre[(int)Step.Tag]==2000,"pre_sum");
        if(mode==0)Require(pre.SequenceEqual(new long[]{25000,0,0,2000,0,680000,5000,25000}),"pre_mvs");
        else Require(pre[(int)new[]{Step.Work,Step.Await,Step.Read,Step.Lock}[mode]]==735000,"pre_stage");
        Require(body.SequenceEqual(new long[]{0,0,0,0,25000,60000,5000,15000}),"body_sum");
        Require(t.Report(1000,999,1842,1855,sample).Contains("=order"),"reversed");
        Require(t.Report(1000,1737,1844,1855,sample).Contains("=history"),"unfinished");
        Require(t.Report(1000,1737,1842,1800,sample).Contains("uiUs=NA"),"wrong_paint");
        Require(t.Report(1000,1737,1842,1855,new QueueSample(1,1,1,1030,1740)).Contains("queuedOverlapUs=NA"),"wrong_tag");
        var line=t.Report(1000,1737,1842,1855,sample);
        Require(line.EndsWith(mode==0?"queuedOverlapUs=695000":"queuedOverlapUs=NA"),"overlap");
        return $"id={mode+1} header=737 decoded=842 drawn=855 stageRound=1 stageArm=A"+line;
    }
    static int RandomStages(){
        var random=new Random(61001);
        var tape=new ReceiverStages(31,0);
        var reference=new List<(int tick,Step state)>{(0,Step.Gap)};
        int tick=0,checks=0;
        for(int i=0;i<10000;i++){
            tick+=random.Next(5);
            var s=(Step)random.Next(8);
            tape.Move(s,tick/1000d);
            if(reference[^1].state!=s)reference.Add((tick,s));
            if(reference.Count>31)reference.RemoveAt(0);
            int a=random.Next(reference[0].tick,reference[^1].tick+1);
            int b=random.Next(a,reference[^1].tick+1);
            var expected=new long[8];
            for(int j=1;j<reference.Count;j++){
                var prev=reference[j-1];
                expected[(int)prev.state]+=Math.Max(0,Math.Min(b,reference[j].tick)-Math.Max(a,prev.tick));
            }
            Require(tape.Split(a/1000d,b/1000d).SequenceEqual(expected),"reference_split");
            checks++;
        }
        Require(tape.Evicted>8000&&tape.Split(0,tick/1000d)==null&&
            tape.Report(0,1,2,3,default).Contains("=history"),"evicted");
        Require(tape.Split(2,1)==null&&tape.Split(double.NaN,1)==null,"bad_time");
        bool rejected=false;
        try{tape.Move(Step.Work,0);}catch(InvalidOperationException){rejected=true;}
        Require(rejected,"regression");
        Require(ReceiverStages.QueueOverlap(100,120,75)==20000&&ReceiverStages.QueueOverlap(100,120,112)==8000&&
            ReceiverStages.QueueOverlap(125,120,101)==0&&ReceiverStages.QueueOverlap(100,120,0)==-1&&
            ReceiverStages.QueueOverlap(100,120,130)==-1&&ReceiverStages.QueueOverlap(100,double.NaN,80)==-1,"overlap_clip");
        return checks;
    }
    // Stress the fixed history with more events than a 45 s trial containing
    // 49,239,664 bytes in 1 KiB fragments, 1,328 updates and 2 ms polling.
    static int StressStages(){
        var tape=new ReceiverStages(ReceiverStages.Capacity,0);
        int edges=0;
        void Change(Step step)=>tape.Move(step,++edges/1000d);
        Change(Step.Work);
        for(int i=0;i<50000;i++){Change(Step.Read);Change(Step.Work);}
        for(int i=0;i<22500;i++){Change(Step.Await);Change(Step.Work);}
        for(int i=0;i<1400;i++){
            Change(Step.Tag);Change(Step.Work);Change(Step.Mvs);Change(Step.Work);
            Change(Step.Lock);Change(Step.Image);Change(Step.Work);Change(Step.Gap);Change(Step.Work);
        }
        var span=tape.Split(0,edges/1000d);
        Require(tape.Evicted==0&&span!=null&&span.Sum()==edges&&span[(int)Step.Read]==50000&&
            span[(int)Step.Await]==22500&&span[(int)Step.Mvs]==1400,"round_history");
        return edges;
    }
    sealed class SlowRead61:MemoryStream{
        readonly Func<bool> ready;
        public SlowRead61(Func<bool> ready=null):base(new byte[]{7}){this.ready=ready;}
        public override int Read(byte[] buf,int off,int n){
            if(Position==Length)return 0;
            if(ready!=null&&!System.Threading.SpinWait.SpinUntil(ready,3000))throw new IOException("fixture_timeout");
            System.Threading.Thread.Sleep(24);
            return base.Read(buf,off,n);
        }
    }
    static void RingStages(){
        byte[] data=Enumerable.Range(0,1029).Select(x=>(byte)x).ToArray();
        foreach(bool enabled in new[]{false,true}){
            var rb=new ReadAhead(new MemoryStream(data),257,enabled);
            using(rb){
                var output=new byte[data.Length];
                for(int i=0;i<output.Length;){
                    Require(System.Threading.SpinWait.SpinUntil(()=>rb.DataAvailable,3000),"ring_ready");
                    double stamp=rb.HeadPublishedMs;
                    Require((stamp>0)==enabled&&stamp<=ClockMs(),"head_stamp");
                    int n=rb.Read(output,i,Math.Min(91,output.Length-i));
                    Require(n>0,"ring_progress");i+=n;
                }
                Require(output.SequenceEqual(data)&&rb.ReadByte()==-1&&rb.HeadPublishedMs==0,"ring_drain");
            }
            Require(rb.Stopped&&rb.Cleared&&rb.HeadPublishedMs==0,"ring_release");
        }
    }
    static readonly List<string> trialRows=new();
    static string[] CaptureStageReport(){
        trialRows.Clear();
        using var f=new DisplayProbe();
        double stamp=Math.Ceiling(ClockMs())+10;
        for(int round=1;round<=4;round++){
            f.BeginCycle(round);
            for(int i=1;i<=48;i++){
                int id=TrialNumber(i);
                double start=stamp;
                stamp+=1000;
                f.source[id]=start;
                if(round==1&&i==1)continue; // No marker arrived.
                f.stages.Move(Step.Work,start);
                f.stages.Move(Step.Read,start+1);
                f.stages.Move(Step.Tag,start+40);
                f.stages.Move(Step.Work,start+42);
                f.stages.Move(Step.Mvs,start+50);
                f.stages.Move(Step.Lock,start+65);
                f.stages.Move(Step.Image,start+67);
                f.stages.Move(Step.Gap,start+71);
                double decode=start+70;
                f.receivedMarks.Add((id,decode));
                f.paintedMarks.Add((id,round==1&&i==2?decode+1:decode,start+80));
                var sample=new QueueSample(3,30000,2000,start+10,start+40);
                f.markerPaths[decode]=(round==1&&i==3?start-1:start+42,start+65,sample);
            }
            f.ReportCycle();
        }
        Require(trialRows.Count==192,"trial_report");
        var output=trialRows.ToArray();
        trialRows.Clear();
        return output;
    }
    public static string CheckStages(){
        using(var off=new DisplayProbe())Require(off.stages==null&&off.ReportStages(1,2,3)=="","disabled");
        int intervals=RandomStages(),stressEdges=StressStages();
        string[] scenarios=Enumerable.Range(0,4).Select(SyntheticStages).ToArray();
        RingStages();
        MeasureStages=true;MeasureQueue=true;PushCompare=true;Rgb565=true;
        try{
            var reported=CaptureStageReport();
            using var p=new DisplayProbe();
            p.time=Stopwatch.StartNew();p.wire=new MemoryStream();
            p.width=2;p.height=2;p.scaled=new byte[4];p.cycle=3;p.pushing=true;
            using var z=new ZReader(p.Data);
            byte[] pix=new byte[16],tmp=new byte[128];
            string header="00000001000000000002000200000000";
            p.pending=Hex(header+"ffffffffffffffff"+"04"+"00000000"+header+"0000000000000000");
            System.Threading.Tasks.Task frame;
            double start;
            lock(p.imageLock){
                frame=System.Threading.Tasks.Task.Run(()=>p.Delta(pix,z,tmp));
                if(!System.Threading.SpinWait.SpinUntil(()=>p.stages.Current==Step.Lock||frame.IsCompleted,3000))
                    throw new Exception("frame_timeout");
                start=ClockMs();
                System.Threading.Thread.Sleep(24);
            }
            frame.GetAwaiter().GetResult();
            p.Delta(pix,z,tmp);
            Require(p.currentQueue.Origin==1&&p.currentQueue.Available>0,"control_observation");
            p.Delta(pix,z,tmp);
            Require(p.currentQueue.Origin==0,"control_consumed");
            System.Threading.Thread.Sleep(24);
            p.Delta(pix,z,tmp);
            double end=ClockMs();
            Require(p.stages.Current==Step.Gap&&p.changes==2&&p.pushPixels==2&&p.sent==0&&
                p.at==p.pending.Length&&p.scaled[0]==0,"frame_integrity");
            p.stages.Move(Step.Work,end);
            var pre=p.stages.Split(start,p.firstPixelHeader);
            long locked=pre[(int)Step.Lock],gap=pre[(int)Step.Gap];
            long queued=ReceiverStages.QueueOverlap(start,p.currentQueue.TagBegin,p.currentQueue.Available);
            Require(locked>=10000&&gap>=10000&&queued>=10000&&queued<=pre.Sum(),"stalled_frame");
            Require(p.ReportStages(start,end,end+1).Contains("=missing"),"missing_path");
            p.markerPaths[end]=(p.firstPixelHeader,end,p.currentQueue);
            p.paintedMarks.Add((1,end,end+1));
            Require(p.ReportStages(start,end,end+1).Contains("uiUs=1000")&&
                p.ReportStages(start,end,end+2).Contains("uiUs=NA"),"paint_identity");
            p.pending=Hex("1F");p.at=0;
            bool rejected=false;
            try{p.Delta(pix,z,tmp);}catch(InvalidDataException){rejected=true;}
            Require(rejected&&p.stages.Current==Step.Gap,"reset_after_rejection");
            p.wire.Dispose();p.wire=new SlowRead61();p.liveActive=true;
            double before=ClockMs();p.stages.Move(Step.Work,before);
            Require(p.ReadLiveBytes(tmp,0,1)==1&&tmp[0]==7,"read_byte");
            double after=ClockMs();p.stages.Move(Step.Gap,after);
            long read=p.stages.Split(before,after)[(int)Step.Read];
            Require(read>=10000&&p.wireBytes==1,"timed_read");
            p.wire.Dispose();p.liveActive=false;
            using var ahead=new ReadAhead(new SlowRead61(()=>p.stages.Current==Step.Await),256,true);
            p.wire=ahead;
            before=ClockMs();p.stages.Move(Step.Work,before);
            Require(p.AwaitPushData()&&ahead.HeadPublishedMs>0,"wait_for_producer");
            after=ClockMs();p.stages.Move(Step.Gap,after);
            long awaited=p.stages.Split(before,after)[(int)Step.Await];
            Require(awaited>=10000,"await_poll");
            return System.Text.Json.JsonSerializer.Serialize(new{intervals,stressEdges,scenarios,reported,frames=p.changes,sent=p.sent,
                injectedUs=new{locked,gap,queued,read,awaited}});
        }finally{MeasureStages=false;MeasureQueue=false;PushCompare=false;Rgb565=false;}
    }
