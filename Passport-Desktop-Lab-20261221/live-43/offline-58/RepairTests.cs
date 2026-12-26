    // Independent Zlib rectangles, synthetic RGB565 test surface.
    static object RepairRun(JsonElement[] trace,int rtt,bool noise,bool refuse,int phase,bool adaptive){
        const int w=640,h=360,row=w*2,stride=45*row;
        var src=new byte[row*h];var dst=new byte[src.Length];
        if(noise)new Random(58).NextBytes(src);
        else for(int i=0;i<src.Length;i+=2)src[i]=(byte)(((i/row/20)+(i%row)/60)%17);
        src.CopyTo(dst,0);
        var policy=new StripRefresh(adaptive);
        var recv=new byte[stride*2];int due=-1,offset=-1;
        byte[] message=null;
        var times=new List<int>();int recovered=0,missed=0,normal=0,arrived=0;
        long wireBytes=0;
        for(int slot=0;slot<trace.Length;slot++){
            var sample=trace[slot];
            int start=slot*850;
            int band=(phase+slot/12)%8;
            int spot=band*stride+row*18+80;
            for(int k=0;k<64;k++)src[spot+k]=(byte)(slot*37+k+1);
            bool delivered=sample.GetProperty("withinSlot").GetInt32()==1;
            int shown=sample.GetProperty("drawn").GetInt32();
            bool busy=sample.GetProperty("payload").GetInt64()>1048576;
            bool caught=false,logged=false;
            for(int delta=0;delta<850;delta+=5){
                int now=start+delta;
                if(due>=0&&now>=due){
                    using var s=new MemoryStream(message);
                    using var z=new ZLibStream(s,CompressionMode.Decompress);
                    int bytes=stride*policy.Span;
                    z.ReadExactly(recv,0,bytes);Check(z.ReadByte()==-1,"strip size");
                    Buffer.BlockCopy(recv,0,dst,offset,bytes);
                    Check(policy.Accept(now,w,h,0,offset/row,w,45*policy.Span,message.Length),"strip response");
                    due=-1;
                }
                if(delivered&&!logged&&delta>=Math.Min(shown,845)){
                    logged=true;normal++;
                    Buffer.BlockCopy(src,spot,dst,spot,64);
                }
                if(busy&&delta%100==0)policy.Accept(now,w,h,4,0,w-8,180,270000);
                if(!caught&&dst.AsSpan(spot,64).SequenceEqual(src.AsSpan(spot,64))){
                    caught=true;arrived++;
                    if(!delivered){recovered++;times.Add(delta);}
                }
                int idx=policy.Poll(now,h);
                if(idx>=0){
                    Check(due<0&&idx<8,"no overlapping requests");
                    if(refuse)continue;
                    offset=idx*stride;
                    message=Block(src.AsSpan(offset,stride*policy.Span).ToArray());
                    wireBytes+=message.Length;
                    due=now+rtt;
                }
            }
            if(!caught)missed++;
        }
        Check(normal+recovered==arrived&&missed+arrived==trace.Length,"coverage");
        Check(policy.Requested-policy.Confirmed<=1,"request count");
        if(refuse)Check(policy.Requested==1&&policy.Timeouts==1&&recovered==0,"suspend ignored requests");
        times.Sort();
        return new{rtt,noise,refuse,phase,adaptive,wide=policy.WideRequests,baseline=normal,arrived,recovered,missed,requests=policy.Requested,
            acks=policy.Confirmed,timeouts=policy.Timeouts,wireBytes,repairP95=times.Count==0?-1:times[(int)Math.Ceiling(times.Count*.95)-1]};
    }
    public static string Repair(string file){
        using var doc=JsonDocument.Parse(File.ReadAllBytes(file));
        var trace=doc.RootElement.GetProperty("cases")[0].GetProperty("rows").EnumerateArray()
            .Where(r=>r.GetProperty("arm").GetString()=="A").ToArray();
        Check(trace.Length==96,"Zlib trace");
        var cases=new List<object>();
        foreach(var mode in new[]{(25,false,false),(150,false,false),(25,true,false),(25,false,true)}){
            for(int i=0;i<8;i++)cases.Add(RepairRun(trace,mode.Item1,mode.Item2,mode.Item3,i,false));
        }
        for(int i=0;i<8;i++)cases.Add(RepairRun(trace,150,false,false,i,true));
        var t=new StripRefresh();Check(t.Poll(0,2880)==0,"first");
        Check(!t.Accept(5,5120,2880,0,0,5119,360,4096),"incomplete strip");
        Check(t.Poll(550,2880)==-1&&t.Paused&&t.Poll(900,2880)==-1,"outstanding");
        Check(t.Accept(950,5120,2880,0,0,5120,360,3600000),"late complete");
        Check(t.Poll(3000,2880)<0&&t.Poll(11000,2880)==1,"backoff debt");
        return JsonSerializer.Serialize(cases);
    }
