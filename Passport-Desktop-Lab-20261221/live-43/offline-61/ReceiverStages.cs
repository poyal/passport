    // Only the receiver writes. The chart thread supplies clock-corrected
    // source times after a run. Never retain message contents or coordinates.
    public static bool MeasureStages;
    enum Step : byte { Gap, Work, Await, Tag, Read, Mvs, Lock, Image }
    readonly ReceiverStages stages=MeasureStages?new ReceiverStages(ReceiverStages.Capacity,ClockMs()):null;
    sealed class ReceiverStages {
        public const int Capacity=262144;
        readonly record struct Edge(long At,Step Kind);
        readonly Edge[] edges;
        int first,count;
        public long Evicted {get; private set;}
        volatile Step current;
        public Step Current=>current;
        public static long Us(double ms)=>checked((long)Math.Round(ms*1000));
        public ReceiverStages(int size,double start){
            if(size<2||size>Capacity)throw new ArgumentOutOfRangeException(nameof(size));
            edges=new Edge[size];edges[0]=new Edge(Us(start),Step.Gap);count=1;
        }
        Edge At(int index)=>edges[(first+index)%edges.Length];
        public void Move(Step next,double now){
            long t=Us(now);
            lock(edges){
                if(t<At(count-1).At)throw new InvalidOperationException("stage_clock_order");
                if(next==Current)return;
                if(count==edges.Length){first=(first+1)%edges.Length;count--;Evicted++;}
                edges[(first+count++)%edges.Length]=new Edge(t,next);
                current=next;
            }
        }
        // Use half-open intervals. A timestamp may land inside an older
        // update, or several transitions may share a microsecond.
        public long[] Split(double from,double to){
            if(!double.IsFinite(from)||!double.IsFinite(to)||from>to)return null;
            long a=Us(from),b=Us(to);
            lock(edges){
                if(a<At(0).At||b>At(count-1).At)return null;
                var result=new long[8];
                int lo=0,hi=count;
                while(lo+1<hi){
                    int mid=lo+(hi-lo)/2;
                    if(At(mid).At<=a)lo=mid;else hi=mid;
                }
                for(int i=lo;a<b;i++){
                    long stop=Math.Min(b,At(i+1).At);
                    result[(int)At(i).Kind]+=stop-a;
                    a=stop;
                }
                return result;
            }
        }
        public static long QueueOverlap(double start,double tag,double seen){
            if(!double.IsFinite(start)||!double.IsFinite(tag)||!double.IsFinite(seen)||seen<=0||tag<=0||seen>tag)return -1;
            return Math.Max(0,Us(tag)-Math.Max(Us(seen),Us(start)));
        }
        static string Fields(string prefix,long[] d){
            return $" {prefix}Us={d.Sum()} {prefix}GapUs={d[0]} {prefix}WorkUs={d[1]}"+
                $" {prefix}AwaitUs={d[2]} {prefix}TagUs={d[3]} {prefix}ReadUs={d[4]}"+
                $" {prefix}MvsUs={d[5]} {prefix}LockUs={d[6]} {prefix}ImageUs={d[7]}";
        }
        public string Report(double start,double header,double decoded,double paint,QueueSample sample){
            if(!double.IsFinite(start)||!double.IsFinite(header)||!double.IsFinite(decoded)||
               header<start||decoded<header)return " stageStatus=order";
            var pre=Split(start,header);
            var body=Split(header,decoded);
            if(pre==null||body==null)return " stageStatus=history";
            long queued=sample.TagBegin>header?-1:QueueOverlap(start,sample.TagBegin,sample.Available);
            string q=queued<0?"NA":queued.ToString();
            string ui=double.IsFinite(paint)&&paint>=decoded?(Us(paint)-Us(decoded)).ToString():"NA";
            return " stageStatus=ok"+Fields("pre",pre)+Fields("body",body)+
                $" uiUs={ui} queuedOverlapUs={q}";
        }
    }
    string ReportStages(double start,double decode,double paint){
        if(stages==null)return "";
        if(!markerPaths.TryGetValue(decode,out var p))return " stageStatus=missing";
        // A later occurrence of the same chart number can be painted instead.
        if(!paintedMarks.Any(x=>x.since==decode&&x.at==paint))paint=0;
        return stages.Report(start,p.header,decode,paint,p.queue);
    }
    int ReadLiveBytes(byte[] data,int offset,int count){
        bool measure=liveActive&&stages?.Current==Step.Work;
        if(measure)stages.Move(Step.Read,ClockMs());
        long started=Stopwatch.GetTimestamp();
        try{
            int got=wire.Read(data,offset,count);
            if(liveActive){wireBytes+=got;waitTicks+=Stopwatch.GetTimestamp()-started;}
            return got;
        }finally{if(measure)stages.Move(Step.Work,ClockMs());}
    }
