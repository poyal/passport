    // One bounded, local 12-byte stream. Positive serials request refresh.
    // Only an explicitly controlled tab may also supply negative event codes.
    sealed class ChartRenewal {
        readonly Stream pipe;
        readonly byte[] note=new byte[12];
        System.Threading.Tasks.Task<int> read;
        int offset,requested,issued;
        long arrival;
        internal readonly Action<byte[]> Fixture;
        internal ChartRenewal(Stream input,Action<byte[]> fixture=null){
            pipe=input;
            Fixture=fixture;
            read=pipe.ReadAsync(note,0,note.Length);
        }
        internal int Issued=>issued;
        internal static bool Eligible(int serial,int expected,int issued,int priorSerial,
            long age,long quiet,long sinceEnable,int left,bool boundary){
            return boundary&&serial>=2&&serial==expected&&issued<2&&serial>priorSerial&&
                age>=0&&age<=1500&&quiet>=1000&&sinceEnable>=1800&&left>=1500;
        }
        int previous;
        internal bool Drain(TabInput input=null){
            int left=input==null?1:64;
            while(left-->0&&read!=null&&read.IsCompleted){
                int n=read.GetAwaiter().GetResult();
                if(n==0){read=null;requested=0;return false;}
                offset+=n;
                if(offset==note.Length){
                    int code=System.Buffers.Binary.BinaryPrimitives.ReadInt32LittleEndian(note);
                    if(code>=0){
                        requested=code;
                        arrival=System.Buffers.Binary.BinaryPrimitives.ReadInt64LittleEndian(note.AsSpan(4));
                    }else{
                        Require(input!=null,"unexpected_tab_input");
                        input.Apply(code,System.Buffers.Binary.BinaryPrimitives.ReadInt32LittleEndian(note.AsSpan(4)),
                            System.Buffers.Binary.BinaryPrimitives.ReadInt32LittleEndian(note.AsSpan(8)));
                    }
                    Array.Clear(note);
                    offset=0;
                }
                read=pipe.ReadAsync(note,offset,note.Length-offset);
            }
            return read!=null;
        }
        internal bool Poll(int serial,long quiet,long sinceEnable,int left,bool boundary,bool drained=false){
            if(!drained&&!Drain())return false;
            if(requested<=0)return false;
            long stamp=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if(requested!=serial||!boundary||arrival<=0||arrival>stamp||stamp-arrival>1500){
                requested=0;return false;
            }
            if(!Eligible(serial,requested,issued,previous,stamp-arrival,quiet,sinceEnable,left,boundary))return false;
            previous=serial;requested=0;issued++;
            return true;
        }
    }
    // Runs only on the existing network thread, between complete messages.
    bool TryChartRenewal(long now){
        var t=tabFeed;
        if(t?.Chart==null||!pushing||closing||!mvsArmed||at!=pending.Length||
           wire is not ReadAhead pump||pump.DataAvailable)return false;
        long quiet=now-pushLastPixel;
        if(!t.Chart.Poll(t.Serial,quiet,now-pushLastEnable,MillisLeft,t.AtBoundary,tabInput!=null))return false;
        if(closing||pump.DataAvailable||MillisLeft<1500)return false;
        return true;
    }
    int chartAwaitingRefresh;
    bool chartRefreshSent;
    bool RenewChart(long now,Action<byte[]> fixture=null){
        if(!TryChartRenewal(now))return false;
        EnablePush(fixture??tabFeed.Chart.Fixture);
        chartAwaitingRefresh=tabFeed.Serial;
        Console.Error.WriteLine($"renewed {tabFeed.Serial} {now} {now-pushLastPixel}");
        return true;
    }
    // Only the long view-only chart can reach this path on a real link.
    // Require a previously accepted missing-marker notice and a completed
    // renewal on this exact serial. Issue at most one redraw per connection.
    bool RefreshChart(long now,Action<byte[]> fixture=null){
        if(chartAwaitingRefresh<2||chartRefreshSent||tabFeed?.Chart==null||
           (fixture==null&&!LongChart))return false;
        if(closing||!pushing||!mvsArmed||MillisLeft<4000||tabFeed.Serial!=chartAwaitingRefresh||
           !tabFeed.AtBoundary||at!=pending.Length||wire is not ReadAhead pump||pump.DataAvailable){
            chartAwaitingRefresh=0;
            return false;
        }
        if(now-pushLastEnable<1500||now-pushLastPixel<2500)return false;
        var q=Incremental();
        q[1]=0; // same full-display request used at MVS startup
        if(pump.DataAvailable||closing){chartAwaitingRefresh=0;return false;}
        chartRefreshSent=true;
        if(fixture==null)Send(q);else fixture(q);
        Console.Error.WriteLine($"chartRefresh {tabFeed.Serial} {now} {now-pushLastPixel} {pump.Levels().bytes}");
        return true;
    }
    // Instrumented 15- and 120-minute charts. Independent of the network reader:
    // a partially read message must still produce a sample. These are
    // lifetime counters, not packet contents. A real sender is unobserved.
    sealed class ChartPulse:IDisposable {
        readonly DisplayProbe owner;
        readonly TabWriter writer;
        readonly ReadAhead reader;
        readonly ChartPipe fixture;
        readonly System.Threading.Timer timer;
        readonly object gate=new object();
        bool closed;
        int sequence;
        readonly int limit;
        internal ChartPulse(DisplayProbe p,ReadAhead input,ChartPipe synthetic=null){
            owner=p;writer=p.tabFeed;reader=input;fixture=synthetic;
            Require(writer.Chart!=null&&reader!=null&&(synthetic!=null||LongChart),"pulse_mode");
            limit=synthetic==null&&TabMinutes==120?14500:1900;
            timer=new System.Threading.Timer(_=>Take(),null,250,500);
        }
        void Take(){
            lock(gate){
                if(closed||sequence>=limit)return;
                var flushed=writer.Flushed;
                var serial=writer.Serial;
                var begun=writer.Begun;
                var ring=reader.Levels();
                long sent=fixture?.Sent??-1;
                var now=owner.time.ElapsedMilliseconds;
                // Never interpret an absent host counter as zero bytes sent.
                Console.Error.WriteLine($"chartPulse {++sequence} {now} {sent} {ring.bytes} {ring.buffered} {begun} {serial} {flushed} {owner.pushEnables} {owner.pushTickles}");
            }
        }
        public void Dispose(){
            timer.Dispose();
            lock(gate){
                if(closed)return;
                Take();closed=true;
            }
        }
    }
    // No sockets. Model an idle stream, or a fragment waiting in the ring.
    sealed class ChartPipe:MemoryStream{
        readonly object gate=new object();
        bool stopped;
        internal ChartPipe(int length){SetLength(length);}
        long sent;
        internal long Sent=>System.Threading.Interlocked.Read(ref sent);
        internal void Publish(ReadOnlySpan<byte> bytes,bool suppress=false){
            System.Threading.Interlocked.Add(ref sent,bytes.Length);
            if(suppress)return;
            lock(gate){
                long start=Position;Position=Length;Write(bytes);Position=start;
                System.Threading.Monitor.PulseAll(gate);
            }
        }
        public override int Read(byte[] b,int i,int n){
            lock(gate){
                while(!stopped&&Position==Length)System.Threading.Monitor.Wait(gate);
                return stopped?0:base.Read(b,i,n);
            }
        }
        protected override void Dispose(bool disposing){
            lock(gate){
                stopped=true;Array.Clear(GetBuffer());
                base.Dispose(disposing);System.Threading.Monitor.PulseAll(gate);
            }
        }
    }
    public static void CheckRenewalBoundaries(){
        int passed=0;
        void Check(bool ok){Require(ok,"chart_boundary_"+passed);passed++;}
        bool Accept(int s=2,int expected=2,int issued=0,int prior=0,long age=0,long quiet=1000,
                    long enable=1800,int left=1500,bool ready=true)=>
            ChartRenewal.Eligible(s,expected,issued,prior,age,quiet,enable,left,ready);
        Check(Accept());Check(Accept(age:1500));Check(!Accept(age:1501));Check(!Accept(age:-1));
        Check(!Accept(quiet:999));Check(!Accept(enable:1799));Check(!Accept(left:1499));
        Check(!Accept(ready:false));Check(!Accept(s:1,expected:1));Check(!Accept(s:3));
        Check(!Accept(prior:2));Check(!Accept(issued:2));Check(Accept(s:4,expected:4,prior:2,issued:1));
        // An idle desktop alone must stay idle for the whole test, including
        // the 21938 ms gap seen in run 4. Exercise the opt-in input too.
        var idle=new ChartRenewal(Stream.Null);
        for(int ms=0;ms<=60000;ms++)
            Require(!idle.Poll(2,ms,ms,60000-ms,true),"renewed_idle");
        byte[] Command(int serial,long delta=0){
            var b=new byte[12];
            System.Buffers.Binary.BinaryPrimitives.WriteInt32LittleEndian(b,serial);
            System.Buffers.Binary.BinaryPrimitives.WriteInt64LittleEndian(b.AsSpan(4),
                DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+delta);return b;
        }
        foreach(int length in new[]{0,1,4,11}){
            var truncated=new ChartRenewal(new MemoryStream(Command(2),0,length));
            Check(!truncated.Poll(2,5000,5000,5000,true));
            Check(!truncated.Poll(2,5000,5000,5000,true));
        }
        using var output=new MemoryStream();
        using var writer=new TabWriter(16,16,false,output);
        using var test=new DisplayProbe{time=Stopwatch.StartNew(),tabFeed=writer,
            width=16,height=16,mvsArmed=true,pushing=true};
        var raw=new byte[16*16*4];
        writer.Raw(0,0,16,16,raw);writer.Commit();
        writer.Raw(0,0,8,8,raw);writer.Commit();
        var pump=new ReadAhead(new ChartPipe(513),256,true);
        test.wire=pump;
        try{
            Check(System.Threading.SpinWait.SpinUntil(()=>pump.Levels().pauses>0,3000));
            void Signal(int seq=2,long delta=0){
                writer.Chart=new ChartRenewal(new MemoryStream(Command(seq,delta)));
            }
            Signal();Check(!test.TryChartRenewal(5000));
            pump.ReadExactly(new byte[512]);
            Check(System.Threading.SpinWait.SpinUntil(()=>pump.Levels().buffered==1,3000));
            Check(!test.TryChartRenewal(5000));Check(pump.ReadByte()==0);
            test.pending=new byte[]{0};Check(!test.TryChartRenewal(5000));test.at=1;
            test.closing=true;Check(!test.TryChartRenewal(5000));test.closing=false;
            test.mvsArmed=false;Check(!test.TryChartRenewal(5000));test.mvsArmed=true;
            Check(test.TryChartRenewal(5000));Check(!test.TryChartRenewal(10000));
            Signal(2,-5000);Check(!test.TryChartRenewal(5000));
            Signal(3);Check(!test.TryChartRenewal(5000));
            Signal();writer.Mvs(0,0,8,8,new byte[]{1,1,1});
            Check(!test.TryChartRenewal(5000));
            writer.Commit();Check(!test.TryChartRenewal(5000));
            Signal(2);Check(!test.TryChartRenewal(5000));
            Signal(3);Check(test.TryChartRenewal(5000));
            Check(pump.LastPublishedUs>0&&pump.Levels().buffered==0&&pump.Levels().bytes==513);
        }finally{pump.Dispose();}
        Check(pump.Stopped&&pump.Cleared);
        Console.Error.WriteLine($"chartBoundary {passed} 60001");
    }
    // No socket, authentication or remote desktop is used in these cases.
    public static void CheckRefreshBoundaries(){
        int passed=0,sent=0;
        void Check(bool ok){Require(ok,"refresh_boundary_"+passed);passed++;}
        using var output=new MemoryStream();
        using var writer=new TabWriter(16,16,false,output);
        var raw=new byte[16*16*4];
        for(int n=0;n<2;n++){writer.Raw(0,0,16,16,raw);writer.Commit();}
        var source=new ChartPipe(0);
        using var pump=new ReadAhead(source,256,true);
        using var test=new DisplayProbe{time=new Stopwatch(),tabFeed=writer,wire=pump,
            width=5120,height=2880,pending=Array.Empty<byte>(),mvsArmed=true,pushing=true,
            pushLastPixel=1000,pushLastEnable=2000};
        writer.Chart=new ChartRenewal(Stream.Null);
        void Capture(byte[] q){
            Check(q.SequenceEqual(Hex("03000000000014000b40")));
            sent++;
        }
        bool Try(long now=3500)=>test.RefreshChart(now,Capture);
        Check(!Try()); // No prior renewal.
        test.chartAwaitingRefresh=1;Check(!Try());
        test.chartAwaitingRefresh=2;Check(!Try(3499));
        test.pushLastPixel=1001;Check(!Try());test.pushLastPixel=1000;
        test.closing=true;Check(!Try());test.closing=false;Check(!Try());
        test.chartAwaitingRefresh=2;test.pushing=false;Check(!Try());test.pushing=true;
        test.chartAwaitingRefresh=2;test.mvsArmed=false;Check(!Try());test.mvsArmed=true;
        test.chartAwaitingRefresh=2;test.pending=new byte[1];Check(!Try());test.at=1;
        test.chartAwaitingRefresh=2;source.Publish(new byte[]{42});
        Check(System.Threading.SpinWait.SpinUntil(()=>pump.DataAvailable,3000));
        Check(!Try());Check(pump.ReadByte()==42);Check(!Try());
        test.chartAwaitingRefresh=2;writer.Raw(0,0,16,16,raw);Check(!Try());writer.Commit();
        test.chartAwaitingRefresh=2;Check(!Try()); // A new serial supersedes the request.
        Check(sent==0);
        test.chartAwaitingRefresh=3;Check(Try());Check(!Try(10000));
        test.chartAwaitingRefresh=3;Check(!Try(12000));Check(sent==1);
        Console.Error.WriteLine($"refreshBoundary {passed} {sent}");
    }
    // Deliver the local notice in two parts. Leave the control stream open
    // until the receiving loop exits, as a real trial controller would.
    sealed class DelayedNotice:MemoryStream {
        readonly System.Threading.Tasks.TaskCompletionSource<int> eof=new();
        int calls;
        public override async System.Threading.Tasks.Task<int> ReadAsync(byte[] b,int offset,int count,
            System.Threading.CancellationToken token){
            if(++calls==1){
                System.Buffers.Binary.BinaryPrimitives.WriteInt32LittleEndian(b.AsSpan(offset,4),2);
                return 4;
            }
            if(calls==2){
                await System.Threading.Tasks.Task.Delay(1300,token).ConfigureAwait(false);
                System.Buffers.Binary.BinaryPrimitives.WriteInt64LittleEndian(b.AsSpan(offset,8),
                    DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                return 8;
            }
            return await eof.Task.ConfigureAwait(false);
        }
        protected override void Dispose(bool disposing){eof.TrySetResult(0);base.Dispose(disposing);}
    }
    // Exercise the real AwaitPushData -> CheckPush path. The timer releases
    // a local sentinel after the recorded silence, including the ignore case.
    public static void CheckChartWait(){
        const int gap=21938;
        void Run(int mode){
            using var writer=new TabWriter(16,16,false,Stream.Null);
            using var test=new DisplayProbe{time=new Stopwatch(),tabFeed=writer,
                pending=Array.Empty<byte>(),width=16,height=16,mvsArmed=true,pushing=true,pushEnables=1};
            var raw=new byte[16*16*4];
            for(int i=0;i<2;i++){writer.Raw(0,0,16,16,raw);writer.Commit();}
            var source=new ChartPipe(0);
            using var pump=new ReadAhead(source,256,true);
            test.wire=pump;
            using var notice=new DelayedNotice();
            long sentAt=0;
            test.time.Start();
            writer.Chart=new ChartRenewal(mode==0?Stream.Null:notice,packet=>{
                Require(packet.Length==16&&packet[0]==9&&U16(packet,2)==1&&U16(packet,12)==16&&
                    U16(packet,14)==16&&sentAt==0&&mode!=0,"wait_unexpected_subscription");
                sentAt=test.time.ElapsedMilliseconds;
                if(mode==1)source.Publish(new byte[]{7});
            });
            using var cancel=new System.Threading.ManualResetEventSlim(false);
            var end=new System.Threading.Thread(()=>{
                while(!cancel.IsSet){
                    long left=gap-test.time.ElapsedMilliseconds;
                    if(left<=0){source.Publish(new byte[]{8});break;}
                    if(cancel.Wait((int)left))break;
                }
            });
            end.Start();
            try{
                Require(test.AwaitPushData(),"wait_timeout");
                long elapsed=test.time.ElapsedMilliseconds;
                int count=test.pushEnables-1;
                Require(pump.ReadByte()==(mode==1?7:8)&&count==(mode==0?0:1),"wait_wrong_wake");
                Require(mode==1?elapsed<gap:elapsed>=gap,"wait_gap");
                Require(mode==0?sentAt==0:sentAt>=1800&&sentAt<gap,"wait_sent");
                Console.Error.WriteLine($"chartWait {mode} {elapsed} {count} {sentAt}");
            }finally{cancel.Set();end.Join();}
        }
        System.Threading.Tasks.Parallel.For(0,3,Run);
    }
    // At serial 2 the synthetic sender stops. Only a normal subscription
    // resumes this fixture. Ignore simulates a sender that does not recover.
    bool ChartFixtureWait(string mode,ChartPipe sender,byte[] held){
        bool fragment=mode=="Fragment";
        bool redraw=Environment.GetEnvironmentVariable("PASSPORT_LAB_TEST_REFRESH")=="1";
        bool link=mode=="LinkRetry"||mode=="LinkFull"||mode=="LinkSilent"||mode=="LinkReturn";
        // On these hidden fixtures only the specified wire request can
        // release the next update. LinkReturn is an independent recovery.
        var finish=time.ElapsedMilliseconds+(link?(mode=="LinkReturn"?1700:17500):fragment?2450:redraw?5150:4200);
        while(time.ElapsedMilliseconds<finish){
            long now=time.ElapsedMilliseconds;
            if(RenewChart(now,message=>{
                Require(message.Length==16&&message[0]==9&&U16(message,2)==1&&U32(message,4)==0&&
                    U16(message,12)==width&&U16(message,14)==height,"chart_subscription");
            })){
                Require(!fragment,"renewed_fragment");
                if(mode=="LinkRetry")return true;
                if(!redraw&&mode!="Ignore")return true;
            }
            if(redraw&&RefreshChart(now,message=>{
                Require(message.Length==10&&message[0]==3&&message[1]==0&&
                  U16(message,2)==0&&U16(message,4)==0&&U16(message,6)==width&&U16(message,8)==height,"chart_full");
            })){
                Require(!fragment,"refresh_fragment");
                if(mode=="LinkFull")return true;
                if(!link&&mode!="Ignore")return true;
                // A generated update may stop before the transport, in
                // transit, or in the reader. No network faults are injected.
                string fault=Environment.GetEnvironmentVariable("PASSPORT_LAB_CHART_FAULT");
                if(fault=="loss"||fault=="backlog")sender.Publish(held,fault=="loss");
            }
            System.Threading.Thread.Sleep(3);
        }
        return fragment||mode=="LinkReturn";
    }
