    // Compare two schedulers on one authenticated connection. The scheduler
    // can read the arm, elapsed time, traffic volume and queue state only.
    public static bool Paired;
    public static bool Focused;
    public static bool Transition;
    readonly MotionStop motion=new MotionStop();
    long lastLargeChange=-5000;
    int transitionPolls;
    // Allow one refresh after a burst. Ignore full replies to avoid feedback.
    sealed class MotionStop {
        long previous=-5000,interval=90,lastGap;
        int series;
        bool armed;
        public void Observe(long now,int changedRows,int height,bool complete){
            if(complete||changedRows<height/3)return;
            long gap=now-previous;
            series=gap>420?1:series+1;
            if(gap>0&&gap<=420){interval=(interval*2+gap)/3;lastGap=gap;}
            previous=now;
            armed=series>=3;
        }
        public bool Armed(long now)=>armed&&now>=previous&&now-previous<=800;
        public long WaitMs(bool fast)=>fast
            ? Math.Clamp(Math.Max(interval,lastGap)+Math.Clamp(interval/4,25L,60L),110L,315L)
            : Math.Clamp(2*interval,165L,315L);
        public bool Claim(long now,long sweep,int polls,long traffic,bool fast=false){
            if(!Armed(now)||now-previous<WaitMs(fast)||
                now-sweep<1800||!Due(now,previous,sweep,polls,traffic))return false;
            armed=false;series=0;
            return true;
        }
    }
    public static void VerifySource(){
        Require(Paired&&Measuring,"source_required");
        using var p=new DisplayProbe();
        p.Measure(true);
    }
    void ReportSourceOnly(){
        var ids=Enumerable.Range(1,48).Select(TrialNumber).ToArray();
        Note($"sourceOnly={ids.Length} earlyOK={ids.Count(i=>macEarly[i]==i)} lateOK={ids.Count(i=>macLate[i]==i)}");
        Note("earlyMs="+string.Join(",",ids.Select(i=>earlyDelay[i])));
        Note("lateMs="+string.Join(",",ids.Select(i=>lateDelay[i])));
        Note("failedEarly="+string.Join(",",ids.Where(i=>macEarly[i]!=i)));
        Note("failedLate="+string.Join(",",ids.Where(i=>macLate[i]!=i)));
    }
    volatile bool fullOnIdle;
    int idlePolls, fullReplies;
    int regionalPolls,regionalReturns;
    long regionalBytes;
    readonly ActiveBand band=new ActiveBand();
    // Learn a short-lived band from actual changed rows rather than the
    // whole area of a server reply. No marker data enters this decision.
    sealed class ActiveBand {
        int top,bottom,strength;
        long seen=-10000,asked=-10000,issued=-10000,budget=5*1024*1024;
        public void Observe(int first,int end,int height,long now){
            if(first<0||end>height||end-first<4||end-first>height/9)return;
            bool recent=now-seen<=3500;
            bool overlaps=recent&&end>=top-40&&first<=bottom+40;
            if(recent&&!overlaps&&strength>1&&now-seen<1250&&end-first<64)return;
            if(overlaps&&Math.Max(end,bottom)-Math.Min(first,top)<=height/9){
                first=Math.Min(first,top);end=Math.Max(end,bottom);
            }
            strength=overlaps?Math.Min(4,strength+1):1;
            seen=now;top=first;bottom=end;
        }
        public bool Fresh(long now)=>now-seen<1800;
        public byte[] Request(int width,int height,long now){
            if(now-seen>3700||now-asked<165)return null;
            budget=Math.Min(5L*1024*1024,budget+Math.Max(0,now-issued)*3500);
            issued=now;
            if(budget<128*1024)return null;
            int y=Math.Max(0,top-24),end=Math.Min(height,bottom+24);
            if(end<=y||width*(end-y)>2*1024*1024)return null;
            var q=Hex("03000000000000000000");
            Put16(q,4,y);Put16(q,6,width);Put16(q,8,end-y);
            asked=now;return q;
        }
        public void Debit(long size){budget=Math.Max(-5L*1024*1024,budget-size);}
    }
    bool bandPending;
    long lastSweep=-2000, lastActivity, fullPayload;
    readonly long[] byArm=new long[2];
    readonly int[] macEarly=new int[lastMark+1],macLate=new int[lastMark+1];
    readonly int[] earlyDelay=new int[lastMark+1],lateDelay=new int[lastMark+1];
    readonly List<(double time,ushort mask,int code,bool full)> trace=new();
    static int TrialNumber(int index)=>(index-1)/12*16+(index-1)%12+1;
    static bool TrialB(int id)=>id>=17&&id<=44;
    static bool Due(long now,long lastChange,long lastCheck,int requests,long fullBytes){
        return now-lastChange<=2400 && now-lastCheck>=540 && requests<32 && fullBytes<128L*1024*1024;
    }
    // A small active band can stay fresh indefinitely while another part
    // of the screen is stale. Limit that preference to a short interval.
    static bool NeedCoverage(long now,long entered,long changedAt,long lastLarge,long lastWhole,int polls,long bytes){
        if(now-entered<90||now-lastLarge<450||now-lastWhole<750)return false;
        if(!Due(now,changedAt,lastWhole,polls,bytes))return false;
        return now-changedAt>=900||now-lastWhole>=1300;
    }
    // If the server is quiet, request an independent full update. A server
    // can merge pending RFB requests. Only geometry confirms a full response.
    void WaitOrSweep(){
        if(MvsTrial&&SuppressPolling)return;
        if(PushCompare&&PushArm(cycle)&&!pushFallback)return;
        if(!Paired||!fullOnIdle){FollowUp();return;}
        if(repairPending||at!=pending.Length||!(wire is NetworkStream network))return;
        long entered=time.ElapsedMilliseconds;
        while(!closing&&MillisLeft>0&&fullOnIdle&&!network.DataAvailable){
            if(PushCompare&&PushArm(cycle)&&!pushFallback)return;
            long now=time.ElapsedMilliseconds;
            if(Transition&&motion.Armed(now)){
                if(motion.Claim(now,lastSweep,idlePolls-idleBase,fullPayload-wholeBase,FastRound)){
                    var resync=Incremental();resync[1]=0;
                    if(Repeats>0)lock(imageLock)sweeps.Add((ClockMs(),motion.WaitMs(FastRound)));
                    Send(resync);idlePolls++;lastSweep=now;repairPending=true;transitionPolls++;
                    break;
                }
                if(now-entered<350){System.Threading.Thread.Sleep(4);continue;}
            }
            if(RecoverRound&&NeedCoverage(now,entered,lastActivity,lastLargeChange,lastSweep,
                                          idlePolls-idleBase,fullPayload-wholeBase)){
                var q=Incremental();q[1]=0;
                lock(imageLock)safetyRequests.Add(ClockMs());
                Send(q);idlePolls++;lastSweep=now;repairPending=true;
                break;
            }
            if(Focused&&now-entered>=100&&regionalPolls-regionBase<128){
                byte[] q=band.Request(width,height,now);
                if(q!=null){
                    if(Repeats>0)lock(imageLock)bandRequests.Add(ClockMs());
                    Send(q);regionalPolls++;bandPending=true;repairPending=true;
                    break;
                }
            }
            bool needWhole=!Focused||(!band.Fresh(now)&&now-lastSweep>=1800);
            if(needWhole&&now-entered>=(Focused?155:210)&&Due(now,lastActivity,lastSweep,idlePolls-idleBase,fullPayload-wholeBase)){
                var request=Incremental();
                request[1]=0;Send(request);
                idlePolls++;lastSweep=now;repairPending=true;
                break;
            }
            if(now-entered>=(RecoverRound?1100:600)||now-lastActivity>2400)break;
            System.Threading.Thread.Sleep(4);
        }
    }
    // Bounds of the three 2x2 detector samples in each of the 16 variable
    // cells. Do not inspect pixels outside the chart for the diagnostics.
    static ushort ChartCoverage(int x,int y,int w,int h){
        if(y>1430||y+h<1452)return 0;
        int bits=0;
        for(int j=0;j<16;j++){
            int center=2*(784+32*(j+8));
            if(x<=center-10&&x+w>=center+12)bits|=1<<(15-j);
        }
        return (ushort)bits;
    }
    void ReadSample(Process p,int id,long begin){
        var s=Line(p);
        Require(s.Length==8&&s[0]=="seen"&&int.Parse(s[1])==id,"source_sample");
        long a=long.Parse(s[3]),b=long.Parse(s[4]),c=long.Parse(s[6]),d=long.Parse(s[7]);
        Require(a>=begin&&b>=a&&c>=b&&d>=c&&d-begin<1500000000,"sample_interval");
        earlyDelay[id]=(int)((b-begin)/1000000);
        lateDelay[id]=(int)((d-begin)/1000000);
        macEarly[id]=int.Parse(s[2]);macLate[id]=int.Parse(s[5]);
        Require(macEarly[id]>=-5&&macEarly[id]<=82&&macLate[id]>=-5&&macLate[id]<=82,"source_range");
    }
    void ReportPairs(){
        Note($"paired=48 polls={idlePolls} fullReplies={fullReplies} fullPayload={fullPayload} payloadA={byArm[0]} payloadB={byArm[1]}");
        if(Focused)Note($"regionalPolls={regionalPolls} regionalReturns={regionalReturns} regionalBytes={regionalBytes}");
        if(Transition)Note($"transitionPolls={transitionPolls}");
        for(int group=0;group<4;group++){
            int first=group*16+1;
            Summary($"idle{group+1}",first,first+7);
            Summary($"moving{group+1}",first+8,first+11);
        }
        for(int i=1;i<=48;i++){
            int id=TrialNumber(i),prior=i==1?0:TrialNumber(i-1);
            int changed=(prior^id)*257;
            var end=i==48?source[id]+850:source[TrialNumber(i+1)];
            var period=trace.Where(u=>u.time>=source[id]&&u.time<end).ToArray();
            int mask=0;
            foreach(var u in period)mask|=u.mask;
            // Only aggregate counts and comparisons of the synthetic strip.
            int expected=System.Numerics.BitOperations.PopCount((uint)changed);
            int touched=System.Numerics.BitOperations.PopCount((uint)(mask&changed));
            int decodedMs=decoded[id]==0?-1:(int)Math.Round(decoded[id]-source[id]);
            int drawnMs=drawn[id]==0?-1:(int)Math.Round(drawn[id]-source[id]);
            Note($"id={id} a={macEarly[id]} b={macLate[id]} early={earlyDelay[id]} late={lateDelay[id]} required={expected} covered={touched} responses={period.Length} whole={period.Count(u=>u.full)} exact={period.Count(u=>u.code==id)} decoded={decodedMs} drawn={drawnMs} withinSlot={(drawn[id]>=source[id]&&drawn[id]<end?1:0)}");
        }
    }
