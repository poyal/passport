param([switch]$Formats,[switch]$PixelCosts,[switch]$Stages,[switch]$InputMatrix)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../offline-27-36").Path
$script=Get-Content -Raw "$root/desktop.ps1"
$script=$script.Substring($script.IndexOf('$src=&'),$script.IndexOf("$"+'peer=Set-LabSegment')-$script.IndexOf('$src=&')).Replace('$PSScriptRoot','$root')
. ([scriptblock]::Create($script))
$frames=Get-Content -Raw "$root/FixtureFrames.cs"
$frames=$frames.Replace('bool full=pixels==0||pixels==17;',@'
                    bool full=mode!="live"||pixels==1;
                    if(mode=="live"&&b.Length>0&&pixels==2&&controls==1){
                        CheckRecord(b,"0200000500000006ffffff0100000000ffffff2100000451");
                        controls++;
                        break;
                    }
                    if(mode=="live"&&pixels>=3){
                        wanted[1]=1;
                        CheckRecord(b,Convert.ToHexString(wanted));
                        Record(Hex("00000000"));
                        break;
                    }
'@)
$peer=Set-LabSegment $peer '                case 8:' '        void Status(' @"
                case 8:
                    CheckRecord(b,"03000000000000080008");
                    pixels++;
                    if(mode=="live")Record(Hex("000000010000000014000b4000000451000c14000b404000000000000000"));
                    Record(Hex("00000001"));
                    if(mode=="padded")Area(0,0,10,10,0);
                    else if(mode=="oversized")Area(0,0,11,10,0);
                    else Area(0,0,8,8,0);
                    break;
$frames
"@
$peer=$peer.Replace('Area((n*127)%(W-256),(n*83)%(H-128),256,128,n);','Area(255,167,256,128,n);')
$peer=$peer.Replace('Put16(init,0,1920);Put16(init,2,1080);','Put16(init,0,W);Put16(init,2,H);').Replace('Math.Min(3,count)','Math.Min(16379,count)')
$peer=$peer.Replace('if(inbox.Count!=0)throw','if(inbox.Count!=0 && step!=8 && !(mode=="live"&&step>10&&pixels==3))throw').Replace('if(mode=="huge")','Put16(meta,8,W);Put16(meta,10,H);if(mode=="huge")').Replace('if(mode=="timeout")break;', 'if(mode=="timeout"||mode=="padded")break;')
$peer=$peer.Replace('CheckRecord(b,"0200000200000000ffffff21");','CheckRecord(b,mode=="live"?"0200000300000000ffffff2100000451":"0200000200000000ffffff21");')
$suite=Get-Content -Raw "$root/FullSuite.cs"
$suite=$suite.Substring(0,$suite.IndexOf('    public static string Negative()')).Replace('p.Secure();p.ConfirmStream();','p.Secure();')
. "$PSScriptRoot/live-source.ps1"
$src=Add-LiveSource $src
$src="using System.Collections.Generic;"+[Environment]::NewLine+$src+$peer+$suite+(Get-Content -Raw "$PSScriptRoot/Frame43.cs")+@'
    public static string Verify(){
        using var pair=RSA.Create(2048);
        WholeDisplay=true;
        int tests=0,valid=0;
        foreach(string mode in new[]{"timeout","normal","padded","oversized","partial","overlap","outside","cut","clipboard"}){
           bool success=mode=="timeout"||mode=="normal"||mode=="padded";
           using var p=Start(pair,success?5120:1920,mode,out var peer);
           int shown=0;
           byte[] copy=null;
           Preview=(w,h,frame)=>{
              shown++;copy=frame;
              Require(w==2560&&h==1440,"size");
              for(int y=0;y<h;y++)for(int x=0;x<w;x++){
                int k=(y*w+x)*4;
                int a=(2*x+2*y+7)&255,b=(2*y+3)&255,c=(2*x+1)&255;
                Require(frame[k]==(a+2*((a+1)&255)+((a+2)&255)+2)/4&&
                        frame[k+1]==(b+((b+1)&255)+1)/2&&frame[k+2]==(c+((c+1)&255)+1)/2&&frame[k+3]==255,"sample");
              }
           };
           bool done=false;
           try{p.PreviewOnce();done=true;}
           catch(EndOfStreamException)when(!success){}
           catch(InvalidDataException)when(!success){}
           Require(p.verifiedControl==(mode!="oversized")&&done==success&&shown==(success?1:0),"test_"+mode);
           if(success){Require(copy.All(x=>x==0),"wipe");valid++;}
           tests++;
        }
        Preview=null;
        using(var p=Start(pair,5120,"live",out var server)){
            ShowLive=live=>{
                Require(System.Threading.SpinWait.SpinUntil(()=>live.Deltas>=1||live.Finished,8000),"live_timeout");
                var dest=new byte[2560*1440*4];
                var held=GCHandle.Alloc(dest,GCHandleType.Pinned);
                try{
                    Require(live.CopyLatest(held.AddrOfPinnedObject()),"live_copy");
                    Require(live.Deltas==1&&live.Frames==2,"live_count");
                    for(int y=0;y<1440;y++)for(int x=0;x<2560;x++){
                        int b=0,g=0,r=0,o=4*(y*2560+x);
                        for(int v=y*2;v<=y*2+1;v++)for(int u=x*2;u<=x*2+1;u++){
                            int n=u>=255&&u<511&&v>=167&&v<295?2:1;
                            b+=(u+v+7*n)&255;g+=(v+3*n)&255;r+=(u+n)&255;
                        }
                        Require(dest[o]==(b+2)/4&&dest[o+1]==(g+2)/4&&dest[o+2]==(r+2)/4&&dest[o+3]==255,"live_sample");
                    }
                }finally{held.Free();Array.Clear(dest);}
            };
            p.StreamLive();
            Require(p.metadata==1&&p.scaled==null&&p.reader.IsCompleted&&p.closing&&server.logins==1,"live_cleanup");
            int cases=0;
            foreach(bool wide in new[]{false,true})
            foreach(int x in new[]{0,17,2561,5100})foreach(int y in new[]{0,19,1439,2860}){
                Wide=wide;
                var q=p.LocalRefresh(x,y,19,19);
                Require(q!=null&&q[0]==3&&q[1]==0,"refresh_mode");
                int l=U16(q,2),t=U16(q,4),w=U16(q,6),h=U16(q,8);
                Require(l<=x&&t<=y&&l+w>=x+19&&t+h>=y+19&&l+w<=5120&&t+h<=2880&&w*h<=3*1024*1024,"refresh_bounds");
                cases++;
            }
            Require(cases==32&&p.LocalRefresh(0,0,5120,2880)==null,"refresh_large");
            Wide=false;
            ShowLive=null;
        }
        using var stream=new MemoryStream();
        using var deflate=new System.IO.Compression.ZLibStream(stream,System.IO.Compression.CompressionLevel.Fastest,true);
        int offset=0;
        using var z=new ZReader(n=>{
            var part=stream.GetBuffer().AsSpan(offset,n).ToArray();offset+=n;return part;
        });
        var random=new Random(73);
        foreach(int n in new[]{4,65536,262144,33013}){
            byte[] b=new byte[n],d=new byte[n];
            random.NextBytes(b);
            deflate.Write(b);deflate.Flush();
            z.Start((int)stream.Length-offset,n);
            z.Read(d);z.End();
            Require(b.SequenceEqual(d),"zlib_data");
        }
        byte[] pattern=new byte[2560*1440*4];
        using var audit=new DisplayProbe();
        audit.width=5120;audit.height=2880;audit.scaled=pattern;
        var src5k=new byte[5120*2880*4];
        var desktop=new byte[pattern.Length];
        var pinned=GCHandle.Alloc(desktop,GCHandleType.Pinned);
        Adaptive=true;
        try{
            for(int i=0;i<32;i++){
                int x=(i*183)%5000,y=(i*327)%2700;
                if(i==31){x=5120-119;y=2880-173;}
                for(int v=0;v<173;v++)random.NextBytes(src5k.AsSpan(((y+v)*5120+x)*4,119*4));
                audit.Scale(src5k,x,y,119,173);
                if(i%4==3){
                    audit.CopyDirty(pinned.AddrOfPinnedObject());
                    Require(terminalEqual(),"coalesced_copy");
                }
            }
            bool terminalEqual()=>pattern.SequenceEqual(desktop);
            Array.Clear(pattern);Array.Clear(src5k);
        }finally{pinned.Free();Array.Clear(desktop);}
        var policy=new RefreshPlan(5120,2880);
        Require(policy.Damage(0,0,5120,2880,0)==null,"ignore_large");
        for(int i=0;i<1000;i++){
            int x=random.Next(0,5120-159),y=random.Next(0,2880-93);
            var q=policy.Damage(x,y,159,93,1000L*i+10);
            Require(q!=null&&q[0]==3&&q[1]==0&&U16(q,2)<=x&&U16(q,4)<=y,"damage_start");
            int right=U16(q,2)+U16(q,6),bottom=U16(q,4)+U16(q,8);
            Require(right>=x+159&&right<=5120&&bottom>=y+93&&bottom<=2880,"damage_end");
            Require(policy.Confirm(i*1000+249)==null&&policy.Confirm(i*1000+250)!=null&&policy.Confirm(i*1000+550)==null,"refresh_limit");
        }
        policy.Charge(4*1024*1024);
        Require(policy.Damage(0,0,100,100,999450)==null&&policy.Confirm(999999)==null,"refresh_budget");
        Track=true;
        var tracking=new RefreshPlan(5120,2880);
        var initial=tracking.Damage(127,973,64,128,200);
        Require(initial!=null&&tracking.Confirm(250)==null&&tracking.Confirm(361)==initial,"track_first");
        Require(tracking.Damage(4000,2560,12,12,500)==null&&tracking.Confirm(534)==initial,"track_sticky");
        Require(tracking.Damage(2,2,3000,1800,700)==null&&tracking.Confirm(755)==null,"track_motion");
        Require(tracking.Confirm(901)==initial&&tracking.Confirm(2700)==null,"track_expiry");
        // The incoming update is deliberately partial. Verify the complete
        // generated region, including the initially missing columns, after
        // re-reading the area selected from the first rectangle alone.
        var expected=new byte[pattern.Length];
        var restored=new byte[pattern.Length];
        // Unchanged background is opaque black, like the validated first image.
        for(int a=3;a<pattern.Length;a+=4)expected[a]=restored[a]=pattern[a]=255;
        var copyHandle=GCHandle.Alloc(restored,GCHandleType.Pinned);
        try{
            for(int i=0;i<40;i++){
                int x=random.Next(0,2560-352),y=random.Next(0,1440-48);
                var region=new RefreshPlan(5120,2880);
                int lead=i%2==0?x:x+320;
                for(int j=0;j<48;j++)for(int k=0;k<352;k++){
                    int p=4*((y+j)*2560+x+k);
                    expected[p]=(byte)(i+1);expected[p+1]=(byte)(j+80);expected[p+2]=(byte)(k*3);expected[p+3]=255;
                }
                void ApplySource(int l,int t,int w,int h){
                    for(int v=t;v<t+h;v++)for(int u=l;u<l+w;u++)
                        Buffer.BlockCopy(expected,4*((v/2)*2560+u/2),src5k,4*(v*5120+u),4);
                    audit.Scale(src5k,l,t,w,h);
                    audit.CopyDirty(copyHandle.AddrOfPinnedObject());
                }
                ApplySource(lead*2,y*2,64,96);
                Require(!restored.SequenceEqual(expected),"expected_partial");
                var req=region.Damage(lead*2,y*2,64,96,100);
                Require(req!=null,"refresh_needed");
                ApplySource(U16(req,2),U16(req,4),U16(req,6),U16(req,8));
                Require(restored.SequenceEqual(expected),"settled_reference");
            }
        }finally{copyHandle.Free();Array.Clear(pattern);Array.Clear(src5k);}
        Track=false;
        var little=new byte[65536*2];
        for(int i=0;i<65536;i++)BinaryPrimitives.WriteUInt16LittleEndian(little.AsSpan(2*i),(ushort)i);
        var expanded=new byte[65536*4];
        Require(request565.Length==20&&Expand565(little,expanded)&&!Expand565(little,expanded),"rgb565_update");
        for(int i=0;i<=65535;i++){
            Require(expanded[i*4]==Math.Round((i&31)*255.0/31)&&expanded[i*4+1]==Math.Round(((i>>5)&63)*255.0/63)&&
                    expanded[i*4+2]==Math.Round((i>>11)*255.0/31)&&expanded[i*4+3]==255,"rgb565_color");
        }
        for(int i=1;i<=82;i++){
            uint code=0xa500005aU|((uint)i<<16)|((uint)(255-i)<<8);
            for(int j=0;j<32;j++){
                byte c=(byte)((code&(1u<<(31-j)))==0?8:245);
                for(int y=688;y<752;y++)pattern.AsSpan((y*2560+768+j*32)*4,128).Fill(c);
            }
            Require(Identify(pattern)==i,"marker_id");
            for(int j=0;j<32;j++){
                int x=1536+64*j;
                for(int y=1376;y<1504;y++)src5k.AsSpan((5120*y+x)*4,64*4).Fill(pattern[(720*2560+x/2)*4]);
            }
            Require(audit.RawMarker(src5k)==i,"raw_marker");
            if(i>1){
                byte v=(byte)(255-src5k[(1440*5120+2528)*4]);
                src5k.AsSpan((1440*5120+2528)*4,8).Fill(v);
                src5k.AsSpan((1441*5120+2528)*4,8).Fill(v);
                Require(audit.RawMarker(src5k)==0,"raw_mixed_marker");
            }
            pattern.AsSpan((720*2560+768+16)*4,3).Clear();
            Require(Identify(pattern)==0,"torn_marker");
        }
        Adaptive=false;
        var ids=Enumerable.Range(1,48).Select(TrialNumber).ToArray();
        Require(ids.Distinct().Count()==48&&ids.Max()==60&&ids.Count(TrialB)==24,"paired_ids");
        for(int group=0;group<4;group++){
            Require(ids.Skip(group*12).Take(12).All(x=>TrialB(x)==(group==1||group==2)),"paired_design");
        }
        Require(ChartCoverage(0,0,5120,2880)==65535&&ChartCoverage(0,0,128,128)==0,"chart_area");
        for(int bit=0;bit<16;bit++){
            int x=2*(784+32*(bit+8))-10;
            Require(ChartCoverage(x,1430,22,22)==1<<(15-bit),"chart_bit");
            Require(ChartCoverage(x,1430,21,22)==0&&ChartCoverage(x,1431,22,22)==0,"chart_partial");
        }
        Require(Due(1000,800,300,0,0)&&!Due(1000,900,500,0,0)&&!Due(4000,200,1000,0,0),"idle_budget");
        Require(!Due(1000,800,100,32,0)&&!Due(1000,800,100,0,128L*1024*1024),"idle_limit");
        for(int i=0;i<500;i++){
            var band=new ActiveBand();
            int y=random.Next(0,2880-240),h=random.Next(4,240);
            Require(band.Request(5120,2880,10)==null,"empty_band");
            band.Observe(y,y+h,2880,100);
            var q=band.Request(5120,2880,120);
            Require(q!=null&&q[1]==0&&U16(q,2)==0&&U16(q,6)==5120,"band_mode");
            int bottom=U16(q,4)+U16(q,8);
            Require(U16(q,4)<=y&&bottom>=y+h&&bottom<=2880&&U16(q,8)*5120<=2*1024*1024,"band_bounds");
            Require(band.Request(5120,2880,200)==null&&band.Request(5120,2880,4000)==null,"band_expiry");
            band.Debit(12*1024*1024);
            band.Observe(y,y+h,2880,5010);
            band.Debit(12*1024*1024);
            Require(band.Request(5120,2880,5020)!=null,"budget_recharge");
            band.Debit(12*1024*1024);
            Require(band.Request(5120,2880,5300)==null,"band_budget");
        }
        int stopCases=0;
        for(int interval=20;interval<=200;interval+=5){
            var stop=new MotionStop();
            long now=0;
            for(int sample=0;sample<18;sample++){
                stop.Observe(now,1400,2880,false);
                Require(!stop.Claim(now+interval-1,-5000,0,0),"premature_sweep");
                now+=interval;
            }
            now-=interval;
            stop.Observe(now+70,32,2880,false);
            Require(!stop.Claim(now+330,-5000,32,0)&&!stop.Claim(now+330,-5000,0,128L*1024*1024),"motion_limit");
            Require(stop.Claim(now+330,-5000,0,0)&&!stop.Claim(now+640,-5000,0,0),"one_recheck");
            stopCases++;
        }
        var quiet=new MotionStop();
        for(int j=0;j<20;j++){
            quiet.Observe(100*j,2000,2880,true);
            quiet.Observe(100*j+30,64,2880,false);
        }
        Require(!quiet.Armed(2100),"no_recheck_loop");
        for(int gap=20;gap<=200;gap+=5){
            var earlyStop=new MotionStop();
            for(int n=0;n<18;n++){
                earlyStop.Observe(gap*n,1400,2880,false);
                Require(!earlyStop.Claim(gap*n+gap-1,-5000,0,0,true),"early_false_stop");
            }
            long due=gap*17+earlyStop.WaitMs(true);
            Require(!earlyStop.Claim(due-1,-5000,0,0,true),"early_before_deadline");
            Require(!earlyStop.Claim(due,due-1799,0,0,true)&&!earlyStop.Claim(due,-5000,32,0,true)&&
                    !earlyStop.Claim(due,-5000,0,128L*1024*1024,true),"early_budget");
            Require(earlyStop.Claim(due,-5000,0,0,true)&&!earlyStop.Claim(due+1,-5000,0,0,true),"early_repeat");
        }
        Require(string.Concat(Enumerable.Range(1,8).Select(i=>FastCycle(i)?"B":"A"))=="ABBABAAB","balance");
        using(var rpt=new DisplayProbe()){
            rpt.receivedMarks.Add((60,40));rpt.paintedMarks.Add((60,40,111));
            Require(rpt.Locate(60,100,270)==(0d,0d),"old_paint");
            rpt.receivedMarks.Add((60,126));rpt.paintedMarks.Add((60,126,180));
            Require(rpt.Locate(60,100,270)==(126d,180d)&&rpt.Locate(60,100,180)==(126d,0d),"same_id");
        }
        Require(!NeedCoverage(1800,1711,1000,0,0,0,0)&&!NeedCoverage(1800,1600,1000,1351,0,0,0),"skip_active");
        Require(!NeedCoverage(1800,1600,600,0,1051,0,0)&&NeedCoverage(1800,1600,600,0,1050,0,0),"recovery_gap");
        Require(!NeedCoverage(1800,1600,500,0,100,32,0)&&!NeedCoverage(1800,1600,500,0,100,0,128L*1024*1024),"recovery_budget");
        Require(!NeedCoverage(2901,2700,500,0,100,0,0)&&!NeedCoverage(1800,1600,901,0,501,0,0),"expired_or_early");
        Require(NeedCoverage(1800,1600,900,0,501,0,0)&&NeedCoverage(1800,1600,1700,0,500,0,0),"idle_or_busy");
        int replay=0;
        for(int gap=100;gap<=300;gap+=5){
            var narrow=new ActiveBand();
            int polls=0;long sweep=0;
            for(long t=gap;t<=42000;t+=gap){
                narrow.Observe(0,48,2880,t-gap);
                Require(narrow.Fresh(t),"band_lost");
                if(NeedCoverage(t,t-gap,t-gap,-5000,sweep,polls,polls*3L*1024*1024)){
                    Require(t-sweep>=1300&&t-sweep<1300+gap,"coverage_spacing");
                    sweep=t;polls++;
                }
                Require(polls<=32&&(polls==32||t-sweep<1300),"sweep_starvation");
            }
            Require(polls>=26,"missing_sweep");replay++;
        }
        Require(Subscription(5120,2880).SequenceEqual(Hex("09000001000000000000000014000b40")),"push_message");
        Require(!PushArm(1)&&!PushArm(2)&&PushArm(3)&&PushArm(4),"push_order");
        Require(PushAction(1799,0,0,true)==0&&PushAction(1800,0,0,true)==1&&
                PushAction(2349,0,0,false)==0&&PushAction(2350,0,0,false)==1&&
                PushAction(2600,0,2350,true)==0&&PushAction(5300,0,4300,false)==2&&
                PushAction(5350,5200,4200,false)==0,"push_deadline");
        PushCompare=true;Rgb565=true;
        try{
            using var autoProbe=new DisplayProbe();
            autoProbe.time=Stopwatch.StartNew();autoProbe.wire=new MemoryStream();
            autoProbe.width=2;autoProbe.height=2;autoProbe.scaled=new byte[4];
            autoProbe.cycle=3;autoProbe.pushing=true;
            string header="00000001000000000002000200000000";
            autoProbe.pending=Hex("04071400000400000004"+"00000000"+header+"ffffffffffffffff"+header+"0000000000000000");
            using var decoder=new ZReader(autoProbe.Data);
            byte[] pix=new byte[16],tmp=new byte[128];
            for(int pass=0;pass<6;pass++)autoProbe.Delta(pix,decoder,tmp);
            Require(autoProbe.at==autoProbe.pending.Length&&autoProbe.pushPixels==2&&autoProbe.changes==2&&
                autoProbe.pushTickles==1&&autoProbe.sent==0&&autoProbe.scaled[0]==0,"push_receive_only");
            foreach(string invalid in new[]{"14000003","14000401","1400000400000001","1400000400000005","1F"}){
                autoProbe.pending=Hex(invalid);autoProbe.at=0;
                bool rejected=false;
                try{autoProbe.Delta(pix,decoder,tmp);}catch(InvalidDataException){rejected=true;}
                Require(rejected&&autoProbe.sent==0,"push_control_reject");
            }
            Require(Subscription(2560,1440).SequenceEqual(Hex("0900000100000000000000000a0005a0")),"push_screen");
            var gate=new PullGate();gate.Start(0);
            Require(gate.Next(2349,false)==0&&gate.Next(2350,false)==2&&gate.Next(4700,false)==0&&
                    gate.Next(5299,false)==0&&gate.Next(5300,false)==3&&gate.Retries==1,"pull_retry");
            gate.Start(6000);gate.Picture(6003);gate.Picture(6010);
            Require(gate.Next(6015,false)==0&&gate.Next(6016,true)==0&&gate.Next(6020,false)==1&&
                    gate.Next(6036,false)==0&&gate.Requests==1&&gate.Pictures==2,"pull_backpressure");
            for(int j=1;j<=2000;j++){
                long t=6020+20*j;
                gate.Picture(t);gate.Picture(t+1);
                Require(gate.Next(t+1,true)==0&&gate.Next(t+2,false)==1&&gate.Next(t+3,false)==0,"pull_burst");
            }
            Require(gate.Requests==2001&&gate.Pictures==4002&&gate.Retries==1,"pull_totals");
            PaceTrial=true;autoProbe.pushing=false;autoProbe.cycle=1;
            autoProbe.pull.Start(0);
            autoProbe.pending=Hex("1400000400000004"+"00000000"+header+"ffffffffffffffff"+header+"0000000000000000");
            autoProbe.at=0;
            for(int i=0;i<4;i++)autoProbe.Delta(pix,decoder,tmp);
            Require(autoProbe.pull.Pictures==2&&autoProbe.pushPixels==2&&autoProbe.sent==0&&
                autoProbe.pull.Next(1000,false)==1&&autoProbe.pull.Next(1017,false)==0,"pull_drained");
            autoProbe.pushing=true;
            Require(!autoProbe.PullMode&&autoProbe.SuppressPolling&&autoProbe.PaceReport().Contains("intervalRequested=0 mainScreen=1"),"pull_switch");
            PaceTrial=false;MatchedPush=true;
            autoProbe.cycle=1;
            Require(PacedUpdates&&autoProbe.pushing&&!autoProbe.PullMode&&autoProbe.SuppressPolling&&
                    autoProbe.PaceReport().Contains("intervalRequested=0 mainScreen=1"),"matched_push_zlib");
            autoProbe.cycle=3;
            Require(PacedUpdates&&PushArm(autoProbe.cycle)&&!autoProbe.PullMode&&autoProbe.SuppressPolling&&
                    autoProbe.PaceReport().Contains("intervalRequested=0 mainScreen=1"),"matched_push_mvs");
            var q=new QueueProbe();
            Require(q.Consume(10,11)==new QueueSample(0,0,1000),"queue_idle");
            q.Observe(2,11);q.Observe(1,55);
            Require(q.Consume(111,112)==new QueueSample(2,100000,1000)&&!q.HasSample,"queue_first");
            MeasureQueue=true;
            autoProbe.pending=Hex(header+"ffffffffffffffff"+"04"+header+"0000000000000000");
            autoProbe.at=0;
            autoProbe.Delta(pix,decoder,tmp);
            Require(autoProbe.backlog.HasSample&&autoProbe.currentQueue.Origin==0,"queue_visible");
            autoProbe.Delta(pix,decoder,tmp);
            Require(!autoProbe.backlog.HasSample&&autoProbe.currentQueue.Origin==1,"queue_control_consumes");
            autoProbe.Delta(pix,decoder,tmp);
            Require(autoProbe.currentQueue.Origin==0&&!autoProbe.backlog.HasSample&&autoProbe.sent==0,"queue_no_leak");
            autoProbe.markerPaths[11]=(10,11,new QueueSample(1,1000,20));
            Require(autoProbe.MarkerPath(11,9).EndsWith("bufferedAt=1 bufferedUs=1000 tagUs=20")&&
                autoProbe.MarkerPath(12,9).EndsWith("bufferedAt=NA bufferedUs=NA tagUs=NA"),"queue_marker");
        }finally{PushCompare=false;Rgb565=false;PaceTrial=false;MatchedPush=false;MeasureQueue=false;}
        Require(StripRequest(5120,2880,7,1).SequenceEqual(Hex("0300000009d814000168")),"strip_last");
        Require(StripRequest(5120,2880,2,2).SequenceEqual(Hex("0300000002d0140002d0")),"strip_wide");
        using(var pipe=new ReadAhead(new MemoryStream(new byte[]{1,2,3,4,5}),256)){
            var b=new byte[5];pipe.ReadExactly(b);
            Require(b.SequenceEqual(new byte[]{1,2,3,4,5})&&pipe.ReadByte()==-1,"ring_eof");
            pipe.Dispose();Require(pipe.Stopped&&pipe.Cleared,"ring_dispose");
        }
        return $"tests={tests+48} complete={valid} invalid={tests-valid} live=1 zlibStream=4 markerPairs=82 refreshBounds=33 logicalPixels={(valid+1)*2560*1440} geometryCases=1000 pendingChanges=32 rawMarkers=82 track=4 colors565=65536 settledReferences=40 pairedIDs=48 markerCells=16 idleBudget=5 bands=500 stops={stopCases} fastStops=37 order=ABBABAAB stalePaint=ok coverageCases={replay} autoPush=9 paced=6 matched=2 queue=6 strips=2 ring=2 bursts=2000";
    }
}
'@
if($InputMatrix){
    $src=$src.Insert($src.LastIndexOf('}'),(Get-Content -LiteralPath "$PSScriptRoot/offline-74/CheckInput95.cs" -Raw))
}
# Only the anonymous section duplication in the shared viewer source is allowed.
$safeProbe=$src -replace '\[DllImport\("kernel32\.dll",SetLastError=true\)\]\s*static extern bool DuplicateHandle\(', ''
if($safeProbe -match 'TcpClient|ConnectAsync|CredUI|DllImport'){throw 'Unexpected entry'}
if($Formats){$src=$src.Insert($src.LastIndexOf('}'),(Get-Content -LiteralPath "$PSScriptRoot/compare-formats.cs" -Raw))}
if($PixelCosts){$src=$src.Insert($src.LastIndexOf('}'),(Get-Content -LiteralPath "$PSScriptRoot/check-pixels.cs" -Raw))}
if($Stages){
    # The fixture already silences Note. Capture only generated chart lines in memory.
    $src=$src -replace 'static void Note\(string line\)\s*\{\s*\}', 'static void Note(string line){if(line.StartsWith("id="))trialRows.Add(line);}'
    if(!$src.Contains('trialRows.Add(line)')){throw 'Unexpected test reporter'}
    $src=$src.Insert($src.LastIndexOf('}'),(Get-Content -LiteralPath "$PSScriptRoot/offline-61/StageTests.cs" -Raw))
}
Add-Type -TypeDefinition $src -CompilerOptions '/optimize+'
if($InputMatrix){[DisplayProbe]::VerifyControlMatrix95();return}
if($Stages){[DisplayProbe]::CheckStages();return}
if($PixelCosts){[DisplayProbe]::CheckPixels();return}
if($Formats){[DisplayProbe]::CompareFormats();return}
[DisplayProbe]::Verify()
[DisplayProbe]::CheckControl90()
"controlledInputPackets=ok"
