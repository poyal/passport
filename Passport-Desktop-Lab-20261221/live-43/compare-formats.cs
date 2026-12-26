    // Each run encodes the same moving desktop-like pattern. Timing is CPU work
    // in one process, excluding the network, server capture and UI.
    public static string CompareFormats(){
        var results=new List<object>();
        const int w=1536,h=832,frames=12;
        var pixels=new byte[w*h*4];
        var random=new Random(46);
        var shade=new byte[1100*744];
        random.NextBytes(shade);
        foreach(bool is565 in new[]{false,true}){
            using var stream=new MemoryStream();
            using var zip=new System.IO.Compression.ZLibStream(stream,System.IO.Compression.CompressionLevel.Fastest,true);
            long offset=0;
            using var inflate=new ZReader(n=>{
                var part=stream.GetBuffer().AsSpan((int)offset,n).ToArray();
                offset+=n;
                return part;
            });
            var bytes=new byte[w*h*(is565?2:4)];
            var unpacked=new byte[bytes.Length];
            var decoded=new byte[pixels.Length];
            var durations=new List<int>();
            long errors=0;int max=0;
            for(int t=0;t<frames;t++){
                int origin=25+35*t;
                for(int y=0;y<h;y++)for(int x=0;x<w;x++){
                    int i=y*w+x;
                    bool inside=y>=44&&y<788&&x>=origin&&x<origin+1100;
                    int s=inside?shade[(y-44)*1100+x-origin]:0;
                    int b=inside?79+s/3:42,g=inside?65+s/4:30,r=inside?22+s/5:11;
                    pixels[4*i]=(byte)b;pixels[4*i+1]=(byte)g;pixels[4*i+2]=(byte)r;pixels[4*i+3]=255;
                    if(is565){
                        int c=(b*31+127)/255|((g*63+127)/255)<<5|((r*31+127)/255)<<11;
                        BinaryPrimitives.WriteUInt16LittleEndian(bytes.AsSpan(i*2),checked((ushort)c));
                    }
                }
                if(!is565)pixels.CopyTo(bytes,0);
                var start=Stopwatch.GetTimestamp();
                zip.Write(bytes);zip.Flush();
                inflate.Start(checked((int)(stream.Length-offset)),bytes.Length);
                inflate.Read(unpacked);inflate.End();
                if(is565)Expand565(unpacked,decoded);else unpacked.CopyTo(decoded,0);
                durations.Add((int)Stopwatch.GetElapsedTime(start).TotalMilliseconds);
                Require(unpacked.SequenceEqual(bytes),"compressed_data");
                for(int i=0;i<pixels.Length;i++){
                    int error=Math.Abs(pixels[i]-decoded[i]);
                    max=Math.Max(max,error);errors+=error;
                }
            }
            Require(max<=(is565?4:0),"color_error");
            results.Add(new{bpp=is565?16:32,w,h,frames,compressedBytes=offset,uncompressedBytes=bytes.Length*frames,
                            cpuP50Ms=Percentile(durations,50),cpuP95Ms=Percentile(durations,95),
                            meanChannelError=Math.Round(errors/(3.0*w*h*frames),4),maxChannelError=max});
        }
        return System.Text.Json.JsonSerializer.Serialize(results);
    }
