    // One authenticated stream. The scheduler receives a fixed arm for
    // each chart run, never a marker position, timestamp or phase change.
    public static int Repeats;
    public static bool Recovery;
    volatile int cycle;
    public int Round=>cycle;
    static bool FastCycle(int round)=>round==2||round==3||round==5||round==8;
    bool FastRound=>!Recovery&&FastCycle(cycle);
    bool RecoverRound=>PushCompare?!pushing:Recovery&&FastCycle(cycle);
    readonly List<double> safetyRequests=new(),bandRequests=new();
    volatile int idleBase,regionBase;
    long wholeBase;
    double markSince,bitmapSince,paintSince;
    readonly List<(int id,double at)> receivedMarks=new();
    readonly List<(int id,double since,double at)> paintedMarks=new();
    readonly List<(double at,long bytes)> cycleTraffic=new();
    readonly List<(double at,long wait)> sweeps=new();
    void BeginCycle(int round){
        lock(imageLock){
            trace.Clear();updates.Clear();cycleTraffic.Clear();sweeps.Clear();
            safetyRequests.Clear();bandRequests.Clear();
            receivedMarks.Clear();paintedMarks.Clear();
            // Don't reset the active bitmap or markSince. Repainting the old
            // chart after a restart cannot count as a new observation.
            Array.Clear(source);Array.Clear(submitCost);
            idleBase=idlePolls;regionBase=regionalPolls;wholeBase=fullPayload;
            if(PushCompare)BeginPushMetrics();
            if(MvsTrial)StartMvsStats();
            cycle=round;
            fullOnIdle=true;
        }
        bool second=PushCompare?PushArm(round):FastCycle(round);
        Note($"roundBegin={round} arm={(second?"B":"A")} recovery={(MvsTrial?0:PushCompare?(second?0:1):(RecoverRound?1:0))}");
    }
    (double decode,double paint) Locate(int id,double start,double cutoff){
        double decode=receivedMarks.FirstOrDefault(x=>x.id==id&&x.at>=start&&x.at<cutoff).at;
        double paint=paintedMarks.FirstOrDefault(x=>x.id==id&&x.since>=start&&x.at>=x.since&&x.at<cutoff).at;
        return (decode,paint);
    }
    static int Elapsed(double stamp,double start)=>stamp==0?-1:(int)Math.Round(stamp-start);
    void ReportCycle(){
        int shown=0,correct=0;
        var times=new List<int>();
        var stops=new List<int>();
        double cutoff=source[TrialNumber(48)]+1700;
        for(int i=1;i<=48;i++){
            int id=TrialNumber(i);
            double start=source[id],end=i==48?start+850:source[TrialNumber(i+1)];
            var (decode,paint)=Locate(id,start,cutoff);
            var span=trace.Where(x=>x.time>=start&&x.time<end).ToArray();
            var checks=sweeps.Where(x=>x.at>=start&&x.at<end).ToArray();
            long bytes=cycleTraffic.Where(x=>x.at>=start&&x.at<end).Sum(x=>x.bytes);
            int changed=((i==1?0:TrialNumber(i-1))^id)*257,mask=0;
            foreach(var u in span)mask|=u.mask;
            int ms=Elapsed(paint,start);
            bool timely=paint>=start&&paint<end&&paint-start<850&&decode>=start&&decode<=paint;
            if(timely){
                shown++;times.Add(ms);
                if(i>1&&(i-1)%12==0)stops.Add(ms);
            }
            if(macEarly[id]==id&&macLate[id]==id)correct++;
            var extra=safetyRequests.Where(t=>t>=start&&t<end).ToArray();
            int regional=bandRequests.Count(t=>t>=start&&t<end);
            string path=PushCompare?MarkerPath(decode,start):"";
            if(MvsTrial)path+=GlyphResult(paint);
            if(stages!=null)path+=$" stageRound={Round} stageArm={(PushArm(Round)?"B":"A")}"+ReportStages(start,decode,paint);
            if(nativePipe!=null&&PaceTrial)path+=PushArm(Round)?" stageVariant=nativePush":" stageVariant=nativePull";
            else if(nativePipe!=null)path+=PushArm(Round)?" stageVariant=nativeReader":" stageVariant=native";
            else if(FourWay)path+=$" stageVariant={PipelineLabel(Round)}";
            Note($"id={id} a={macEarly[id]} b={macLate[id]} early={earlyDelay[id]} late={lateDelay[id]} responses={span.Length} covered={((mask&changed)==changed?1:0)} whole={span.Count(x=>x.full)} exact={span.Count(x=>x.code==id)} sweep={checks.Length} wait={checks.FirstOrDefault().wait} requestAt={Elapsed(checks.FirstOrDefault().at,start)} payload={bytes} decoded={Elapsed(decode,start)} drawn={ms} withinSlot={(timely?1:0)} safety={extra.Length} safetyAt={Elapsed(extra.FirstOrDefault(),start)} regional={regional}{path}");
        }
        if(PushCompare)ReportPushMetrics();
        if(MvsTrial)NoteMvsStats();
        Note($"roundEnd={Round} sourceOK={correct} shown={shown} p50={Percentile(times,50)} p95={Percentile(times,95)} stopMs={string.Join(",",stops)} fullRequests={idlePolls-idleBase} regionRequests={regionalPolls-regionBase}");
    }
