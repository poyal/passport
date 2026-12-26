    // Every delta is already present on the backing surface. Only scaling is postponed.
    readonly record struct Box(int x,int y,int right,int bottom) {
        public long Area=>(long)(right-x)*(bottom-y);
        public bool Merge(Box b,out Box merged){
            merged=new Box(Math.Min(x,b.x),Math.Min(y,b.y),Math.Max(right,b.right),Math.Max(bottom,b.bottom));
            long overlap=(long)Math.Max(0,Math.Min(right,b.right)-Math.Max(x,b.x))*Math.Max(0,Math.Min(bottom,b.bottom)-Math.Max(y,b.y));
            return merged.Area==Area+b.Area-overlap;
        }
    }
    sealed class Pending {
        readonly List<Box> spans=new();
        readonly Action<Box> scale;
        int oldest;
        public int MaxDelay,Flushes,Peak;
        public long Pixels;
        public Pending(Action<Box> f){scale=f;}
        public bool Tick(int ms){
            if(spans.Count==0||ms-oldest<16)return false;
            return Flush(ms);
        }
        public void Add(int x,int y,int w,int h,int ms){
            Require(x>=0&&y>=0&&w>0&&h>0&&w<=5120-x&&h<=2880-y,"bounds");
            var b=new Box(x/2,y/2,(x+w+1)/2,(y+h+1)/2);
            if(spans.Count==0)oldest=ms;
            for(int i=spans.Count-1;i>=0;i--){
                if(!spans[i].Merge(b,out var m))continue;
                spans.RemoveAt(i);b=m;
            }
            spans.Add(b);
            Peak=Math.Max(Peak,spans.Count);
            if(spans.Count>=64)Flush(ms);
        }
        public bool Flush(int ms){
            if(spans.Count==0)return false;
            foreach(var b in spans){scale(b);Pixels+=b.Area;}
            spans.Clear();MaxDelay=Math.Max(MaxDelay,ms-oldest);Flushes++;
            return true;
        }
    }

    sealed class Surface {
        readonly int width=5120;
        readonly bool Adaptive=false;
        public readonly byte[] scaled=new byte[2560*1440*4];
        void Dirty(int a,int b,int c,int d)=>throw new InvalidOperationException();
        public void Apply(byte[] raw,int x,int y,int w,int h)=>Scale(raw,x,y,w,h);
        // Actual Scale() from Live43.cs is appended here.
