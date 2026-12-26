    sealed class Blocked:MemoryStream {
        readonly ManualResetEventSlim wait=new();
        public override int Read(byte[] data,int offset,int n){wait.Wait();return 0;}
        protected override void Dispose(bool disposing){wait.Set();base.Dispose(disposing);}
    }
    static void TestShutdown(){
        using(var empty=new ReadAhead(new Blocked(),1024)){
            empty.ReadTimeout=30;
            try{empty.ReadByte();throw new Exception("timeout missing");}catch(IOException){}
            empty.ReadTimeout=3000;
            var task=System.Threading.Tasks.Task.Run(()=>{
                try{empty.ReadByte();return false;}catch(ObjectDisposedException){return true;}
            });
            Thread.Sleep(20);empty.Dispose();empty.Dispose();
            Check(task.Wait(1500)&&task.Result&&empty.Cleared,"cancel blocked input");
        }
        var fail=new Source{Total=1,Failing=true};
        using(var e=new ReadAhead(fail,512)){
            var first=new byte[16+compressed[0].Length];e.ReadExactly(first);
            Check(first.AsSpan(16).SequenceEqual(compressed[0]),"drain before failure");
            try{e.ReadByte();throw new Exception("missing reset");}catch(IOException ex){Check(ex.InnerException is IOException,"source exception");}
        }
        var random=new Random(58);
        for(int j=0;j<100;j++){
            var payload=new byte[random.Next(512,32768)];random.NextBytes(payload);
            var reader=new ReadAhead(new MemoryStream(payload),257+j);
            if(j%2==0){
                byte[] result=new byte[payload.Length];reader.ReadExactly(result);
                Check(result.AsSpan().SequenceEqual(payload)&&reader.ReadByte()==-1,"wrap");
            }else{
                Check(SpinWait.SpinUntil(()=>reader.DataAvailable,1000),"blocked full");
            }
            reader.Dispose();Check(reader.Cleared&&reader.Stopped,"cleanup");
        }
    }
    public static string TestAll(){
        TestShutdown();
        Benchmark(false,24,0,0,0,524288);
        Benchmark(true,24,0,0,0,524288);
        var runs=new List<object>();
        for(int i=0;i<3;i++){
            runs.Add(Benchmark(i%2==0,120,3,3,1,524288));
            runs.Add(Benchmark(i%2!=0,120,3,3,1,524288));
        }
        var sweep=new List<object>();
        int[] sizes={32768,65536,131072,262144,524288};
        for(int k=0;k<3;k++){
            for(int j=0;j<sizes.Length;j++)sweep.Add(Benchmark(true,120,3,3,1,sizes[(j+2*k)%sizes.Length]));
        }
        var stalled=Benchmark(true,480,0,0,4,32768);
        var jitter=Benchmark(true,450,1,0,0,131072,0,220);
        return JsonSerializer.Serialize(new{runs,sweep,stalled,jitter,shutdownCases=102,bytesPerPacket=compressed.Select(b=>16+b.Length).ToArray()});
    }
