    }
    public static string CheckPaint(){
        var raw=new byte[5120*2880*4];
        var eager=new Surface();var deferred=new Surface();
        var results=new List<object>();
        FastPixels=Avx2.IsSupported;
        var rng=new Random(60);
        foreach(string name in new[]{"drag","scattered","corners","burst","slow","odd"}){
            Array.Clear(raw);Array.Clear(eager.scaled);Array.Clear(deferred.scaled);
            int flushes=0,now=0,previous=0;
            long work=0;
            var queue=new Pending(b=>deferred.Apply(raw,2*b.x,2*b.y,2*(b.right-b.x),2*(b.bottom-b.y)));
            void Verify(){
                Require(eager.scaled.AsSpan().SequenceEqual(deferred.scaled),"incomplete "+name);
                previous=queue.Flushes;flushes++;
            }
            int n=name=="burst"?151:65;
            for(int k=0;k<n;k++){
                if(queue.Tick(now))Verify();
                (int x,int y,int w,int h)=name switch{
                   "drag"=>(100+2*k,113,1281,721),
                   "scattered"=>(rng.Next(4864),rng.Next(2624),rng.Next(1,256),rng.Next(1,256)),
                   "corners"=>((k%2)*5119,(k/2%2)*2879,1,1),
                   "burst"=>((k%50)*92,(k/50)*114,31,37),
                   "slow"=>(30,101,749,451),
                   _=>(13+2*(k%3),15+2*(k%7),61,57)
                };
                if(k==0&&name=="corners")(x,y,w,h)=(0,0,5120,2880);
                for(int j=y;j<y+h;j++){
                    var row=raw.AsSpan(4*(5120*j+x),4*w);
                    row.Fill((byte)(k*7+j+1));row[0]=(byte)(k+1);
                }
                eager.Apply(raw,x,y,w,h);
                work+=(long)((x+w+1)/2-x/2)*((y+h+1)/2-y/2);
                queue.Add(x,y,w,h,now);
                if(previous!=queue.Flushes)Verify();
                int gap=name=="slow"?50:name=="burst"?0:4;
                // Virtual one-millisecond timer also fires while inputs are idle.
                for(int j=0;j<gap;j++)if(queue.Tick(++now))Verify();
            }
            if(queue.Flush(now))Verify();
            Require(!queue.Flush(now)&&queue.MaxDelay<=16&&queue.Peak<=64&&queue.Pixels<=work,"bound");
            Require(flushes>0&&flushes==queue.Flushes,"output checks");
            if(name=="slow")Require(flushes==n&&work==queue.Pixels,"starvation");
            if(name=="drag")Require(queue.Pixels*2<work,"overlap");
            if(name=="burst")Require(queue.Peak==64&&flushes==3,"limit");
            results.Add(new{name,updates=n,verified=flushes,peak=queue.Peak,deferMs=queue.MaxDelay,eagerPixels=work,mergedPixels=queue.Pixels});
        }
        return JsonSerializer.Serialize(results);
    }
