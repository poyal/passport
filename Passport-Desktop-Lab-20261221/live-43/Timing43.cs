    // Source event = Core Animation commit starts. Target event = UI DrawImage
    // returns. Neither event includes physical monitor scan-out.
    public static string Stimulus;
    public static string SshClient;
    public static bool Measuring=>!string.IsNullOrEmpty(Stimulus);
    public static bool Compare;
    public static bool IdleTrial;
    volatile int trialPart;
    readonly List<(double when,bool covers,int code)> updates=new List<(double,bool,int)>();
    static double ClockMs()=>Stopwatch.GetTimestamp()*(1000.0/Stopwatch.Frequency);
    const int lastMark=82;
    readonly double[] decoded=new double[lastMark+1],drawn=new double[lastMark+1];
    readonly double[] source=new double[lastMark+1],submitCost=new double[lastMark+1];
    int activeMark,bitmapMark;
    System.Threading.Tasks.Task test;
    static int Identify(byte[] image){
        uint bits=0;
        for(int j=0;j<32;j++){
            int white=0,black=0;
            for(int offset=-5;offset<=5;offset+=5){
                int p=((720+offset)*2560+768+16+32*j+offset)*4;
                int sum=image[p]+image[p+1]+image[p+2];
                if(sum>=630)white++;
                if(sum<=120)black++;
            }
            if(black!=3&&white!=3)return 0;
            bits=(bits<<1)|(white==3?1u:0);
        }
        int id=(int)((bits>>16)&255);
        return (bits>>24)==0xa5&&(bits&255)==0x5a&&((bits>>8)&255)==(255-id)&&id<=lastMark?id:0;
    }
    void Detect(){
        if(!Measuring)return;
        int next=Identify(scaled);
        if(Repeats>0&&next!=activeMark){
            markSince=ClockMs();
            if(next>0)receivedMarks.Add((next,markSince));
        }
        activeMark=next;
        if(activeMark>0&&decoded[activeMark]==0)decoded[activeMark]=ClockMs();
    }
    public void Drawn(){
        if(Repeats>0&&bitmapMark>0&&bitmapSince>paintSince){
            double now=ClockMs();
            lock(imageLock)paintedMarks.Add((bitmapMark,bitmapSince,now));
            paintSince=bitmapSince;
        }
        if(Measuring&&bitmapMark>0&&drawn[bitmapMark]==0)drawn[bitmapMark]=ClockMs();
    }
    static string[] Line(Process p,int ms=3500){
        var line=p.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromMilliseconds(ms)).GetAwaiter().GetResult();
        Require(line!=null&&line.Length<128,"stimulus_closed");
        return line.Split(' ');
    }
    static (double offset,double rtt) Sync(Process p){
        double best=double.MaxValue,offset=0;
        for(int i=0;i<16;i++){
            double a=ClockMs();
            p.StandardInput.WriteLine("ping");
            var r=Line(p);
            double b=ClockMs();
            Require(r.Length==2&&r[0]=="pong","clock_protocol");
            if(b-a<best){
                best=b-a;
                offset=(a+b)*.5-long.Parse(r[1])/1e6;
            }
        }
        return (offset,best);
    }
    void Measure(){
        if(Repeats==0){Measure(false);return;}
        for(int round=1;round<=Repeats&&!closing&&MillisLeft>0;round++){
            BeginCycle(round);
            if(PushCompare&&(MvsTrial||PushArm(round))){
                bool Ready()=>ComparePipeline?mvsArmed&&pushing&&pipelineRoundReady==round:
                    PaceTrial?mvsArmed&&(!PushArm(round)||pushing):
                    MvsTrial?pushing&&(!PushArm(round)||mvsArmed):pushing||pushFallback;
                long until=time.ElapsedMilliseconds+6500;
                while(!closing&&!Ready()&&time.ElapsedMilliseconds<until)System.Threading.Thread.Sleep(5);
                if(closing)return;
                Require(Ready(),"push_switch_timeout");
            }
            Measure(false);
        }
    }
    void Measure(bool sourceOnly){
        int count=Paired?48:Compare?42:lastMark;
        var info=new ProcessStartInfo(SshClient){
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,
            StandardInputEncoding=new UTF8Encoding(false),StandardOutputEncoding=new UTF8Encoding(false)
        };
        string chartCommand="/usr/bin/python3 -IBu -c 'import sys; data=sys.stdin.buffer.read("+Encoding.UTF8.GetByteCount(Stimulus)+"); exec(compile(data,\"<passport-chart>\",\"exec\"))'";
        if(NativeChart)chartCommand="echo shell $$; exec 3<&0; "+chartCommand+
            " <&3 3<&- & chart=$!; echo chart $chart; exec 3<&-; wait $chart; rc=$?; if kill -0 \"$chart\" 2>/dev/null; then exit 19; fi; echo cleaned $chart; exit $rc";
        foreach(string arg in new[]{"-T","-o","BatchMode=yes","-o","ConnectionAttempts=1",
                "-o","ConnectTimeout=6","-o","StrictHostKeyChecking=yes","-o","UpdateHostKeys=no",
                "-o","ForwardAgent=no","-o","ClearAllForwardings=yes","mac-mini-m4",
                chartCommand})
            info.ArgumentList.Add(arg);
        using var p=Process.Start(info);
        try{
            p.StandardInput.AutoFlush=true;
            // Length-prefixed source over the same stdin as the later clock
            // handshake. This keeps the source out of OS command line limits.
            p.StandardInput.Write(Stimulus);
            int chartPid=0;
            if(NativeChart){
                var shell=Line(p,10000);var child=Line(p);
                Require(shell.Length==2&&shell[0]=="shell"&&int.TryParse(shell[1],out _),"chart_shell");
                Require(child.Length==2&&child[0]=="chart"&&int.TryParse(child[1],out chartPid)&&chartPid>0,"chart_pid");
                Note($"sshPid={p.Id} shell={shell[1]} chart={chartPid}");
            }
            var ready=Line(p,10000);
            Require(ready.Length==2&&ready[0]=="ready"&&int.TryParse(ready[1],out _),"not_ready");
            Note("stimulusPid="+ready[1]);
            if(NativeChart)Require(ready[1]==chartPid.ToString(),"chart_identity");
            var a=Sync(p);
            p.StandardInput.WriteLine("start");
            for(int index=1;index<=count;index++){
                int i=Paired?TrialNumber(index):index;
                if(closing)return;
                var s=Line(p);
                Require(s.Length==4&&s[0]=="stamp"&&int.Parse(s[1])==i,"marker_order");
                long begin=long.Parse(s[2]),end=long.Parse(s[3]);
                source[i]=begin/1e6;
                submitCost[i]=(end-begin)/1e6;
                if(Paired){
                    if(Repeats==0)fullOnIdle=TrialB(i);
                    ReadSample(p,i,begin);
                }
                if(IdleTrial)trialPart=i<=10?0:i<=22?1:i<=32?2:3;
            }
            Require(Line(p)[0]=="end","not_finished");
            var b=Sync(p);
            p.StandardInput.WriteLine("close");
            if(NativeChart){
                var end=Line(p,5500);
                Require(end.Length==2&&end[0]=="cleaned"&&end[1]==chartPid.ToString(),"chart_cleanup");
                Note("chartClosed="+chartPid);
            }
            Require(p.WaitForExit(3000)&&p.ExitCode==0,"stimulus_exit");
            Note(FormattableString.Invariant($"syncStartMs={a.rtt:F3} syncEndMs={b.rtt:F3} offsetChangeMs={b.offset-a.offset:F3} maxCommitMs={submitCost.Max():F2}"));
            Require(Math.Max(a.rtt,b.rtt)<40&&Math.Abs(a.offset-b.offset)<20,"clock_quality");
            double first=source[1],durationMs=source[Paired?TrialNumber(count):count]-first;
            Require(durationMs>30000&&durationMs<46000,"duration");
            for(int index=1;index<=count;index++){
                int i=Paired?TrialNumber(index):index;
                source[i]+=a.offset+(b.offset-a.offset)*(source[i]-first)/durationMs;
            }
            lock(imageLock){
                if(sourceOnly){ReportSourceOnly();return;}
                if(Repeats>0){ReportCycle();return;}
                if(Paired){ReportPairs();return;}
                Summary(IdleTrial?"baseline":"small",1,10);
                if(Compare){
                    Summary(IdleTrial?"corner":"texture",11,22);
                    Summary(IdleTrial?"target":"small2",23,32);
                    Summary(IdleTrial?"redraw":"texture2",33,42);
                    if(IdleTrial)Note($"cornerProbes={cornerProbes} targetRequests={targetRequests} cornerOnly={cornerOnly}");
                }else{
                    Summary("motion",11,22);
                    Summary("rapid",23,82);
                }
            }
        }finally{
            p.StandardInput.Close();
            if(!p.WaitForExit(2500)){p.Kill();p.WaitForExit(2000);}
        }
    }
    void Summary(string category,int from,int to){
        var render=new List<int>();
        var endToEnd=new List<int>();
        var receive=new List<int>();
        int silent=0,missedArea=0,otherCode=0,seenButNotDrawn=0,invalidCode=0;
        for(int i=from;i<=to;i++){
            if(decoded[i]==0){
                double end=(i==lastMark||source[i+1]==0)?source[i]+(Compare?850:200):source[i+1];
                var span=updates.Where(u=>u.when>=source[i]&&u.when<end).ToArray();
                if(span.Length==0)silent++;
                else if(!span.Any(u=>u.covers))missedArea++;
                else if(span.Where(u=>u.covers).All(u=>u.code==0))invalidCode++;
                else otherCode++;
                continue;
            }
            Require(decoded[i]>=source[i]-20,"negative_time");
            receive.Add((int)Math.Round(decoded[i]-source[i]));
            if(drawn[i]==0){seenButNotDrawn++;continue;}
            Require(drawn[i]>=decoded[i],"paint_order");
            endToEnd.Add((int)Math.Round(drawn[i]-source[i]));
            render.Add((int)Math.Round(drawn[i]-decoded[i]));
        }
        Note($"stage={category} sent={to-from+1} decoded={receive.Count} drawn={endToEnd.Count} p50Ms={Percentile(endToEnd,50)} p95Ms={Percentile(endToEnd,95)} maxMs={Percentile(endToEnd,100)} toDecode50Ms={Percentile(receive,50)} toDecode95Ms={Percentile(receive,95)} local50Ms={Percentile(render,50)} local95Ms={Percentile(render,95)}");
        if(endToEnd.Count==0)Note("no_latency_samples="+category);
        Note($"missing={category} silent={silent} elsewhere={missedArea} differentCode={otherCode} invalidCode={invalidCode} noPaint={seenButNotDrawn}");
        Note("observations="+category+" ms="+string.Join(",",Enumerable.Range(from,to-from+1).Select(i=>drawn[i]==0?"-":Math.Round(drawn[i]-source[i]).ToString())));
    }
