    // Experimental single-display client. The refresh policy sees only RFB
    // rectangles, queue state, elapsed time and bytes. No access to marker IDs.
    public static bool Adaptive;
    public static bool Track;
    public static bool Rgb565;
    // SetPixelFormat, RGB 5:6:5, little endian. Only used on an explicit
    // trial after the initial 32-bit desktop has been verified.
    static readonly byte[] request565=Hex("0000000010100001001f003f001f0b0500000000");
    static readonly uint[] colors565=Build565();
    static uint[] Build565(){
        var table=new uint[65536];
        for(uint i=0;i<table.Length;i++){
            uint b=i&31,g=(i>>5)&63,r=i>>11;
            table[i]=0xff000000u|((r*255+15)/31<<16)|((g*255+31)/63<<8)|(b*255+15)/31;
        }
        return table;
    }
    static bool Expand565(ReadOnlySpan<byte> src,Span<byte> dst){
        Require(BitConverter.IsLittleEndian&&src.Length*2==dst.Length&&(src.Length&1)==0,"rgb565");
        var packed=MemoryMarshal.Cast<byte,ushort>(src);
        var output=MemoryMarshal.Cast<byte,uint>(dst);
        bool changed=false;
        for(int i=0;i<packed.Length;i++){
            uint c=colors565[packed[i]];
            changed|=output[i]!=c;
            output[i]=c;
        }
        return changed;
    }
    sealed class RefreshPlan {
        readonly int width,height;
        byte[] last;
        long changed=-2000,requested=-2000;
        bool confirmed;
        int focusY=-1,focusX,followCount;
        long focusUntil,lastLarge=-3000;
        const long capacity=2*1024*1024;
        long credits=capacity,updated;
        public RefreshPlan(int width,int height){this.width=width;this.height=height;}
        public void Charge(int bytes){credits=Math.Max(-capacity,credits-bytes);}
        bool Allowed(long now){
            credits=Math.Min(capacity,credits+Math.Max(0,now-updated)*1536);
            updated=now;
            return credits>=128*1024&&now-requested>=(Track?85:110);
        }
        public byte[] Damage(int x,int y,int w,int h,long now){
            if(x<0||y<0||w<1||h<1||x>width-w||y>height-h)throw new InvalidDataException("damage");
            if(Track)return TrackChange(x,y,w,h,now);
            if(w>width/2||h>height/4||(long)w*h>width*height/20){
                last=null;return null;
            }
            // Keep nearby columns together for small, separated edits. Bound
            // both decoded area and the bandwidth spent on resynchronization.
            int left=Math.Max(0,x-width/3),right=Math.Min(width,x+w+width/3);
            int top=Math.Max(0,y-64),bottom=Math.Min(height,y+h+64);
            if((right-left)*(bottom-top)>width*height/8){last=null;return null;}
            var q=Hex("03000000000000000000");
            Put16(q,2,left);Put16(q,4,top);Put16(q,6,right-left);Put16(q,8,bottom-top);
            last=q;changed=now;confirmed=false;
            if(!Allowed(now))return null;
            requested=now;return q;
        }
        byte[] TrackChange(int x,int y,int w,int h,long now){
            if(w*h>width*height/16||h>height/4||w>width*2/3){
                lastLarge=now;
                return null;
            }
            int xc=x+w/2,yc=y+h/2;
            bool near=focusY>=0&&Math.Abs(yc-focusY)<Math.Max(96,h)&&Math.Abs(xc-focusX)<width/3;
            // Don't let an unrelated small clock or cursor update erase the
            // last area of interest. It expires if no changes are observed.
            if(!near&&now<focusUntil&&w*h<4096)return null;
            if(near&&now<focusUntil){
                xc=(xc+focusX)/2;
                yc=(yc+focusY)/2;
            }
            int dx=Math.Max(width/4,w/2+64),dy=Math.Max(96,h/2+32);
            int left=Math.Max(0,Math.Min(x-16,xc-dx)),right=Math.Min(width,Math.Max(x+w+16,xc+dx));
            int top=Math.Max(0,Math.Min(y-16,yc-dy)),bottom=Math.Min(height,Math.Max(y+h+16,yc+dy));
            if((right-left)*(bottom-top)>width*height/10)return null;
            var q=Hex("03000000000000000000");
            Put16(q,2,left);Put16(q,4,top);Put16(q,6,right-left);Put16(q,8,bottom-top);
            last=q;changed=now;focusX=xc;focusY=yc;
            focusUntil=now+2400;followCount=0;
            if(!Allowed(now))return null;
            requested=now;
            return q;
        }
        public bool CanConfirm(long now)=>last!=null&&(Track?now<focusUntil&&followCount<12:!confirmed&&now-changed<=950);
        public byte[] Confirm(long now){
            if(Track){
                if(!CanConfirm(now)||now-lastLarge<165||now-requested<160||!Allowed(now))return null;
                requested=now;followCount++;
                return last;
            }
            if(!CanConfirm(now)||now-changed<240||!Allowed(now))return null;
            requested=now;confirmed=true;
            return last;
        }
    }
    RefreshPlan plan;
    void FollowUp(){
        if(!Adaptive||repairPending||at!=pending.Length||!(wire is NetworkStream network)||
           !plan.CanConfirm(time.ElapsedMilliseconds))return;
        long until=time.ElapsedMilliseconds+(Track?650:280);
        while(!closing&&MillisLeft>0&&!network.DataAvailable&&time.ElapsedMilliseconds<until){
            var q=plan.Confirm(time.ElapsedMilliseconds);
            if(q!=null){Send(q);repairPending=true;quietRequests++;return;}
            System.Threading.Thread.Sleep(3);
        }
    }

    // Coalesce invalidations without making an authentication or network
    // worker call a PowerShell delegate. Only the window thread runs it.
    System.Threading.SynchronizationContext ui;
    Action paint;
    int posted,notifications;
    public void Subscribe(System.Threading.SynchronizationContext context,Action callback){
        paint=callback;
        System.Threading.Volatile.Write(ref ui,context);
    }
    void ReadyToPaint(){
        var context=System.Threading.Volatile.Read(ref ui);
        if(context==null||closing||System.Threading.Interlocked.Exchange(ref posted,1)!=0)return;
        try{
            context.Post(_=>{
                System.Threading.Interlocked.Exchange(ref posted,0);
                if(!closing){notifications++;paint?.Invoke();}
            },null);
        }catch(InvalidOperationException)when(closing){}
    }
    int leftDirty,topDirty,rightDirty=2560,bottomDirty=1440;
    long bytesCopied,copyTicks;
    void Dirty(int x,int y,int w,int h){
        leftDirty=Math.Min(x/2,leftDirty); topDirty=Math.Min(y/2,topDirty);
        rightDirty=Math.Max((x+w+1)/2,rightDirty); bottomDirty=Math.Max((y+h+1)/2,bottomDirty);
    }
    void CopyDirty(IntPtr target){
        long started=Stopwatch.GetTimestamp();
        int stride=2560*4;
        if(rightDirty-leftDirty>=1920){
            int offset=topDirty*stride,n=(bottomDirty-topDirty)*stride;
            Marshal.Copy(scaled,offset,target+offset,n);
            bytesCopied+=n;
        }else{
            int n=(rightDirty-leftDirty)*4;
            for(int j=topDirty;j<bottomDirty;j++){
                int offset=j*stride+4*leftDirty;
                Marshal.Copy(scaled,offset,target+offset,n);
                bytesCopied+=n;
            }
        }
        leftDirty=2560;topDirty=1440;rightDirty=bottomDirty=0;
        copyTicks+=Stopwatch.GetTimestamp()-started;
    }

    // Audit only the synthetic chart. No sample values leave this process.
    readonly bool[] rawSeen=new bool[lastMark+1],copySeen=new bool[lastMark+1];
    int rawMismatch,copyMismatch,conflicts,stalePair;
    int RawMarker(byte[] raw){
        uint bits=0;
        for(int j=0;j<32;j++){
            int white=0,black=0;
            for(int off=-5;off<=5;off+=5){
                int p=((720+off)*2*width+2*(784+32*j+off))*4;
                int sum=0;
                for(int c=0;c<3;c++){
                    int a=p+c,b=a+width*4;
                    sum+=(raw[a]+raw[a+4]+raw[b]+raw[b+4]+2)/4;
                }
                if(sum>=630)white++;if(sum<=120)black++;
            }
            if(white!=3&&black!=3)return 0;
            bits=bits*2+(white==3?1u:0u);
        }
        int id=(int)((bits>>16)&255);
        if((bits>>24)!=0xa5||(bits&255)!=0x5a)return 0;
        if(((bits>>8)&255)!=(255-id)){conflicts++;return 0;}
        if(id==activeMark)stalePair++;
        return id<=lastMark?id:0;
    }
    void AuditRaw(byte[] raw){
        if(!Adaptive||!Measuring)return;
        int id=RawMarker(raw);
        if(id!=Identify(scaled))rawMismatch++;
        if(id>0)rawSeen[id]=true;
    }
    void AuditBitmap(IntPtr target){
        if(!Adaptive||!Measuring)return;
        for(int j=0;j<32;j++)for(int off=-5;off<=5;off+=5){
            int p=((720+off)*2560+784+32*j+off)*4;
            if(Marshal.ReadInt32(target,p)!=BitConverter.ToInt32(scaled,p)){copyMismatch++;bitmapMark=0;return;}
        }
        if(bitmapMark>0)copySeen[bitmapMark]=true;
    }
    void AuditSummary(){
        Note($"notify={notifications} copiedBytes={bytesCopied} copyMs={copyTicks*1000/Stopwatch.Frequency} confirmations={quietRequests}");
        if(!Measuring)return;
        Note($"rawIDs={rawSeen.Count(v=>v)} bitmapIDs={copySeen.Count(v=>v)} mismatchRaw={rawMismatch} mismatchBitmap={copyMismatch} mixedMarkers={conflicts} repeatedMarkers={stalePair}");
    }
