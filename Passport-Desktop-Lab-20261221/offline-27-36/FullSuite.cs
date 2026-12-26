    static DisplayProbe Start(RSA pair,int w,string mode,out Server peer){
        var p=new DisplayProbe();
        peer=new Server(pair,mode){W=w,H=w*9/16};
        p.wire=peer;p.time=Stopwatch.StartNew();
        try{
            p.Negotiate(Convert.ToHexString(SHA256.HashData(pair.ExportSubjectPublicKeyInfo())));
            var packed=Pack("lab-user","fixture-가!1");
            try{p.Authenticate(packed,"lab-user");}
            finally{Require(packed.All(v=>v==0),"wipe");}
            p.Secure();p.ConfirmStream();
            return p;
        }catch{p.Dispose();throw;}
    }
    public static string Negative(){
        using var pair=RSA.Create(2048);
        var cases=new Dictionary<string,string>{{"outside","bounds"},{"partial","partial"},{"cut","eof"},{"clipboard","forbidden_message"},{"excess","rect_count"},{"overlap","overlap"}};
        foreach(var (mode,why) in cases){
            using var p=Start(pair,1920,mode,out var peer);
            string result="accepted";
            try{p.Update((a,f)=>throw new Exception("leaked pixels"));}
            catch(EndOfStreamException){result="eof";}
            catch(InvalidDataException e){result=e.Message;}
            Require(result==why&&!p.complete&&peer.logins==1&&peer.pixels==1,"unexpected "+mode);
        }
        return System.Text.Json.JsonSerializer.Serialize(cases);
    }
    public static void Render(int w,Stream output){
        using var pair=RSA.Create(2048);
        using var p=Start(pair,w,"normal",out var peer);
        using var bw=new BinaryWriter(output,Encoding.UTF8,true);
        bw.Write(w);bw.Write(p.height);
        int frames=0;
        for(int n=0;n<18;n++){
            Region borrowed=null;
            p.Update((items,full)=>{
                bw.Write(n);bw.Write(full?1:0);bw.Write(items.Count);
                foreach(var r in items){
                    bw.Write(r.X);bw.Write(r.Y);bw.Write(r.Width);bw.Write(r.Height);
                    bw.Write(r.Bytes);
                    borrowed=r;
                }
                frames++;
            },n==17);
            Require(borrowed!=null&&borrowed.Bytes.All(v=>v==0),"wipe");
        }
        Require(frames==18&&peer.logins==1&&peer.controls==1&&peer.pixels==18,"sequence");
        bw.Write(p.received);bw.Write(p.sent);
    }
}
