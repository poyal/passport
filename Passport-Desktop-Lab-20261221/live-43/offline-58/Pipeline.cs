    static void Check(bool v,string why){if(!v)throw new InvalidDataException(why);}
    static double Clock()=>Stopwatch.GetTimestamp()*1000d/Stopwatch.Frequency;
    const int Size=256*144*4;
    static byte[][] Patterns(){
        var a=new byte[16][];
        for(int n=0;n<a.Length;n++){
            var p=new byte[Size];
            for(int y=0;y<144;y++)for(int x=0;x<256;x++){
                int i=(y*256+x)*4;
                p[i]=(byte)((x+3*n)^(y&7));p[i+1]=(byte)(y+n);p[i+2]=(byte)(n+x/8);p[i+3]=255;
            }
            a[n]=p;
        }
        return a;
    }
    static readonly byte[][] images=Patterns();
    static byte[] Block(byte[] buf){
        using var m=new MemoryStream();
        using(var z=new ZLibStream(m,CompressionLevel.Fastest,true))z.Write(buf);
        return m.ToArray();
    }
    static readonly byte[][] compressed=images.Select(Block).ToArray();
    static void Delay(int milliseconds){
        if(milliseconds<=0)return;
        double end=Clock()+milliseconds;
        if(milliseconds>=10)Thread.Sleep(milliseconds);
        else while(Clock()<end)Thread.SpinWait(60);
    }
    // Private synthetic byte stream. Header = sequence, length and the
    // local time of publication. No TCP listener and no remote machine.
    sealed class Source:MemoryStream {
        public int Total,Gap,Outage;
        public double Until=double.PositiveInfinity;
        public bool Failing=false;
        int number,offset;
        readonly byte[] data=new byte[16+compressed.Max(b=>b.Length)];
        int left;
        volatile bool stopped;
        public override int Read(byte[] dst,int at,int n){
            if(stopped)return 0;
            if(left==0){
                if(number>=Total||Clock()>=Until){if(Failing)throw new IOException("synthetic reset");return 0;}
                Delay(Gap);
                if(Outage>0&&number>0&&number%211==0)Delay(Outage);
                if(stopped)return 0;
                var frame=compressed[number%images.Length];
                BitConverter.TryWriteBytes(data.AsSpan(),number++);
                BitConverter.TryWriteBytes(data.AsSpan(4),frame.Length);
                BitConverter.TryWriteBytes(data.AsSpan(8),Clock());
                frame.CopyTo(data,16);left=16+frame.Length;offset=0;
            }
            int take=Math.Min(n,Math.Min(left,4093));
            Buffer.BlockCopy(data,offset,dst,at,take);
            left-=take;offset+=take;return take;
        }
        protected override void Dispose(bool disposing){stopped=true;base.Dispose(disposing);}
    }
    sealed class Canvas {
        readonly object gate=new();
        int latest=-1;
        readonly byte[] front=new byte[Size];
        bool done;
        public int Shown,Last=-1;
        public Exception Fault;
        public readonly List<double> latency=new();
        double born;
        public void Publish(byte[] pixels,int number,double sent){
            lock(gate){
                Buffer.BlockCopy(pixels,0,front,0,Size);latest=number;born=sent;Monitor.PulseAll(gate);
            }
        }
        public void Complete(){lock(gate){done=true;Monitor.PulseAll(gate);}}
        public void Display(int cost){
            var screen=new byte[Size];
            try{
                while(true){
                    double sent;
                    lock(gate){
                        while(!done&&Last==latest)Monitor.Wait(gate);
                        if(latest==Last)return;
                        Check(latest>Last,"out of order");
                        Buffer.BlockCopy(front,0,screen,0,Size);Last=latest;sent=born;
                    }
                    Check(screen.AsSpan().SequenceEqual(images[Last%16]),"torn display");
                    Delay(cost);Shown++;latency.Add(Clock()-sent);
                }
            }catch(Exception e){Fault=e;}
        }
    }
    static object Sample(int index){
        GC.Collect();GC.WaitForPendingFinalizers();GC.Collect();
        using var p=Process.GetCurrentProcess();p.Refresh();
        return new {second=index,managed=GC.GetTotalMemory(false),workingSet=p.WorkingSet64,privateBytes=p.PrivateMemorySize64,
                    handles=p.HandleCount,threads=p.Threads.Count};
    }
    static object Benchmark(bool concurrent,int total,int gap,int cost,int draw,int capacity,int seconds=0,int outage=0){
        var samples=new List<object>();
        using var src=new Source{Total=total,Gap=gap,Outage=outage};
        var ui=new Canvas();
        var thread=new Thread(()=>ui.Display(draw)){IsBackground=true,Name="Lab synthetic display"};
        var head=new byte[16];var zipped=new byte[Size*2];var pixels=new byte[Size];
        int count=0,next=0,stalls=0;double maxGap=0;
        long bytes=0;
        double start=Clock(),previous=start;
        if(seconds>0)src.Until=start+seconds*1000d;
        var pump=concurrent?new ReadAhead(src,capacity):null;
        Stream wire=concurrent?(Stream)pump:src;
        thread.Start();
        try{
            for(;;){
                int k=wire.Read(head,0,16);
                if(k==0)break;
                wire.ReadExactly(head,k,16-k);
                int id=BitConverter.ToInt32(head),n=BitConverter.ToInt32(head,4);
                double sent=BitConverter.ToDouble(head,8);
                Check(id==count&&n>0&&n<=zipped.Length,"sequence or size");
                wire.ReadExactly(zipped,0,n);bytes+=n+16;
                using(var buf=new MemoryStream(zipped,0,n,false))
                using(var z=new ZLibStream(buf,CompressionMode.Decompress)){
                    z.ReadExactly(pixels);Check(z.ReadByte()==-1,"trailing output");
                }
                Check(pixels.AsSpan().SequenceEqual(images[id%16]),"lost delta");
                Delay(cost);
                ui.Publish(pixels,id,sent);count++;
                double now=Clock(),delta=now-previous;previous=now;
                maxGap=Math.Max(delta,maxGap);
                if(delta>150)stalls++;
                if(seconds>0&&(now-start)>=next*1000){
                    var sample=Sample(next);samples.Add(sample);next+=30;
                    Console.WriteLine("sample="+JsonSerializer.Serialize(sample)+" frames="+count);
                }
            }
        }finally{
            ui.Complete();
            try{wire.Dispose();}finally{Check(thread.Join(3000),"display join");}
        }
        if(ui.Fault!=null)throw ui.Fault;
        Check(count>0&&ui.Last==count-1&&(seconds>0||count==total),"final frame");
        if(pump!=null)Check(pump.Stopped&&pump.Cleared&&pump.Peak<=capacity,"shutdown");
        double elapsed=Clock()-start;ui.latency.Sort();
        double P(double fraction)=>Math.Round(ui.latency[(int)Math.Ceiling(fraction*ui.Shown)-1],2);
        return new{concurrent,count,shown=ui.Shown,coalesced=count-ui.Shown,bytes,gap,cost,draw,outage,
                   elapsedMs=Math.Round(elapsed,2),fps=Math.Round(1000*count/elapsed,2),p50=P(.5),p95=P(.95),
                   maxGapMs=Math.Round(maxGap,1),stalls,capacity,peak=pump?.Peak??0,pauses=pump?.Pauses??0,
                   finalFrame=ui.Last,stopped=!thread.IsAlive&&(pump==null||pump.Stopped),samples};
    }
    public static string Soak(int seconds){
        Check(seconds>=10&&seconds<=3600,"duration");
        Benchmark(true,24,0,0,0,65536);
        var before=Sample(-1);
        var run=Benchmark(true,int.MaxValue,14,0,0,131072,seconds,240);
        var after=Sample(seconds);
        return JsonSerializer.Serialize(new{before,run,after});
    }
