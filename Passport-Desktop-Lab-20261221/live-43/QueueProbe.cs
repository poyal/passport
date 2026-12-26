    // Observe bytes only after consuming the last rectangle in a message.
    // No extra reads, threads, packet retention or access to screen contents.
    public static bool MeasureQueue;
    readonly record struct QueueSample(int Origin,int BufferedUs,int TagUs,double Available=0,double TagBegin=0){
        public string Fields()=>$" bufferedAt={Origin} bufferedUs={BufferedUs} tagUs={TagUs}";
    }
    sealed class QueueProbe {
        double seen;
        int origin;
        public bool HasSample=>origin!=0;
        public double FirstSeen=>HasSample?seen:0;
        public void Observe(int source,double now){
            if(source==0||HasSample)return;
            seen=now;origin=source;
        }
        public QueueSample Consume(double begin,double end){
            var sample=new QueueSample(origin,HasSample?(int)Math.Floor(Math.Max(0,begin-seen)*1000):0,
                (int)Math.Round(Math.Max(0,end-begin)*1000));
            origin=0;
            return sample;
        }
    }
    readonly QueueProbe backlog=new QueueProbe();
    QueueSample currentQueue;
    void ObserveNextMessage(){
        if(!MeasureQueue||backlog.HasSample||closing)return;
        if(at<pending.Length)backlog.Observe(1,ClockMs());
        else if(wire is ReadAhead reader&&reader.DataAvailable)backlog.Observe(3,ClockMs());
        else if(wire is NetworkStream net&&net.DataAvailable)backlog.Observe(2,ClockMs());
    }
    int ReadPushTag(){
        if(!MeasureQueue)return Data(1)[0];
        double available=backlog.FirstSeen;
        if(stages!=null&&at==pending.Length&&wire is ReadAhead rb){
            double published=rb.HeadPublishedMs;
            if(published>0&&(available==0||published<available))available=published;
        }
        double begin=ClockMs();
        stages?.Move(Step.Tag,begin);
        int tag=Data(1)[0];
        // Consume the evidence even for an empty update or a control tag.
        currentQueue=backlog.Consume(begin,ClockMs());
        if(stages!=null)currentQueue=currentQueue with {Available=available,TagBegin=begin};
        return tag;
    }
