    // Compiled only for the offline mixed fixture. The generated patterns
    // start at the helper's complete-update boundary, before any pipe writes.
    public static void Mixed89(string path){
        Require(TabOutput&&Environment.GetEnvironmentVariable("PASSPORT_LAB_SOURCE")=="apple-mixed","offline_only");
        const int w=5120,h=2880;
        using var stream=new BinaryReader(File.OpenRead(path));
        bool replay=Environment.GetEnvironmentVariable("PASSPORT_LAB_TRACE_REPLAY")=="1";
        bool longer=replay&&Environment.GetEnvironmentVariable("PASSPORT_LAB_LONG_REPLAY")=="1";
        int period=longer?76:41;
        var images=new byte[replay?12*period+1:14][];
        var dims=new (int width,int height)[images.Length];
        for(int k=0;k<images.Length;k++){
            int rw=replay?stream.ReadInt32():w,rh=replay?stream.ReadInt32():h;
            int length=stream.ReadInt32();
            if(replay&&k>0&&k%period==0){
                Require(rw==0&&rh==0&&length==0,"fixture_idle");
                images[k]=Array.Empty<byte>();continue;
            }
            Require(rw>=8&&rh>=8&&rw<=w&&rh<=h&&rw%8==0&&rh%8==0,"fixture_bounds");
            dims[k]=(rw,rh);
            if(replay)Require(length<=300000,"fixture_limit");
            Require(length>0&&length<=2097152,"fixture_body");
            var a=images[k]=stream.ReadBytes(length);
            Require(a.Length==length&&(replay?a[0]<=1:a[0]==(k<5?0:1)),"fixture_image");
        }
        int count=stream.ReadInt32();
        Require(count>=2&&count<=2048,"fixture_count");
        if(replay)Require(count==images.Length,"fixture_rows");
        var events=new (int image,int offset)[count];
        bool tiny=Environment.GetEnvironmentVariable("PASSPORT_LAB_TINY")=="1";
        for(int i=0;i<count;i++){
            int image=stream.ReadInt32(),at=stream.ReadInt32();
            if(replay)Require((i>0&&i%period==0)?image==14:
                (image==0||image==1||image==5)&&images[i][0]==(image==5?1:0),"fixture_type");
            Require(image>=0&&image<(tiny?17:images.Length)&&at>=0&&at<=100000000&&(i==0?image==0&&at==0:at>=events[i-1].offset),"fixture_event");
            events[i]=(image,at);
        }
        Require(stream.BaseStream.Position==stream.BaseStream.Length,"fixture_end");
        using var output=Console.OpenStandardOutput();
        using var writer=new TabWriter(w,h,true,output);
        Require(writer.Timed&&writer.Flow&&writer.Pipeline,"fixture_timing");
        var marker=new byte[4*w+24];
        long Clock()=> (long)(Stopwatch.GetTimestamp()*(1000000.0/Stopwatch.Frequency));
        long start=Clock();
        for(int i=0;i<count;i++){
            long due=start+events[i].offset;
            while(Clock()<due)System.Threading.Thread.Sleep(1);
            Console.Error.WriteLine($"due {i+1} {due}");
            writer.BeginUpdate(true,null);
            int image=events[i].image;
            if(image<14){
                int index=replay?i:image;
                writer.Mvs(0,0,dims[index].width,dims[index].height,images[index]);
            }
            // The tiny fixture ends motion with two independent 2x2 edits.
            // A subsequent idle update changes only the sequence pixel.
            if(image==15||image==16){
                int x=2*(image-14);
                for(int j=0;j<4;j++){
                    int p=(j/2)*w*4+4*(x+j%2);
                    marker[p]=76;marker[p+1]=(byte)((i+1)&255);marker[p+2]=17;
                }
                writer.Raw(x,0,2,2,marker);
            }
            for(int j=0;j<4;j++){
                int p=(j/2)*w*4+4*(j%2);
                marker[p]=0;marker[p+1]=(byte)((i+1)&255);marker[p+2]=255;
            }
            writer.Raw(0,0,2,2,marker);
            Require(writer.Commit(),"fixture_commit");
        }
        System.Threading.Thread.Sleep(3000);
        writer.Complete();
    }
