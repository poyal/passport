    // Synthetic pixels only. Compare one color conversion and one scale
    // pass with exactly the same data, alternating order between passes.
    public static void CheckPixels(){
        using var p=new DisplayProbe{width=5120,height=2880};
        int stride=p.width*4;
        var random=new Random(55);
        var raw=new byte[p.height*stride];random.NextBytes(raw);
        var single=new byte[raw.Length];var batch=new byte[raw.Length];
        var small=new byte[raw.Length/4];var fast=new byte[small.Length];
        var results=new List<object>();
        void Run(int x,int y,int w,int h,bool vector,List<long> swap=null,List<long> scale=null){
            var data=vector?batch:single;
            FastPixels=vector;p.scaled=vector?fast:small;
            for(int j=y;j<y+h;j++)Buffer.BlockCopy(raw,j*stride+x*4,data,j*stride+x*4,w*4);
            long start=Stopwatch.GetTimestamp();
            for(int j=y;j<y+h;j++)SwizzleRow(data.AsSpan(j*stride+x*4,w*4));
            long middle=Stopwatch.GetTimestamp();
            p.Scale(data,x,y,w,h);
            long done=Stopwatch.GetTimestamp();
            swap?.Add(middle-start);scale?.Add(done-middle);
        }
        void Check(){
            Require(single.AsSpan().SequenceEqual(batch)&&small.AsSpan().SequenceEqual(fast),"pixel_difference");
        }
        for(int i=0;i<1000;i++){
            int w=i%131+1,h=i%31+1;
            int x=i%3==0?5120-w:random.Next(5120-w+1),y=i%4==0?2880-h:random.Next(2880-h+1);
            Run(x,y,w,h,false);Run(x,y,w,h,true);
            if(i%200==199)Check();
        }
        var sw=new[]{new List<long>(),new List<long>()};var sc=new[]{new List<long>(),new List<long>()};
        double Ms(List<long> values,double pct){
            var a=values.OrderBy(v=>v).ToArray();
            return Math.Round(a[(int)Math.Ceiling(pct*a.Length)-1]*1000.0/Stopwatch.Frequency,3);
        }
        for(int i=-4;i<25;i++){
            for(int j=0;j<2;j++){
                int k=j^(i&1);
                Run(0,0,5120,2880,k==1,i<0?null:sw[k],i<0?null:sc[k]);
            }
            Check();
        }
        for(int k=0;k<2;k++){
            var total=sw[k].Zip(sc[k],(a,b)=>a+b).ToList();
            results.Add(new{vector=k==1,swap=Ms(sw[k],.5),scale=Ms(sc[k],.5),p50=Ms(total,.5),p95=Ms(total,.95)});
        }
        FastPixels=false;
        Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(new{avx2=Avx2.IsSupported,rects=1000,runs=25,results}));
    }
