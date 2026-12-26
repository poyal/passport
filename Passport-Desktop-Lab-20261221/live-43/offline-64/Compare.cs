    static void Scale(byte[] raw,byte[] small,int w,int h,int x,int y,int cw,int ch){
        Require(w%2==0&&h%2==0&&x%2==0&&y%2==0&&cw%2==0&&ch%2==0,"even fixture");
        for(int j=y;j<y+ch;j+=2){
            int a=4*(j*w+x),o=j*w+2*x;
            if(FastPixels&&cw%8==0)ReduceRow(raw.AsSpan(a,4*cw),raw.AsSpan(a+4*w,4*cw),small.AsSpan(o,2*cw));
            else for(int k=0;k<cw;k+=2,a+=8,o+=4){
                for(int c=0;c<3;c++)small[o+c]=(byte)((raw[a+c]+raw[a+c+4]+raw[a+c+4*w]+raw[a+c+4*w+4]+2)/4);
                small[o+3]=255;
            }
        }
    }
    static object Soak(string exe,byte[][] bodies,int seconds){
        const int w=1280,h=720;
        var pixels=new byte[w*h];
        var good=new Bridge(exe,w,h,true);
        var failures=0;
        long n=0,peak=0;
        var watch=Stopwatch.StartNew();
        var patch=new byte[4*w*h];
        long syncs=0,nextReport=60000;
        long growth;int handles;int cacheChecks=0;
        using(good){
            var expected=Enumerable.Range(0,4).Select(_=>new byte[w*h]).ToArray();
            for(int i=0;i<32;i++){
                good.Apply(0,0,w,h,bodies[4+i%4],pixels);
                if(i<4)pixels.CopyTo(expected[i],0);
                else Require(pixels.AsSpan().SequenceEqual(expected[i%4]),"warmup pixels");
            }
            var initial=good.Usage();peak=initial.memory;
            watch.Restart();
            do{
                int index=(int)(n%4);
                good.Apply(0,0,w,h,bodies[4+index],pixels);
                Require(pixels.AsSpan().SequenceEqual(expected[index]),"long stream drift");
                if(n%64==0)peak=Math.Max(peak,good.Usage().memory);
                if(n==24||n==98||n==240){
                    var other=new Bridge(exe,w,h,true);
                    using(other){
                        Require(other.Pid!=good.Pid,"shared child");
                        var scratch=new byte[w*h];
                        other.Apply(0,0,w,h,bodies[0],scratch);
                        var before=(byte[])scratch.Clone();
                        bool rejected=false;
                        try{other.Apply(0,0,w,h,new byte[]{0,1,2,3,4,5,6,7},scratch);}
                        catch(EndOfStreamException){rejected=true;}
                        Require(rejected&&scratch.AsSpan().SequenceEqual(before),"publish failed frame");
                    }
                    Require(other.ExitCode==2,"invalid child status");failures++;
                }
                if(index==3)cacheChecks++;
                if(seconds>=3600&&n%120==119){
                    patch.AsSpan(0,8).Fill((byte)syncs);
                    patch.AsSpan(w*4,8).Fill((byte)syncs);
                    good.Apply(0,0,2,2,patch,pixels,w);
                    Require(pixels[0]==(byte)syncs&&pixels[3]==255,"mixed input");
                    syncs++;
                }
                n++;
                if(seconds>=3600){
                    if(watch.ElapsedMilliseconds>=nextReport){
                        Console.Error.WriteLine($"elapsedMs={watch.ElapsedMilliseconds} frames={n} imports={syncs} peak={peak}");
                        nextReport+=60000;
                    }
                    long pause=n*1000/30-watch.ElapsedMilliseconds;
                    if(pause>0)Thread.Sleep((int)pause);
                }
            }while(watch.Elapsed.TotalSeconds<seconds||n<256);
            var last=good.Usage();growth=last.memory-initial.memory;handles=last.handles-initial.handles;
            Require(growth<32*1024*1024&&handles<=2,"resource growth");
        }
        Require(good.ExitCode==0&&failures==3,"isolation");
        return new{elapsedMs=watch.ElapsedMilliseconds,frames=n,cacheChecks,peakBytes=peak,growthBytes=growth,handleDelta=handles,isolatedFailures=failures,syncs,bulk=BulkCopy};
    }
    static object Group(string exe,string kind,int w,int h,int runs,byte[][] packets,MvsPipe stock,MvsPipe js){
        using var direct=new Bridge(exe,w,h,false);
        using var half=new Bridge(exe,w,h,true);
        var raw=new byte[4*w*h];
        var refRaw=new byte[4*w*h];
        var refSmall=new byte[w*h];
        var small=Enumerable.Range(0,3).Select(_=>new byte[w*h]).ToArray();
        var nativeRaw=new byte[4*w*h];
        var times=new[]{new List<double>(),new List<double>(),new List<double>()};
        var cores=new[]{new List<double>(),new List<double>(),new List<double>()};
        var post=new[]{new List<double>(),new List<double>(),new List<double>()};
        int[][] orders={new[]{0,1,2},new[]{2,1,0},new[]{1,2,0},new[]{0,2,1},new[]{2,0,1},new[]{1,0,2}};
        int verified=0;
        for(int i=0;i<runs+6;i++){
            var payload=packets[i%4];
            var r=stock.Apply(0,0,w,h,payload,refRaw,w);
            Scale(refRaw,refSmall,w,h,r.x,r.y,r.w,r.h);
            foreach(int k in orders[i%6]){
                long start=Now();
                int core;
                double stage;
                if(k==0){
                    var v=js.Apply(0,0,w,h,payload,raw,w);
                    core=v.us;
                    long split=Now();
                    Scale(raw,small[k],w,h,v.x,v.y,v.w,v.h);
                    stage=Ms(split,Now());
                }else{
                    var v=(k==1?direct:half).Apply(0,0,w,h,payload,k==1?nativeRaw:small[k]);
                    core=v.us;
                    int scale=k==1?1:2;
                    Require((v.x*scale,v.y*scale,v.w*scale,v.h*scale)==(r.x,r.y,r.w,r.h),"output region");
                    long split=Now();
                    if(k==1)Scale(nativeRaw,small[k],w,h,v.x,v.y,v.w,v.h);
                    stage=v.displayUs*.001+Ms(split,Now());
                }
                long end=Now();
                if(i>=6){
                    times[k].Add(Round(Ms(start,end)));cores[k].Add(Round(core*.001));post[k].Add(Round(stage));
                }
                Require(small[k].AsSpan().SequenceEqual(refSmall),"scaled mismatch");
                if(k!=2)Require((k==0?raw:nativeRaw).AsSpan().SequenceEqual(refRaw),"native full mismatch");
                verified++;
            }
        }
        object Timing(int k)=>new{ms=times[k],core=cores[k],pixels=post[k]};
        return new{kind,w,h,runs,verified,js=Timing(0),full=Timing(1),half=Timing(2)};
    }
    public static string Run(string node,string worker,string root,string[] input,string exe,int seconds){
        DecoderHost=node;DecoderScript=worker;DecoderRoot=root;
        var packets=input.Select(Convert.FromBase64String).ToArray();
        if(seconds>0)return JsonSerializer.Serialize(Soak(exe,packets,seconds));
        FastMvs=false;FastPixels=Avx2.IsSupported;
        using var stock=new MvsPipe();
        using var js=new MvsPipe(true);
        return JsonSerializer.Serialize(new{avx2=FastPixels,groups=new[]{
            Group(exe,"mixed",1280,720,24,packets[..4],stock,js),
            Group(exe,"partials",1280,720,24,packets[4..8],stock,js),
            Group(exe,"mixed",5120,2880,18,packets[8..],stock,js)
        }});
    }
