    static bool Sparse;
    static object Compare(string kind,int w,int h,int runs,byte[][] frames,MvsPipe stock,MvsPipe prior,MvsPipe sparse){
        var reference=new byte[w*h*4];
        var outputs=new[]{new byte[reference.Length],new byte[reference.Length]};
        var workers=new[]{prior,sparse};
        var elapsed=new[]{new List<double>(),new List<double>()};
        var core=new[]{new List<double>(),new List<double>()};
        var overhead=new[]{new List<double>(),new List<double>()};
        int checkedFrames=0;
        for(int i=0;i<runs+4;i++){
            // Alternate 4 independent updates or base/partial pairs. Preserve
            // unchanged regions for partial updates in each arm separately.
            var body=frames[i%frames.Length];
            var expected=stock.Apply(0,0,w,h,body,reference,w);
            for(int j=0;j<2;j++){
                int arm=j^((i/2+i)%2);
                var start=Now();
                var got=workers[arm].Apply(0,0,w,h,body,outputs[arm],w);
                double e=Ms(start,Now());
                Require((expected.x,expected.y,expected.w,expected.h)==(got.x,got.y,got.w,got.h),"geometry");
                Require(reference.AsSpan().SequenceEqual(outputs[arm]),"all_pixels");
                checkedFrames++;
                if(i<4)continue;
                elapsed[arm].Add(Round(e));core[arm].Add(got.us*.001);
                overhead[arm].Add(Round(e-got.us*.001));
            }
        }
        object Measure(int a)=>new{p50=Median(elapsed[a]),p95=P95(elapsed[a]),coreMs=Median(core[a]),
            overheadMs=Median(overhead[a]),samples=elapsed[a],core=core[a].Select(Round),overhead=overhead[a]};
        return new{kind,w,h,runs,checkedFrames,prior=Measure(0),sparse=Measure(1)};
    }
    public static string Run(string node,string worker,string root,string[] fixtures){
        DecoderHost=node;DecoderScript=worker;DecoderRoot=root;FastPixels=Avx2.IsSupported;
        FastMvs=false;Sparse=false;
        using var stock=new MvsPipe();
        FastMvs=true;
        using var prior=new MvsPipe();
        FastMvs=false;Sparse=true;
        using var sparse=new MvsPipe();
        var data=fixtures.Select(Convert.FromBase64String).ToArray();
        Require(data.Length==12,"fixture_count");
        return JsonSerializer.Serialize(new{
            avx2=FastPixels,groups=new[]{
                Compare("mixed",1280,720,21,data[..4],stock,prior,sparse),
                Compare("base+partial",1280,720,24,data[4..8],stock,prior,sparse),
                Compare("mixed",5120,2880,13,data[8..],stock,prior,sparse)
            }
        });
    }
