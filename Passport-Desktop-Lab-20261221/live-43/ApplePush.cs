    // Only the network thread writes to the authenticated stream. During a
    // comparison the first two cycles run the prior recovery scheduler. The
    // last two subscribe once and never mix polling with unsolicited updates.
    public static bool PushCompare;
    public static bool RepairBands;
    readonly StripRefresh repairStrips=new StripRefresh(true);
    bool RepairWindow=>RepairBands&&MatchedPush&&pushing&&!mvsArmed&&cycle>=1&&cycle<=2;
    static byte[] StripRequest(int w,int h,int first,int count){
        Require(w>0&&w<=65535&&h>=8&&h<=65535&&first>=0&&first<8&&count>=1&&count<=2&&first+count<=8,"strip_request");
        var q=Hex("03000000000000000000");
        int top=first*h/8,end=(first+count)*h/8;
        Put16(q,4,top);Put16(q,6,w);Put16(q,8,end-top);return q;
    }
    void PollStrip(){
        if(!RepairWindow||closing||MillisLeft==0||pushPixels==0)return;
        int first=repairStrips.Poll(time.ElapsedMilliseconds,height);
        if(first>=0)Send(StripRequest(width,height,first,repairStrips.Span));
    }
    static bool NativeChart=>Repeats==1&&NativeWorker!=null&&PaceTrial&&BulkCopy;
    static bool PushArm(int round)=>round==3||round==4||NativeChart&&round==1;
    volatile bool pushing,pushFallback;
    int pushEnables,pushPixels,pushTickles,controlsInRow;
    long pushLastPixel,pushLastEnable;
    double firstPixelHeader,beforeScale;
    readonly Dictionary<double,(double header,double ready,QueueSample queue)> markerPaths=new();
    long startSent;
    int startEnables,startPixels,startTickles;
    static byte[] Subscription(int w,int h){
        Require(w>0&&h>0&&w<=65535&&h<=65535,"push_bounds");
        // Apple AutoFrameBufferUpdate selects a display at offset 4.
        // Select the first screen on this verified single-monitor host.
        var msg=new byte[16];msg[0]=9;Put16(msg,2,1);
        System.Buffers.Binary.BinaryPrimitives.WriteUInt32BigEndian(msg.AsSpan(4),0);
        Put16(msg,12,w);Put16(msg,14,h);
        return msg;
    }
    void StartPush(){
        Require(enabled&&Rgb565&&Adaptive&&Paired&&width==5120&&height==2880,"push_precondition");
        // Flush the old region by explicitly asking for one complete picture.
        repairPending=bandPending=false;
        var first=Incremental();first[1]=0;
        Send(first);
        EnablePush();
        pushLastPixel=pushLastEnable;
        pushing=true;
        Note("pushStart=1 bootstrapFull=1");
    }
    void EnablePush(Action<byte[]> fixture=null){
        byte[] packet=Subscription(width,height);
        if(fixture==null)Send(packet);else fixture(packet);
        pushLastEnable=time.ElapsedMilliseconds;
        pushEnables++;
        if(fixture==null&&LongChart&&tabFeed?.Chart!=null)
            Console.Error.WriteLine($"screenEvent {tabFeed.Serial} {pushLastEnable} {U32(packet,4)}");
    }
    // Test-only timeout. The chart changes at intervals below 1 second.
    // Silence in a normal idle desktop must not be interpreted as failure.
    static int PushAction(long now,long lastPixel,long lastEnable,bool tickle){
        if(now-lastPixel>=5300)return 2;
        if(now-lastEnable>=1800&&now-lastPixel>=(tickle?1350:2350))return 1;
        return 0;
    }
    void CheckPush(bool tickle){
        if(!pushing||closing||MillisLeft==0)return;
        if(tabFeed!=null){
            // Retry a silent startup only in the opt-in measured chart. Reuse
            // the same subscription. Never queue a second full-frame request.
            long now=time.ElapsedMilliseconds;
            int action=TabRenewal(TabRetry,tabFeed.HasDelta,pushEnables,now-pushLastEnable,tickle,MillisLeft);
            if(action>0){
                if(action==2)tabFeed.NoteRetry(now,wire as ReadAhead);
                EnablePush();
            }else if(!tickle&&!RenewChart(now)&&LongChart)RefreshChart(now);
            return;
        }
        switch(PushAction(time.ElapsedMilliseconds,pushLastPixel,pushLastEnable,tickle)){
            case 1:EnablePush();break;
            case 2:
                Require(!MvsTrial,"mvs_push_timeout");
                // No fresh frames even after renewing. Mark both remaining
                // results as mixed and keep the same encrypted read-only link.
                pushFallback=true;pushing=false;
                var q=Incremental();q[1]=0;Send(q);repairPending=true;
                Note("pushFallback=timeout");
                break;
        }
    }
    bool AwaitPushData(){
        while(!closing&&MillisLeft>0){
            int target=cycle;
            if(ComparePipeline&&target>0&&pipelineRoundReady!=target){
                // Only the reader changes streams, between complete messages.
                if(nativePipe==null&&decoderPipe.FastActive!=TilesFor(target))decoderPipe.SwitchFast(TilesFor(target));
                lock(changeReader){
                    if(closing)return false;
                    if(PushArm(target)&&!pipelineSwitched){
                        AttachReader();
                        pipelineSwitched=true;
                        Note("pipelineChanged=1");
                    }
                    Require((wire is ReadAhead)==PushArm(target)&&(nativePipe!=null||decoderPipe.FastActive==TilesFor(target)),"pipeline_mismatch");
                    pipelineRoundReady=target;
                }
            }
            if(PushArm(cycle)&&!pushing&&!pushFallback)StartPush();
            if(MvsTrial&&PushArm(cycle)&&!mvsArmed)ActivateMvs();
            // Keep the existing single writer. Drain even when inbound frames
            // are continuous. EOF revokes control and releases held buttons.
            if(tabInput!=null&&!tabFeed.Chart.Drain(tabInput)){
                tabInput.Release();
                closing=true;
                return false;
            }
            if(at!=pending.Length)return true;
            if(wire is ReadAhead rb){if(rb.DataAvailable)return true;}
            else if(!(wire is NetworkStream socket)||socket.DataAvailable)return true;
            if(PullMode)SchedulePull();else {CheckPush(false);if(RepairBands)PollStrip();}
            stages?.Move(Step.Await,ClockMs());
            System.Threading.Thread.Sleep(2);
            stages?.Move(Step.Work,ClockMs());
        }
        return false;
    }
    bool HandlePushControl(int tag){
        if(tag==0)return false;
        Require(++controlsInRow<=32,"push_control_limit");
        if(tag==2||tag==4||tag==7)return true;
        Require(tag==20,"push_message_"+tag);
        int size=U16(Data(3),1);
        Require(size>=4&&size<=1024,"push_status_size");
        byte[] block=Data(size);
        int status=U16(block,2);
        Array.Clear(block);
        Require(status!=1&&status!=5,"push_session_ended");
        // Only react to keepalive/wake. Never ask for clipboard or input.
        if(status==4||status==6){pushTickles++;CheckPush(true);}
        else Require(status==2||status==3||status==11||status==12,"push_status_"+status);
        return true;
    }
    void BeginPushMetrics(){
        basePull=pull.Requests;baseRetry=pull.Retries;basePictures=pull.Pictures;
        markerPaths.Clear();
        startSent=sent;startPixels=pushPixels;startTickles=pushTickles;startEnables=pushEnables;
    }
    string MarkerPath(double decode,double start){
        if(!markerPaths.TryGetValue(decode,out var path))return " header=NA unpacked=NA"+
            (MeasureQueue?" bufferedAt=NA bufferedUs=NA tagUs=NA":"");
        return $" header={(int)Math.Round(path.header-start)} unpacked={(int)Math.Round(path.ready-start)}"+
            (MeasureQueue?path.queue.Fields():"");
    }
    void ReportPushMetrics(){
        Note($"pushRound={Round} active={(pushing?1:0)} fallback={(pushFallback?1:0)} subscriptions={pushEnables-startEnables} pushUpdates={pushPixels-startPixels} keepalives={pushTickles-startTickles} outgoing={sent-startSent}"+PaceReport());
    }
