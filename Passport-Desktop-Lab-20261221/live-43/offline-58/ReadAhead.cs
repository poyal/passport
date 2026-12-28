    // One writer, one reader. No frame or record is lost when the reader
    // falls behind. Only the existing final UI snapshot may be coalesced.
    public sealed class ReadAhead : Stream {
        readonly Stream source;
        readonly byte[] ring;
        // Optional metadata for the lab. A later write to the same 256-byte
        // block can only shorten the measured lower bound on its queue time.
        readonly long[] published;
        public double HeadPublishedMs {
            get{lock(gate)return published==null||used==0||closed?0:
                published[head/256]*(1000.0/System.Diagnostics.Stopwatch.Frequency);}
        }
        readonly object gate=new object();
        readonly System.Threading.Thread pump;
        int head,used,timeout=15000;
        bool closed,done;
        Exception error;
        public int Peak {get;private set;}
        public int Pauses {get;private set;}
        long filled;
        long lastPublished;
        public long LastPublishedUs {get{lock(gate)return Micros(lastPublished);}}
        // Single reader and writer. Split a full-ring wait at the actual read
        // that frees space, not when the pump eventually acquires the monitor.
        long waitStart,spaceAt,blockedTicks,resumeTicks,maxBlockedTicks;
        static long Micros(long ticks)=>(long)(ticks*(1000000.0/System.Diagnostics.Stopwatch.Frequency));
        public (int count,long blocked,long resume,long longest,int used) Pressure(){
            lock(gate){
                long now=System.Diagnostics.Stopwatch.GetTimestamp();
                long full=waitStart==0?0:(spaceAt==0?now:spaceAt)-waitStart;
                long wake=spaceAt==0?0:now-spaceAt;
                return (Pauses,Micros(blockedTicks+full),Micros(resumeTicks+wake),Micros(Math.Max(maxBlockedTicks,full)),used);
            }
        }
        // Atomic snapshot of the transport ring. No frame bytes leave the reader.
        public (long bytes,int buffered,int peak,int pauses) Levels(){
            lock(gate)return (filled,used,Peak,Pauses);
        }
        public bool DataAvailable {get { lock(gate)return used!=0||done||closed; }}
        public bool Stopped=>!pump.IsAlive;
        public bool Cleared {get{lock(gate)return closed&&Stopped&&ring.AsSpan().IndexOfAnyExcept((byte)0)<0;}}
        public ReadAhead(Stream src,int capacity=512*1024,bool measure=false) {
            if(!src.CanRead||capacity<256||capacity>4*1024*1024)throw new ArgumentException("read-ahead capacity");
            source=src;ring=new byte[capacity];
            if(measure)published=new long[(capacity+255)/256];
            pump=new System.Threading.Thread(Drain){IsBackground=true,Name="Passport Lab bounded reader"};
            pump.Start();
        }
        void Drain(){
            try{
                while(true){
                    int tail,n;
                    lock(gate){
                        if(used==ring.Length&&!closed){
                            Pauses++;
                            if(published!=null)waitStart=System.Diagnostics.Stopwatch.GetTimestamp();
                        }
                        while(!closed&&used==ring.Length)System.Threading.Monitor.Wait(gate);
                        if(waitStart!=0){
                            long now=System.Diagnostics.Stopwatch.GetTimestamp();
                            long split=spaceAt==0?now:spaceAt;
                            blockedTicks+=split-waitStart;
                            resumeTicks+=now-split;
                            maxBlockedTicks=Math.Max(maxBlockedTicks,split-waitStart);
                            waitStart=spaceAt=0;
                        }
                        if(closed)return;
                        tail=(head+used)%ring.Length;
                        n=Math.Min(65536,Math.Min(ring.Length-used,ring.Length-tail));
                    }
                    int got=source.Read(ring,tail,n);
                    if(got==0)return;
                    lock(gate){
                        if(closed)return;
                        if(published!=null){
                            lastPublished=System.Diagnostics.Stopwatch.GetTimestamp();
                            Array.Fill(published,lastPublished,tail/256,(tail+got-1)/256-tail/256+1);
                        }
                        used+=got;filled+=got;Peak=Math.Max(Peak,used);
                        System.Threading.Monitor.PulseAll(gate);
                    }
                }
            }catch(Exception e){lock(gate){if(!closed)error=e;}}
            finally{lock(gate){done=true;if(closed)Array.Clear(ring);System.Threading.Monitor.PulseAll(gate);}}
        }
        public override int Read(byte[] b,int offset,int count)=>Read(b.AsSpan(offset,count));
        public override int Read(Span<byte> dst){
            if(dst.IsEmpty)return 0;
            lock(gate){
                long until=Environment.TickCount64+timeout;
                while(!closed&&!done&&used==0){
                    long wait=until-Environment.TickCount64;
                    if(wait<=0)throw new IOException("read-ahead timeout");
                    System.Threading.Monitor.Wait(gate,(int)wait);
                }
                if(closed)throw new ObjectDisposedException(nameof(ReadAhead));
                if(used==0){
                    if(error!=null)throw new IOException("read-ahead source",error);
                    return 0;
                }
                int n=Math.Min(dst.Length,Math.Min(used,ring.Length-head));
                var bytes=ring.AsSpan(head,n);
                bytes.CopyTo(dst);bytes.Clear();
                head=(head+n)%ring.Length;used-=n;
                if(waitStart!=0&&spaceAt==0)spaceAt=System.Diagnostics.Stopwatch.GetTimestamp();
                System.Threading.Monitor.PulseAll(gate);
                return n;
            }
        }
        protected override void Dispose(bool disposing){
            if(!disposing)return;
            lock(gate){
                if(closed)return;
                closed=true;System.Threading.Monitor.PulseAll(gate);
            }
            try{source.Dispose();}
            finally{
                if(!pump.Join(3000))throw new IOException("read-ahead stop timed out");
                lock(gate){Array.Clear(ring);used=0;}
                base.Dispose(true);
            }
        }
        public override bool CanTimeout=>true;
        public override int ReadTimeout{get=>timeout;set=>timeout=value>0?value:throw new ArgumentOutOfRangeException();}
        public override int WriteTimeout{get=>source.WriteTimeout;set=>source.WriteTimeout=value;}
        public override bool CanRead=>!closed;
        public override bool CanSeek=>false;
        public override bool CanWrite=>source.CanWrite;
        public override long Length=>throw new NotSupportedException();
        public override long Position{get=>throw new NotSupportedException();set=>throw new NotSupportedException();}
        public override long Seek(long o,SeekOrigin k)=>throw new NotSupportedException();
        public override void SetLength(long size)=>throw new NotSupportedException();
        public override void Write(byte[] b,int i,int n)=>source.Write(b,i,n);
        public override void Write(ReadOnlySpan<byte> data)=>source.Write(data);
        public override void Flush()=>source.Flush();
    }
