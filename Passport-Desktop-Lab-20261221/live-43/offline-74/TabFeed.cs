    // The same authenticated RFB reader is used by the isolated tab and
    // the standalone viewer. No password, metadata, paths or logs in the pipe.
    public static bool TabOutput;
    public static bool TabRetry;
    // Explicit developer check only. One full request still seeds the tab.
    // The first subscription is deferred until the local refresh button.
    public static bool DeferFirstSubscription;
    // 0 = wait, 1 = existing keepalive response, 2 = one silent-start retry.
    // An earlier keepalive renewal counts as the second subscription.
    static int TabRenewal(bool retry,bool updated,int enables,long elapsed,bool tickle,int left){
        if(left<=0||elapsed<0)return 0;
        if(tickle&&elapsed>=1800)return 1;
        return retry&&!updated&&enables==1&&elapsed>=2350&&left>=1500?2:0;
    }
    TabWriter tabFeed;
    sealed class TabWriter:IDisposable {
        readonly Stream output;
        readonly int stride;
        readonly byte[] packet;
        int cursor=8,count;
        internal readonly bool Timed=Environment.GetEnvironmentVariable("PASSPORT_LAB_STAGES")=="1";
        internal readonly bool Pipeline=Environment.GetEnvironmentVariable("PASSPORT_LAB_PIPELINE")=="1";
        internal readonly bool Flow=Environment.GetEnvironmentVariable("PASSPORT_LAB_FLOW")=="1";
        readonly bool handoff=Environment.GetEnvironmentVariable("PASSPORT_LAB_HANDOFF")=="1";
        internal readonly bool FastFeed=Environment.GetEnvironmentVariable("PASSPORT_LAB_FASTFEED")=="1";
        internal ReadAhead Meter;
        static long CounterUs()=>(long)(Stopwatch.GetTimestamp()*(1000000.0/Stopwatch.Frequency));
        long beginUs;
        internal void ReportPressure(){
            if(!Flow||!Timed||Meter==null)return;
            var p=Meter.Pressure();
            Console.Error.WriteLine($"pressure {serial} {p.count} {p.blocked} {p.resume} {p.longest} {p.used}");
        }
        long firstMs,queueAge;
        int serial;
        internal int Serial=>System.Threading.Volatile.Read(ref serial);
        int lastFlushed;
        internal int Flushed=>System.Threading.Volatile.Read(ref lastFlushed);
        internal int Begun=>System.Threading.Volatile.Read(ref reads);
        internal bool AtBoundary=>cursor==8&&count==0;
        internal ChartRenewal Chart;
        internal bool HasDelta=>serial>1;
        long retryMs=-1,retryBytes=-1;
        internal void NoteRetry(long now,ReadAhead reader){
            Require(!HasDelta&&retryMs<0,"duplicate_renewal");
            retryMs=now;retryBytes=reader?.Levels().bytes??0;
        }
        internal void ReportReader(ReadAhead reader){
            if(!Timed)return;
            var s=reader.Levels();
            Console.Error.WriteLine($"reader {retryMs} {retryBytes} {s.bytes} {s.buffered} {s.peak} {s.pauses}");
        }
        int reads;
        long origin,previous,firstDelta=-1,longest;
        internal void StartWatch(){if(Timed)origin=previous=Environment.TickCount64;}
        internal void ReportWatch(int enables,int tickles){
            if(!Timed)return;
            if(Chart!=null&&Meter!=null){
                long published=Meter.LastPublishedUs;
                Console.Error.WriteLine($"finalRead {serial} {published} {CounterUs()}");
            }
            long tail=Environment.TickCount64-previous;
            Console.Error.WriteLine($"watch {reads} {serial-1} {enables} {tickles} {firstDelta} {Math.Max(longest,tail)} {tail}");
        }
        internal long MvsCount,MvsBody;
        long saved;
        long committedCount,committedBody,committedSaved;
        internal int ReadLarge(int x,int y,int w,int h,int length,Func<int,byte[]> read){
            Begin(x,y,w,h,1011,length);
            int start=cursor;
            while(cursor-start<length){
                int n=Math.Min(262144,length-(cursor-start));
                byte[] chunk=read(n);
                try{
                    Require(chunk.Length==n,"short_chunk");
                    Buffer.BlockCopy(chunk,0,packet,cursor,n);cursor+=n;
                }finally{Array.Clear(chunk);}
            }
            if(Timed){MvsCount++;MvsBody+=length;saved+=length;}
            return packet[start];
        }
        internal void BeginUpdate(bool pendingData,ReadAhead reader){
            if(!Timed)return;
            if(Flow)beginUs=CounterUs();
            reads++;
            firstMs=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            double head=pendingData?0:reader?.HeadPublishedMs??0;
            queueAge=head>0?Math.Max(0,(long)(ClockMs()-head)):-1;
        }
        static void Put(byte[] dest,int offset,int value)=>
            System.Buffers.Binary.BinaryPrimitives.WriteInt32LittleEndian(dest.AsSpan(offset),value);
        internal TabWriter(int w,int h,bool half,Stream output){
            Require(w>=1&&h>=1&&w<=5120&&h<=2880&&output.CanWrite,"tab_geometry");
            this.output=output;
            stride=w*4;
            packet=new byte[checked(stride*h+1048576+512*24+8)];
            byte[] start=new byte[16];
            Put(start,0,0x34375250);Put(start,4,w);Put(start,8,h);Put(start,12,half?1:0);
            output.Write(start);
            output.Flush();
        }
        void Begin(int x,int y,int w,int h,int type,int bytes){
            Require(count<512&&bytes>0&&cursor<=packet.Length-bytes-24,"tab_limit");
            Put(packet,cursor,x);Put(packet,cursor+4,y);
            Put(packet,cursor+8,w);Put(packet,cursor+12,h);
            Put(packet,cursor+16,type);Put(packet,cursor+20,bytes);
            cursor+=24;count++;
        }
        internal void Mvs(int x,int y,int w,int h,byte[] bytes){
            if(Timed){MvsCount++;MvsBody+=bytes.Length;}
            Begin(x,y,w,h,1011,bytes.Length);
            Buffer.BlockCopy(bytes,0,packet,cursor,bytes.Length);
            cursor+=bytes.Length;
        }
        internal void Raw(int x,int y,int w,int h,byte[] frame){
            Begin(x,y,w,h,0,checked(w*h*4));
            for(int row=0;row<h;row++){
                Buffer.BlockCopy(frame,(y+row)*stride+x*4,packet,cursor,w*4);
                cursor+=w*4;
            }
        }
        // Only complete, validated updates become visible downstream.
        internal bool Commit(){
            if(count==0)return false;
            Put(packet,0,cursor-4);Put(packet,4,count);
            ++serial;
            long published=Chart!=null&&Meter!=null?Meter.LastPublishedUs:0;
            if(Timed){
                if(serial>1){
                    long now=Environment.TickCount64;
                    if(firstDelta<0)firstDelta=now-origin;
                    longest=Math.Max(longest,now-previous);previous=now;
                }
                long end=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                if(Flow){
                    long finishUs=CounterUs();
                    Console.Error.WriteLine($"counter {serial} {(beginUs>0?beginUs:finishUs)} {finishUs}");
                    ReportPressure();
                    Console.Error.WriteLine($"copies {serial} {MvsBody} {saved}");
                }
                Console.Error.WriteLine($"receive {serial} {(firstMs>0?firstMs:end)} {end} {queueAge}");
            }
            long writing=handoff&&Timed&&Flow?CounterUs():0;
            output.Write(packet,0,cursor);
            output.Flush();
            if(Chart!=null)System.Threading.Volatile.Write(ref lastFlushed,serial);
            if(Chart!=null||writing!=0){
                long finished=CounterUs();
                if(writing!=0)Console.Error.WriteLine($"writing {serial} {writing}");
                Console.Error.WriteLine($"flushed {serial} {published} {finished}");
            }
            committedCount=MvsCount;committedBody=MvsBody;committedSaved=saved;
            Array.Clear(packet,0,cursor);
            cursor=8;count=0;
            return true;
        }
        // A deadline can interrupt ReadLarge after Begin but before Commit.
        // Discard the WHOLE pending update. Never publish a partial rectangle.
        internal void EndAtDeadline(){
            if(count==0)return;
            Array.Clear(packet,0,cursor);
            cursor=8;count=0;
            MvsCount=committedCount;MvsBody=committedBody;saved=committedSaved;
            if(Timed)Console.Error.WriteLine("discardedAtDeadline 1");
        }
        internal void Complete(){
            Require(count==0,"partial_tab_message");
            output.Write(new byte[4]);output.Flush();
        }
        public void Dispose(){Array.Clear(packet);}
    }
    public static void CheckTabDeadline(){
        using var output=new MemoryStream();
        using var w=new TabWriter(16,16,false,output);
        w.Mvs(0,0,8,8,new byte[]{0,1,2,3});
        Require(w.Commit(),"deadline_initial");
        long at=output.Length;
        w.Mvs(0,0,8,8,new byte[]{1,2,3});
        int parts=0;
        try{
            w.ReadLarge(0,8,8,8,262145,n=>{
                if(++parts==2)throw new InvalidDataException("deadline");
                return new byte[n];
            });
            throw new Exception("missing_deadline");
        }catch(InvalidDataException e)when(e.Message=="deadline"){}
        try{w.Complete();throw new Exception("accepted_partial");}
        catch(InvalidDataException e)when(e.Message=="partial_tab_message"){}
        w.EndAtDeadline();
        w.Complete();
        Require(output.Length==at+4&&BitConverter.ToInt32(output.GetBuffer(),(int)at)==0,"deadline_boundary");
        Require(!w.Timed||w.MvsCount==1&&w.MvsBody==4,"deadline_totals");
    }
    void StreamToTab(){
        Require(WholeDisplay&&width==5120&&height==2880&&PushCompare&&MvsTrial&&MatchedPush&&Rgb565&&
                !Measuring&&!ComparePipeline&&!PaceTrial&&!SparseMvs&&NativeWorker==null,"tab_mode");
        ReadSecureArea(true,null,false,Geometry);
        ReadSecureArea(false,(w,h,raw)=>{
            Require(w==width&&h==height,"tab_shape");
            using var output=Console.OpenStandardOutput();
            using var channel=new TabWriter(w,h,true,output);
            if(channel.Timed&&channel.Flow&&Environment.GetEnvironmentVariable("PASSPORT_LAB_CHART_RENEW")=="1")
                channel.Chart=new ChartRenewal(Console.OpenStandardInput());
            if(TabControl){
                Require(channel.Chart!=null&&LongChart&&enabled,"control_mode");
                tabInput=new TabInput(Send);
            }
            tabFeed=channel;
            var scratch=new byte[262144];
            using var z=new ZReader(Data);
            try{
                tabFeed.Raw(0,0,w,h,raw);
                tabFeed.Commit();
                channel.StartWatch();
                time.Restart();
                wireBytes=0;
                liveActive=true;
                AttachReader();
                channel.Meter=(ReadAhead)wire;
                Send(request565);
                pushing=true;
                ActivateMvs();
                using var pulse=channel.Chart!=null&&LongChart?new ChartPulse(this,channel.Meter):null;
                try{while(!closing&&MillisLeft>0)Delta(raw,z,scratch);}
                catch(InvalidDataException e)when(MillisLeft==0&&e.Message=="deadline"){channel.EndAtDeadline();}
                channel.ReportWatch(pushEnables,pushTickles);
                channel.ReportReader((ReadAhead)wire);
                if(channel.Timed)Console.Error.WriteLine($"traffic {wireBytes} {time.ElapsedMilliseconds} {channel.MvsCount} {channel.MvsBody} {rawRects} {zlibRects}");
                tabFeed.Complete();
            }finally{
                closing=true;tabFeed=null;
                try{tabInput?.Release();}catch(IOException){}catch(ObjectDisposedException){}
                tabInput=null;
                Array.Clear(scratch);
                wire.Dispose();
            }
        },true,Geometry);
    }
    // One synthetic packet at a time. Demand is scheduled independently of
    // decoding and the same bounded ReadAhead pump handles bytes as in live mode.
    sealed class ScheduledInput:MemoryStream {
        internal readonly List<(int offset,int frame)> items=new();
        internal readonly Stopwatch clock=new();
        internal Func<int,int,byte[]> packet;
        internal long end;
        int index,pos;
        byte[] data;
        volatile bool stop;
        public override int Read(byte[] dest,int start,int n){
            if(data==null){
                if(index==items.Count)return 0;
                var item=items[index];
                while(!stop&&clock.ElapsedMilliseconds<item.offset)System.Threading.Thread.Sleep(1);
                if(stop)return 0;
                data=packet(index+2,item.frame);index++;pos=0;
            }
            int take=Math.Min(n,data.Length-pos);
            Buffer.BlockCopy(data,pos,dest,start,take);pos+=take;
            if(pos==data.Length){end+=data.Length;data=null;}
            return take;
        }
        protected override void Dispose(bool disposing){stop=true;base.Dispose(disposing);}
    }
    // A synthetic RFB source paced against fixed deadlines. No socket, login,
    // desktop, input or capture. The 8-row band keeps Raw disjoint from MVS.
    public static void TabMotion(string path,bool regions){
        Require(TabOutput&&PushCompare&&MvsTrial&&Rgb565,"motion_mode");
        const int w=5120,h=2880;
        string load=regions?Environment.GetEnvironmentVariable("PASSPORT_LAB_LOAD"):null;
        bool small=regions&&Environment.GetEnvironmentVariable("PASSPORT_LAB_SMALL")=="1";
        Require(!small||load!=null,"small_load");
        int rw=small?432:regions?864:w,rh=small?320:regions?640:h-8;
        var frames=new byte[3][];
        using(var file=new System.IO.BinaryReader(System.IO.File.OpenRead(path))){
            Require(file.ReadInt32()==rw&&file.ReadInt32()==rh,"motion_geometry");
            for(int i=0;i<frames.Length;i++){
                int n=file.ReadInt32();
                Require(n>0&&n<=1048576,"motion_size");
                frames[i]=file.ReadBytes(n);
                Require(frames[i].Length==n&&frames[i][0]==0,"motion_full");
            }
            Require(file.BaseStream.Position==file.BaseStream.Length,"motion_trailing");
        }
        using var test=new DisplayProbe{time=Stopwatch.StartNew(),wire=new MemoryStream(),width=w,height=h,
            mvsArmed=true,pushing=true};
        using var output=Console.OpenStandardOutput();
        using var writer=new TabWriter(w,h,true,output);
        test.tabFeed=writer;
        using var z=new ZReader(test.Data);
        var raw=new byte[w*h*4];
        var scratch=new byte[262144];
        var edge=Hex("13fe0b3e00020002000000000000000000000000");
        int serial=0;
        byte[] Packet(int number,int full,int hz=0,int j=0){
            for(int k=12;k<20;k+=2)
                System.Buffers.Binary.BinaryPrimitives.WriteUInt16LittleEndian(edge.AsSpan(k),(ushort)(0xf800|number));
            int tiles=full<0?0:load!=null?full/3:!regions?1:hz>=50?16:4;
            int length=4+tiles*16+edge.Length;
            for(int k=0;k<tiles;k++)length+=frames[(full+k)%frames.Length].Length;
            var packet=new byte[length];
            int pos=4;
            packet[3]=(byte)(tiles+1);
            for(int k=0;k<tiles;k++){
                int cols=load!=null?(small?8:5):tiles==16?4:2;
                int x=regions?512+(k%cols)*rw+(hz==30?(j%4)*96:0):0;
                int y=regions?128+(k/cols)*rh:0;
                void Put16(int off,int v)=>System.Buffers.Binary.BinaryPrimitives.WriteUInt16BigEndian(packet.AsSpan(pos+off),(ushort)v);
                Put16(0,x);Put16(2,y);Put16(4,rw);Put16(6,rh);
                Put16(10,1011);
                var image=frames[(full+k)%frames.Length];
                System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(packet.AsSpan(pos+12),image.Length);
                image.CopyTo(packet,pos+16);pos+=16+image.Length;
            }
            edge.CopyTo(packet,pos);
            return packet;
        }
        void Apply(byte[] packet,long due){
            ++serial;
            test.pending=packet;test.at=0;
            Console.Error.WriteLine($"due {serial} {due}");
            test.Delta(raw,z,scratch);
            Require(test.at==packet.Length&&test.sent==0,"motion_boundary");
        }
        void Emit(int full,long due,int hz=0,int j=0)=>Apply(Packet(serial+1,full,hz,j),due);
        try{
            writer.Raw(0,0,w,h,raw);
            Emit(-1,DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            System.Threading.Thread.Sleep(650);
            bool creditTest=writer.Flow&&regions&&Environment.GetEnvironmentVariable("PASSPORT_LAB_CREDITS")=="1";
            Require(load==null||creditTest,"load_mode");
            if(writer.Flow&&(!regions||creditTest)){
                using var src=new ScheduledInput{packet=(id,f)=>Packet(id,f)};
                int start=0;
                if(load!=null){
                    var windows=load.Split('/');
                    Require(windows.Length==8,"load_windows");
                    foreach(var window in windows){
                        var counts=window.Split(',');
                        Require(counts.Length>=2&&counts.Length<=64,"load_count");
                        int step=start<2000||start>=6000?0:3;
                        src.items.Add((start,-1));
                        for(int k=0;k<counts.Length;k++){
                            int tiles=int.Parse(counts[k]);
                            Require(tiles>=1&&tiles<=(small?64:20),"load_size");
                            src.items.Add((start+180+step*k,3*tiles+k%3));
                        }
                        src.items.Add((start+800,-1));
                        start+=1000;
                    }
                }else if(creditTest){
                    // A single edit after rest, then a burst and a quiet tail.
                    // Opposite orders reduce dependence on warm-up.
                    foreach(int count in new[]{27,61,61,27,61,27,27,61}){
                        int step=start<2*1000||start>=6*1000?0:3;
                        src.items.Add((start,-1));
                        for(int k=0;k<count;k++)src.items.Add((start+180+step*k,k%3));
                        src.items.Add((start+800,-1));
                        start+=1000;
                    }
                }else foreach(int hz in new[]{30,45,60,75}){
                    for(int j=0;j<48;j++){
                        int due=start+(j*1000+hz/2)/hz;
                        src.items.Add((due,j%3));
                        int extra=j==9||j==28?38:4;
                        for(int k=0;k<extra;k++)src.items.Add((due,-1));
                    }
                    start+=48000/hz+1250;
                }
                long epoch=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                src.clock.Start();
                // Capacity experiment is confined to this synthetic input.
                int capacity=Environment.GetEnvironmentVariable("PASSPORT_LAB_WIDE_RING")=="1"?512*1024:128*1024;
                using(var pump=new ReadAhead(src,capacity,true)){
                    writer.Meter=pump;
                    foreach(var it in src.items){
                        int length=4+edge.Length;
                        if(it.frame>=0)for(int k=0;k<(load!=null?it.frame/3:regions?4:1);k++)
                            length+=16+frames[(it.frame+k)%frames.Length].Length;
                        var packet=new byte[length];
                        pump.ReadExactly(packet);
                        Apply(packet,epoch+it.offset);
                    }
                    Require(pump.ReadByte()==-1&&pump.Levels().bytes==src.end,"flow_bytes");
                    writer.ReportReader(pump);
                }
                Require(writer.Meter.Stopped&&writer.Meter.Cleared,"flow_cleanup");
                System.Threading.Thread.Sleep(1000);
                writer.Complete();
                return;
            }
            bool overload=regions&&Environment.GetEnvironmentVariable("PASSPORT_LAB_OVERLOAD")=="1";
            foreach(int hz in overload?new[]{50,65,80,100}:new[]{10,15,30,50}){
                var watch=Stopwatch.StartNew();
                long origin=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                for(int j=0;j<48;j++){
                    int offset=(j*1000+hz/2)/hz;
                    long wait=offset-watch.ElapsedMilliseconds;
                    if(wait>0)System.Threading.Thread.Sleep((int)wait);
                    Emit(j%3,origin+offset,hz,j);
                    int extra=j==9||j==28?38:4;
                    for(int k=0;k<extra;k++)Emit(-1,origin+offset);
                }
                System.Threading.Thread.Sleep(1600);
            }
            System.Threading.Thread.Sleep(1200);
            writer.Complete();
        }finally{Array.Clear(raw);Array.Clear(scratch);}
    }
    // Synthetic-only boundary checks. No live endpoint or credentials.
    public static void CheckStartupFixture(){
        Require(TabOutput,"tab_only");
        Require(TabRenewal(true,false,1,2349,false,60000)==0&&
                TabRenewal(true,false,1,2350,false,1500)==2&&
                TabRenewal(true,false,1,2350,false,1499)==0&&
                TabRenewal(true,false,1,2350,false,0)==0&&
                TabRenewal(true,false,2,2350,false,5000)==0&&
                TabRenewal(true,true,1,60000,false,5000)==0&&
                TabRenewal(false,false,1,60000,false,5000)==0&&
                TabRenewal(true,false,1,2350,true,5000)==1&&
                TabRenewal(false,true,1,1800,true,5000)==1&&
                TabRenewal(true,false,1,1799,true,5000)==0,"renewal_bounds");
        const int capacity=128*1024;
        byte[] source=new byte[capacity*2+50];
        for(int i=0;i<source.Length;i++)source[i]=(byte)(i%251);
        var reader=new ReadAhead(new MemoryStream(source,false),capacity,true);
        try{
            Require(System.Threading.SpinWait.SpinUntil(()=>reader.Levels().pauses>0,5000),"no_pause");
            var held=reader.Levels();
            Require(held.bytes==capacity&&held.buffered==capacity&&held.peak==capacity,"reader_limit");
            var result=new byte[source.Length];
            reader.ReadExactly(result);
            Require(result.AsSpan().SequenceEqual(source)&&reader.ReadByte()==-1,"reader_order");
            var end=reader.Levels();
            Require(end.bytes==source.Length&&end.buffered==0&&end.peak==capacity&&end.pauses>=1,"reader_resume");
            Console.Error.WriteLine($"reader -1 -1 {end.bytes} {end.buffered} {end.peak} {end.pauses}");
        }finally{reader.Dispose();}
        Require(reader.Stopped&&reader.Cleared,"reader_cleanup");
        Console.Error.WriteLine("boundary 10");
    }
    public static void TabFixture(int frames,bool stall=false,bool ignore=false,string midstream=null){
        Require(TabOutput&&PushCompare&&MvsTrial&&Rgb565&&frames>=1&&frames<=8200,"fixture_mode");
        // Optional offline exercise of the large-packet transport. The
        // marker stays at (320,180) in both sizes. Live geometry is separate.
        bool large=Environment.GetEnvironmentVariable("PASSPORT_LAB_LARGE_FIXTURE")=="1";
        int w=large?1024:321,h=large?512:181;
        using var test=new DisplayProbe{time=Stopwatch.StartNew(),wire=new MemoryStream(),width=w,height=h,
            mvsArmed=true,pushing=true};
        using var output=Console.OpenStandardOutput();
        bool half=large&&Environment.GetEnvironmentVariable("PASSPORT_LAB_WINDOW_TRIAL")=="1";
        bool steps=half&&Environment.GetEnvironmentVariable("PASSPORT_LAB_STEP_FIXTURE")=="1";
        bool bands=steps&&Environment.GetEnvironmentVariable("PASSPORT_LAB_BAND_FIXTURE")=="1";
        string soak=Environment.GetEnvironmentVariable("PASSPORT_LAB_SOAK");
        bool probe=soak=="pulse15";
        bool replay=!String.IsNullOrEmpty(soak);
        int rate=soak=="wall15"?40:soak=="wall120"?144:320;
        if(replay){
            Require(bands&&stall&&frames==72&&midstream==null&&
                Environment.GetEnvironmentVariable("PASSPORT_LAB_SOURCE")=="apple-stall"&&
                Environment.GetEnvironmentVariable("PASSPORT_E2E_WINDOW_MODE")=="hidden","isolated_replay");
            frames=rate*(soak switch{
                "fast15"=>15,"pulse15"=>15,"fast120"=>120,"wall15"=>900,"wall120"=>7200,"cancel"=>20,"drop"=>20,
                _=>throw new InvalidDataException("invalid_soak")
            });
            // Even in memory, the decoder checks the live deadline. Bound
            // only this synthetic stream to its playback schedule plus drain.
            fixtureBudget=frames/rate*1000+15000;
            test.liveActive=true;
        }
        using var writer=new TabWriter(w,h,half,output);
        test.tabFeed=writer;
        var source=midstream!=null||probe?new ChartPipe(0):null;
        using var idle=source!=null?new ReadAhead(source,256,true):null;
        if(idle!=null){
            test.wire=idle;
            writer.Meter=idle;
            test.pushEnables=1;
            writer.Chart=new ChartRenewal(Console.OpenStandardInput());
        }
        using var z=new ZReader(test.Data);
        using var stream=new MemoryStream();
        using var pulse=idle!=null&&Environment.GetEnvironmentVariable("PASSPORT_LAB_TEST_REFRESH")=="1"?
            new ChartPulse(test,idle,source):null;
        using var deflate=new System.IO.Compression.ZLibStream(stream,System.IO.Compression.CompressionLevel.Fastest,true);
        var raw=new byte[w*h*4];
        var scratch=new byte[4096];
        try{
            for(int i=0;i<raw.Length;i+=4){raw[i]=30;raw[i+1]=57;raw[i+2]=83;raw[i+3]=255;}
            writer.Raw(0,0,w,h,raw);
            writer.StartWatch();
            var pacing=Stopwatch.StartNew();
            for(int i=1;i<=frames;i++){
                if(i==2&&stall){
                    // Model a server waiting for a subscription. Exercise the
                    // production decision and the same subscription serializer.
                    int enables=1;
                    for(int ms=0;ms<=60000;ms++){
                        int action=TabRenewal(TabRetry,writer.HasDelta,enables,ms,false,60000-ms);
                        if(action==0)continue;
                        Require(action==2&&ms==2350&&enables==1,"fixture_retry");
                        writer.NoteRetry(ms,null);
                        byte[] packet=Subscription(w,h);
                        Require(packet.Length==16&&packet[0]==9&&U16(packet,12)==w&&U16(packet,14)==h,"fixture_subscription");
                        enables++;
                    }
                    test.pushEnables=enables;
                    if(enables==1||ignore)break;
                }
                string m=i==1?"000f1900000958368001ca56d0":i%2==0?"010e1340a9436bb398":"010e13405286d76730";
                // A change at coefficient eight forces the grouped path.
                if(steps&&i>1)m=i%2==0?"010e13480129436bb398":"010e134801a9436bb398";
                // Exercise the worker threshold with two coded tiles and a
                // solid suffix of 4094 tiles. The second has a short tail.
                bool firstBand=bands&&i==1;
                if(firstBand)m="00404000000c580ff68fb6804934d324934d34d34d34c9b4";
                byte[] marker=BitConverter.GetBytes((ushort)(0xf800|(i&2047)));
                int enc=i%2==0?6:0;
                if(enc==6){
                    int pos=(int)stream.Position;
                    deflate.Write(marker);deflate.Flush();
                    marker=stream.GetBuffer().AsSpan(pos,(int)stream.Position-pos).ToArray();
                    // Keep the compression dictionary, discard consumed output.
                    if(replay)stream.SetLength(0);
                }
                string size=enc==6?marker.Length.ToString("x8"):"";
                string dimensions=firstBand?"02000200":"00100008";
                string body=$"0000000200000000{dimensions}000003f3{m.Length/2:x8}{m}014000b400010001{enc:x8}{size}"+Convert.ToHexString(marker);
                var next=Hex(body);
                if(idle!=null){
                    int first=i==3&&midstream=="Fragment"?1:0;
                    if(first!=0)source.Publish(next.AsSpan(0,first));
                    if(i==3&&probe){
                        var link=Environment.GetEnvironmentVariable("PASSPORT_LAB_LINK_FIXTURE");
                        if(String.IsNullOrEmpty(link)){
                            // Ignore both requests. The sender resumes on its
                            // own timer after 5150 ms in the original fixture.
                            Require(!test.ChartFixtureWait("Ignore",source,next)&&test.chartRefreshSent,"probe_requests");
                        }else{
                            Require(link=="LinkRetry"||link=="LinkFull"||link=="LinkSilent"||link=="LinkReturn","link_fixture");
                            Require(test.ChartFixtureWait(link,source,next),"no_link_reply");
                        }
                    }else if(i==3&&!test.ChartFixtureWait(midstream,source,next)){Array.Clear(next);break;}
                    source.Publish(next.AsSpan(first));
                    Array.Clear(next);
                    idle.ReadExactly(next);
                }
                test.pending=next;test.at=0;
                test.Delta(raw,z,scratch);
                Require(test.at==test.pending.Length&&test.sent==0,"tab_boundary");
                Array.Clear(test.pending);
                if(replay){
                    if(soak=="drop"&&i==rate*4)throw new EndOfStreamException("synthetic_disconnect");
                    long remaining=i*1000L/rate-pacing.ElapsedMilliseconds;
                    if(remaining>0)System.Threading.Thread.Sleep((int)remaining);
                }else if(frames<=4096)System.Threading.Thread.Sleep(27);
                else if(i%16==0)System.Threading.Thread.Sleep(9);
            }
            if(replay)System.Threading.Thread.Sleep(750);
            else if(frames>4096)System.Threading.Thread.Sleep(5000);
            if(idle!=null)System.Threading.Thread.Sleep(750);
            writer.ReportWatch(test.pushEnables,test.pushTickles);
            if(stall)Console.Error.WriteLine($"recovery {test.pushEnables} {(writer.HasDelta?1:0)}");
            writer.Complete();
        }finally{if(replay)fixtureBudget=0;Array.Clear(raw);Array.Clear(scratch);}
    }
