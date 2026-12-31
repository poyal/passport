    // Built into the isolated diagnostic client only. Enumerate the public
    // lab key and pointer ranges and check complete packets in memory.
    sealed class ChunkedInput95 : MemoryStream {
        readonly int width;
        internal ChunkedInput95(byte[] wire,int n):base(wire,false){width=n;}
        public override System.Threading.Tasks.Task<int> ReadAsync(byte[] buffer,int offset,int count,
            System.Threading.CancellationToken token) =>
            System.Threading.Tasks.Task.FromResult(Read(buffer,offset,Math.Min(width,count)));
    }

    public static string VerifyControlMatrix95(){
        var events=new List<byte[]>();
        var t=new TabInput(events.Add);
        var keys=new List<int>();
        for(int k=0;k<=65535;k++){
            events.Clear();
            try{t.Apply(-2,k,1);}
            catch(InvalidDataException){
                Require(events.Count==0,"key_rejected");
                continue;
            }
            t.Apply(-2,k,0);
            t.Release();
            byte[] expected={4,1,0,0,0,0,(byte)(k>>8),(byte)k};
            Require(events.Count==2&&events[0].SequenceEqual(expected),"key_down");
            expected[1]=0;
            Require(events[1].SequenceEqual(expected),"key_up");
            keys.Add(k);
        }
        var masks=new List<int>();
        for(int m=0;m<=255;m++){
            events.Clear();
            try{t.Apply(-1,2559|(1439<<16),m);}
            catch(InvalidDataException){
                Require(events.Count==0,"mask_rejected");
                continue;
            }
            t.Release();t.Release();
            int i=0;
            void Validate(int mask){
                Require(events[i++].SequenceEqual(new byte[]{5,(byte)mask,19,254,11,62}),"mouse_packet");
            }
            Validate(m);
            if(m>=8)Validate(m&7);
            if((m&7)!=0)Validate(0);
            Require(events.Count==i,"mouse_release");
            masks.Add(m);
        }
        Require(keys.Count==125&&masks.Count==24,"control_ranges");
        events.Clear();
        for(int i=0;i<32;i++)t.Apply(-2,keys[i],1);
        try{
            t.Apply(-2,keys[32],1);
            throw new Exception("too_many_keys");
        }catch(InvalidDataException){}
        t.Release();t.Release();
        Require(events.Count==64,"release_count");
        for(int i=0;i<32;i++){
            Require(events[i][1]==1&&events[63-i][1]==0&&
                events[i].Skip(4).SequenceEqual(events[63-i].Skip(4)),"release_order");
        }
        // Alternate key events and positive renewal codes on the same
        // 12-byte channel, passing the 64-read drain limit many times.
        using var source=new MemoryStream();
        using var writer=new BinaryWriter(source);
        for(int i=0;i<keys.Count;i++){
            writer.Write(-2);writer.Write(keys[i]);writer.Write(1);
            writer.Write(2+i);writer.Write(1L);
            writer.Write(-3);writer.Write(0);writer.Write(0);
        }
        writer.Flush();
        var raw=source.ToArray();
        for(int n=1;n<=12;n++){
            events.Clear();
            using var stream=new ChunkedInput95(raw,n);
            var pipe=new ChartRenewal(stream);
            int loops=0;
            while(pipe.Drain(t))Require(++loops<raw.Length,"input_progress");
            Require(events.Count==keys.Count*2,"fragment_count");
            for(int j=0;j<events.Count;j++){
                int k=keys[j/2];
                byte[] expect={4,(byte)(1-j%2),0,0,0,0,(byte)(k>>8),(byte)k};
                Require(events[j].SequenceEqual(expect),"fragment_packet");
            }
        }
        for(int n=1;n<12;n++){
            events.Clear();
            using var truncated=new ChunkedInput95(raw.Take(n).ToArray(),1);
            var pipe=new ChartRenewal(truncated);
            Require(!pipe.Drain(t)&&events.Count==0,"partial_command");
        }
        return string.Join(",",keys)+"|"+string.Join(",",masks);
    }
