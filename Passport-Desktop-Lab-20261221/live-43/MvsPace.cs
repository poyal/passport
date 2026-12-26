    // A single network reader drains all queued updates before another
    // request. The implicit MVS reference state must never skip an update.
    public static bool PaceTrial;
    public static bool MatchedPush;
    static bool PacedUpdates=>PaceTrial||MatchedPush;
    const int RequestedInterval=100;
    bool PullMode=>PaceTrial&&!pushing;
    bool SuppressPolling=>pushing||PaceTrial;
    sealed class PullGate {
        long lastSend,lastPicture;
        bool ready,retried;
        public int Requests,Retries,Pictures;
        public void Start(long now){
            lastSend=lastPicture=now;
            ready=retried=false;
        }
        public void Picture(long now){
            Pictures++;lastPicture=now;
            ready=true;retried=false;
        }
        // 0 wait, 1 incremental, 2 one full retry, 3 stop. Only valid
        // for the timed chart, where silence for seconds is abnormal.
        public int Next(long now,bool buffered){
            if(buffered)return 0;
            if(now-lastPicture>=5300)return 3;
            if(ready&&now-lastSend>=16){
                ready=false;lastSend=now;Requests++;return 1;
            }
            if(!ready&&!retried&&now-lastSend>=2350){
                retried=true;lastSend=now;Retries++;return 2;
            }
            return 0;
        }
    }
    readonly PullGate pull=new PullGate();
    int basePull,baseRetry,basePictures;
    void SchedulePull(){
        int action=pull.Next(time.ElapsedMilliseconds,false);
        if(action==0)return;
        Require(action!=3,"mvs_pull_timeout");
        var q=Incremental();
        if(action==2)q[1]=0;
        Send(q);
    }
    string PaceReport()=>!PacedUpdates?"":$" pullRequests={pull.Requests-basePull} pullRetries={pull.Retries-baseRetry} pullPictures={pull.Pictures-basePictures} intervalRequested={(pushing?RequestedInterval:0)}";
