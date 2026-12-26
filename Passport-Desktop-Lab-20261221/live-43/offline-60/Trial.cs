    static bool FastMvs,ComparePipeline=false;
    static string DecoderHost,DecoderScript,DecoderRoot;
    static void Note(string msg) => Console.Error.WriteLine(msg);
    static void Require(bool ok,string msg){if(!ok)throw new InvalidDataException(msg);}
    static int U16(byte[] b,int i)=>BinaryPrimitives.ReadUInt16BigEndian(b.AsSpan(i));
    static int U32(byte[] b,int i=0)=>BinaryPrimitives.ReadInt32BigEndian(b.AsSpan(i));
    static void Put16(byte[] b,int i,int v)=>BinaryPrimitives.WriteUInt16BigEndian(b.AsSpan(i),checked((ushort)v));
    static double Ms(long a,long b)=>1000.0*(b-a)/Stopwatch.Frequency;
    static long Now()=>Stopwatch.GetTimestamp();
    static double Round(double d)=>Math.Round(d,3);
    static double Median(IEnumerable<double> samples){
        var a=samples.OrderBy(x=>x).ToArray();
        return Round((a[(a.Length-1)/2]+a[a.Length/2])/2);
    }
    static double P95(IEnumerable<double> samples){
        var a=samples.OrderBy(x=>x).ToArray();
        return Round(a[(int)Math.Ceiling(a.Length*.95)-1]);
    }

    // Fixed work per 32 KiB fragment, including the last partial one.
    // Timestamp the last byte of each rectangle before returning to the reader.
    sealed class Source:MemoryStream {
        readonly int costUs;
        readonly int[] boundaries;
        int next;
        public readonly long[] ready;
        public Source(byte[] b,int[] ends,int us):base(b,false){
            costUs=us;boundaries=ends;ready=new long[ends.Length];
        }
        public override int Read(byte[] b,int start,int count){
            if(Position>=Length)return 0;
            int n=Math.Min(count,32768-(int)(Position%32768));
            if(costUs>0&&Position%32768==0){
                long end=Now()+Stopwatch.Frequency*costUs/1000000;
                while(Now()<end)Thread.SpinWait(15);
            }
            n=base.Read(b,start,n);
            while(next<boundaries.Length&&Position>=boundaries[next])ready[next++]=Now();
            return n;
        }
    }

    sealed class Samples {
        public List<double> spans=new(),total=new(),age=new(),core=new(),wait=new();
        public int peak,pauses;
        public object Summary(int arm,int cap,int runs){
            return new {fast=(arm&1)==1,capKiB=cap,runs,rectangles=age.Count,
                batchMs=Median(spans),batchP95= P95(spans),readMs=Median(wait),coreMs=Median(core),
                readyMs=Median(age),readyP95=P95(age),turnMs=Median(total),peak,pauses,
                batches=spans.Select(Round).ToArray()};
        }
    }
    static object Bench(string name,int w,int h,byte[][] bodies,int costUs,int repeats,int count,
                       MvsPipe normal,MvsPipe fast,bool sweep){
        var refs=new List<byte[]>();
        foreach(byte[] b in bodies){
            byte[] raw=new byte[w*h*4];
            var area=normal.Apply(0,0,w,h,b,raw,w);
            Require(area.w==w&&area.h==h,"reference");
            refs.Add(raw);
        }
        using var packed=new MemoryStream();
        var ends=new int[count];
        for(int i=0;i<count;i++){
            packed.Write(bodies[i%bodies.Length]);ends[i]=(int)packed.Length;
        }
        byte[] data=packed.ToArray();
        var caps=sweep ? new[]{32,64,128,256,512} : new[]{0,0,128,128};
        var stats=caps.Select(_=>new Samples()).ToArray();
        int tested=0;
        var frames=Enumerable.Range(0,count).Select(_=>new byte[w*h*4]).ToArray();
        var received=Enumerable.Range(0,count).Select(i=>new byte[bodies[i%bodies.Length].Length]).ToArray();
        for(int round=-1;round<repeats;round++){
            int[] order=sweep?Enumerable.Range(0,caps.Length).Select(i=>(i+round+1)%caps.Length).ToArray():
                new[]{0,1,3,2}.Select(i=>(i+round+1)%4).ToArray();
            foreach(int arm in order){
                int cap=caps[arm];
                var pipe=sweep?(name=="capacity-fast"?fast:normal):((arm&1)==0?normal:fast);
                var s=round<0?new Samples():stats[arm];
                using var src=new Source(data,ends,round<0?0:costUs);
                long zero=Now();
                ReadAhead ring=cap==0?null:new ReadAhead(src,cap*1024);
                try{
                    Stream input=(Stream)ring??src;
                    for(int i=0;i<count;i++){
                        long first=Now();
                        var body=received[i];
                        int off=0;
                        while(off<body.Length){
                            int got=input.Read(body,off,body.Length-off);
                            Require(got>0,"early eof");off+=got;
                        }
                        long read=Now();
                        var area=pipe.Apply(0,0,w,h,body,frames[i],w);
                        long end=Now();
                        Require(area.w==w&&area.h==h&&src.ready[i]>0&&read>=src.ready[i],"order");
                        s.wait.Add(Ms(first,read));s.total.Add(Ms(first,end));
                        s.core.Add(area.us*.001);s.age.Add(Ms(src.ready[i],end));
                    }
                    s.spans.Add(Ms(zero,Now()));
                    Require(input.Read(new byte[1],0,1)==0,"trailing");
                    if(ring!=null){s.peak=Math.Max(s.peak,ring.Peak);s.pauses+=ring.Pauses;}
                }finally{ring?.Dispose();}
                Require(ring==null||(ring.Stopped&&ring.Cleared),"reader cleanup");
                for(int i=0;i<count;i++){
                    Require(frames[i].AsSpan().SequenceEqual(refs[i%bodies.Length]),"pixel mismatch");
                    Require(received[i].AsSpan().SequenceEqual(bodies[i%bodies.Length]),"payload mismatch");
                    tested++;
                }
            }
        }
        return new{name,w,h,bytes=data.Length,costUs,count,tested,
            arms=stats.Select((s,i)=>s.Summary(sweep?(name=="capacity-fast"?1:0):i,caps[i],repeats)).ToArray()};
    }
    public static string Run(string host,string worker,string root,string[] values){
        DecoderHost=host;DecoderRoot=root;DecoderScript=worker;FastPixels=Avx2.IsSupported;
        var bodies=values.Select(v=>Convert.FromBase64String(v)).ToArray();
        FastMvs=false;
        using var normal=new MvsPipe();
        FastMvs=true;
        using var fast=new MvsPipe();
        var a=bodies.Take(3).ToArray();var b=bodies.Skip(3).Take(3).ToArray();
        var c=bodies.Skip(6).ToArray();
        Require(a.Length==3&&b.Length==3&&c.Length==3,"fixtures");
        var groups=new List<object>();
        groups.Add(Bench("small",256,144,a,0,8,18,normal,fast,false));
        groups.Add(Bench("mono",1280,720,b,0,8,12,normal,fast,false));
        groups.Add(Bench("mixed",1280,720,c,0,8,12,normal,fast,false));
        groups.Add(Bench("dct",1280,720,new[]{c[1]},0,8,12,normal,fast,false));
        groups.Add(Bench("overlap",1280,720,b,750,8,12,normal,fast,false));
        groups.Add(Bench("capacity",1280,720,b,750,10,12,normal,fast,true));
        groups.Add(Bench("capacity-fast",1280,720,b,750,10,12,normal,fast,true));
        return JsonSerializer.Serialize(new {avx2=FastPixels,groups});
    }
