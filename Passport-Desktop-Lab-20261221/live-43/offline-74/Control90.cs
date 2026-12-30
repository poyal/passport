    // The Mac reports one 5120 x 2880 framebuffer. The tab displays 2560 x
    // 1440. Only this explicit tab can send standard RFB input via Send().
    public static bool TabControl;
    TabInput tabInput;
    sealed class TabInput {
        readonly Action<byte[]> emit;
        readonly List<int> keys=new();
        int x,y,buttons;
        internal TabInput(Action<byte[]> write){emit=write;}
        void Pointer(int mask){
            byte[] p={5,(byte)mask,0,0,0,0};
            Put16(p,2,x);Put16(p,4,y);
            emit(p);
        }
        void Key(int symbol,int state){
            byte[] p={4,(byte)state,0,0,0,0,0,0};
            System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(p.AsSpan(4),symbol);
            emit(p);
        }
        internal void Release(){
            if(buttons!=0){buttons=0;Pointer(0);}
            while(keys.Count>0){
                int symbol=keys[^1];keys.RemoveAt(keys.Count-1);
                Key(symbol,0);
            }
        }
        internal void Apply(int code,int a,int b){
            if(code==-3&&a==0&&b==0){Release();return;}
            if(code==-1){
                int px=a&65535,py=a>>16;
                Require(px<2560&&py>=0&&py<1440&&(b&~31)==0&&(b&24)!=24,"pointer_range");
                x=px*2;y=py*2;
                buttons=b&7;
                Pointer(b);
                if(b!=buttons)Pointer(buttons);
                return;
            }
            Require(code==-2&&(b==0||b==1)&&
                (a>=32&&a<=126||a==0xff08||a==0xff09||a==0xff0d||a==0xff1b||
                 a>=0xff50&&a<=0xff57||a==0xffff||a>=0xffbe&&a<=0xffc9||
                 a==0xffe1||a==0xffe3||a==0xffe7||a==0xffe9||a==0xffeb),"key_range");
            if(b==0){
                if(!keys.Remove(a))return;
            }else if(!keys.Contains(a)){
                Require(keys.Count<32,"input_limit");
                keys.Add(a);
            }
            Key(a,b);
        }
    }
    public static void CheckControl90(){
        var packets=new List<string>();
        var t=new TabInput(p=>packets.Add(Convert.ToHexString(p)));
        t.Apply(-1,2559|(1439<<16),1);
        t.Apply(-2,0xffe1,1);
        t.Apply(-2,0x61,1);
        t.Apply(-2,0x61,1);
        t.Apply(-3,0,0);
        t.Apply(-3,0,0);
        t.Apply(-2,0x61,0);
        t.Apply(-1,0,16);
        Require(string.Join(" ",packets)=="050113FE0B3E 040100000000FFE1 0401000000000061 0401000000000061 "+
            "050013FE0B3E 0400000000000061 040000000000FFE1 051000000000 050000000000","control_packets");
        void Reject(int op,int a,int b){
            try{t.Apply(op,a,b);}
            catch(InvalidDataException){return;}
            throw new Exception("invalid_input_accepted");
        }
        Reject(-1,-1,0);Reject(-1,2560,0);Reject(-1,1440<<16,0);Reject(-1,0,24);
        Reject(-1,0,256);Reject(-2,-1,1);Reject(-2,97,2);Reject(-3,1,0);Reject(-4,0,0);
        Require(packets.Count==9,"control_invalid_packet");
        using var bytes=new MemoryStream();
        using var w=new BinaryWriter(bytes);
        w.Write(-2);w.Write(0xffe3);w.Write(1);
        w.Write(4);w.Write(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        w.Write(-3);w.Write(0);w.Write(0);
        bytes.Position=0;
        var pipe=new ChartRenewal(bytes);
        Require(!pipe.Drain(t)&&packets.Count==11&&packets[9]=="040100000000FFE3"&&
            packets[10]=="040000000000FFE3","control_stream");
        bytes.Position=0;
        var observer=new ChartRenewal(bytes);
        try{observer.Drain();throw new Exception("view_input_accepted");}
        catch(InvalidDataException){}
    }
