    // Test-only source. A full DCT pair, a partial chroma step and
    // a partial restoration are dependent; none may be skipped.
    sealed class MvsSource58:MemoryStream {
        readonly byte[][] messages={
            Hex("0d000f1900000958368001ca56d0"),Hex("09010e1340a9436bb398"),Hex("09010e13405286d76730")
        };
        public long End;
        public int Emitted;
        volatile bool closed;
        int pos;
        public override int Read(byte[] dst,int at,int count){
            if(closed)return 0;
            if(pos==0){
                if(Emitted%3==0&&System.Environment.TickCount64>=End)return 0;
                System.Threading.Thread.Sleep(Emitted>0&&Emitted%501==0?175:15);
            }
            var message=messages[Emitted%3];
            int n=Math.Min(5,Math.Min(count,message.Length-pos));
            Buffer.BlockCopy(message,pos,dst,at,n);
            pos+=n;
            if(pos==message.Length){pos=0;Emitted++;}
            return n;
        }
        protected override void Dispose(bool disposing){closed=true;base.Dispose(disposing);}
    }
    public static void CheckLongMvs(int seconds){
        Require(seconds>=5&&seconds<=3600&&FastMvs&&BufferedReader,"soak_flags");
        using var worker=new MvsPipe();
        var raw=new byte[5120*2880*4];
        var blank=worker.Apply(0,0,5120,2880,Hex("000f1900000c0ff7c38736806d"),raw,5120);
        Require(blank.w==5120&&blank.h==2880&&raw[^4]==255,"initial_5k");
        var timer=Stopwatch.StartNew();
        using var source=new MvsSource58{End=System.Environment.TickCount64+seconds*1000L};
        using var queue=new ReadAhead(source,131072);
        int n=0,next=0,peak=0;
        long previous=0;
        var payload=new[]{new byte[13],new byte[9],new byte[9]};
        try{
            for(int size;(size=queue.ReadByte())!=-1;){
                int step=n%3;
                var body=payload[step];
                Require(size==body.Length,"soak_fragment");
                queue.ReadExactly(body);
                int x=((n/3)%320)*16,y=((n/3)/320%360)*8;
                var result=worker.Apply(x,y,16,8,body,raw,5120);
                Require(result.w>0,"soak_pixels");
                for(int row=0;row<8;row++)for(int col=0;col<16;col++){
                    int p=4*((row+y)*5120+x+col);
                    bool red=step==1&&col<8;
                    Require(raw[p]==148&&raw[p+1]==(red?147:148)&&raw[p+2]==(red?151:148)&&raw[p+3]==255,"soak_pixel");
                }
                n++;long now=timer.ElapsedMilliseconds;peak=Math.Max(peak,(int)(now-previous));previous=now;
                if(now>=next*1000L){
                    GC.Collect();GC.WaitForPendingFinalizers();GC.Collect();
                    using var host=Process.GetCurrentProcess();
                    var stats=worker.Resources();
                    Note($"sampleSec={next} decoded={n} managed={GC.GetTotalMemory(false)} hostPrivate={host.PrivateMemorySize64} hostHandles={host.HandleCount} workerPrivate={stats.bytes} workerHandles={stats.handles}");
                    next+=60;
                }
            }
            queue.Dispose();
            Require(queue.Stopped&&queue.Cleared&&n%3==0&&n==source.Emitted,"soak_end");
            Note($"testedMs={timer.ElapsedMilliseconds} updates={n} maxGapMs={peak} highWater={queue.Peak} pauses={queue.Pauses} verifiedPixels={128L*n} joined=1");
        }finally{Array.Clear(raw);foreach(var b in payload)Array.Clear(b);}
    }
