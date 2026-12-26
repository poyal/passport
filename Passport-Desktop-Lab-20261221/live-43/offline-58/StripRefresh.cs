    // Standard non-incremental strip refresh. No access to chart positions,
    // source times, IDs, phase labels or failure indicators.
    public sealed class StripRefresh {
        const long Burst=128*1024, Rate=384*1024;
        long credit=Burst,last,earliest,asked=-1,estimate=32768;
        int next;
        int span=1,slow;
        readonly bool adaptive;
        public int Span=>span;
        public int WideRequests;
        public StripRefresh(bool adaptive=false){this.adaptive=adaptive;}
        public int Requested,Confirmed,Timeouts;
        public long Bytes;
        public bool Waiting=>asked>=0;
        public bool Paused {get;private set;}
        static void Verify(bool ok){if(!ok)throw new InvalidDataException("strip geometry");}
        public int Poll(long now,int height){
            Verify(height>=8&&height<=65535&&now>=last);
            credit=Math.Min(Burst,credit+Math.Min(60000,now-last)*Rate/1000);last=now;
            if(Waiting){
                if(!Paused&&now-asked>=500){Paused=true;Timeouts++;}
                return -1; // Do not stack another request even on a timeout.
            }
            if(now<earliest||credit<estimate)return -1;
            // Widen from 1/8 to 1/4 only after two slow replies. Never
            // cross a frame edge or change the extent in flight.
            span=adaptive&&slow>=2&&next%2==0?2:1;
            if(span==2)WideRequests++;
            asked=now;earliest=now+80;Requested++;
            return next;
        }
        public bool Accept(long now,int screenW,int screenH,int x,int y,int w,int h,long bytes){
            Verify(w>0&&h>0&&x>=0&&y>=0&&x+w<=screenW&&y+h<=screenH&&bytes>=0);
            int top=next*screenH/8,end=(next+span)*screenH/8;
            if(Waiting&&x==0&&w==screenW&&y<=top&&y+h>=end){
                credit-=bytes;Bytes+=bytes;
                estimate=Math.Clamp((estimate+bytes)/2,4096L,Burst);
                if(Paused)earliest=Math.Max(earliest,now+500);
                if(now-asked>100)slow=Math.Min(3,slow+1);
                else if(now-asked<80)slow=Math.Max(0,slow-1);
                next=(next+span)%8;asked=-1;Confirmed++;Paused=false;
                return true;
            }
            if(bytes>262144||w*(long)h>screenW*(long)screenH/3)
                earliest=Math.Max(earliest,now+180);
            return false;
        }
    }
