// One synthetic full rectangle supplies the previous references for each
// measured partial patch. Initializations are not timed. All inputs come from
// numeric 88-13 counters, never from a recording.
#pragma once
struct Patch15 {
    Rect area{},baseline{};
    Buffer initial,body;
    int n=0,k=0,copies=0,flushes=0,skips=0,bytes=0,symbols=0,hits=0;
    void generate(int pattern,unsigned seed){
        require(bool(std::cin>>n>>k>>copies>>flushes>>skips>>bytes>>symbols>>hits),"patch input");
        require(n>0&&n<=8192&&k>=0&&k<=n&&copies>0&&copies<=n-k&&skips>=0&&
            skips%4==0&&skips<=n-k-copies&&flushes>=0&&flushes<=std::min(k,copies)&&
            bytes>=6&&bytes<65536&&hits>=2*k&&hits<=symbols&&symbols<=10*k,"patch limits");
        int cols=std::min(n,639);
        while(n%cols)--cols;
        require(n/cols<360,"geometry");
        area={0,0,cols*8,n/cols*8};
        baseline=area;
        if(pattern>=2)baseline.x=3;
        if(pattern==3)baseline.y=3;
        Writer tags,bits,w;
        tags.put(1,0);
        int pos=0,dc=0;
        auto runs=[&](int count){
            for(int i=0;i<count;i++,pos++){
                require(pos>0,"no source");
                const bool up=pos>=cols&&(pos%cols==0||pattern==1||
                    (pattern>=2&&((pos/cols+pos/32)&1)));
                tags.run(up?2:1,1);w.put(2,2);
            }
        };
        if(k){
            // Distribute the AC bit budget exactly. Long lookup misses use
            // a ten-bit symbol, hits use three-bit symbols and end codes.
            const int extra=symbols-2*k,misses=symbols-hits;
            const int budget=(bytes-6)*8-2*n-16*k-3*extra-7*misses;
            require(budget>=k&&budget<=126*k,"refinement bit budget");
            const int groups=flushes?flushes:std::min(k,copies);
            Spread draw(groups,k,seed),repeat(groups,copies,seed+5),spend(k,budget,seed+3),
                ac(k,extra,seed+1),longs(extra,misses,seed+2);
            unsigned random=seed;
            auto next=[&](){random=random*1664525u+1013904223u;return random>>16;};
            for(int g=0;g<groups;g++){
                const int len=draw.next();
                require(len>0&&len<512,"direct batch");
                tags.run(5,len);
                for(int j=0;j<len;j++,pos++){
                    if(dc++)bits.put(1,1);
                    else{bits.put(3,2);bits.put(3,2);bits.put(4,2);}
                    const int amount=spend.next(),last=std::min(63,(amount*3+3)/4);
                    Spread nonzero(last,amount-last,next());
                    w.put(2,1);w.put(6,last);
                    for(int a=0;a<last;a++){
                        if(nonzero.next())w.put(2,2|(next()&1));
                        else w.put(1,0);
                    }
                    const int total=ac.next(),split=(total+1)/2;
                    for(int lenAC:{split,total-split}){
                        w.put(1,0);
                        for(int a=0;a<lenAC;a++){
                            if(longs.next()){w.put(5,26);w.put(5,next()&31);}
                            else w.put(3,next()&1);
                        }
                        w.put(4,10);
                    }
                }
                runs(repeat.next());
            }
        }else{
            // The one record without refinements follows several thousand
            // cache writes. Fit its remaining bit budget with cache reads.
            require(n==7680&&copies==7588&&!skips&&bytes==2000,"cache fixture");
            tags.run(0,1);w.put(2,2);++pos;
            runs(copies);
            tags.run(0,48);pos+=48;
            for(int i=0;i<34;i++){w.put(2,3);w.put(1,0);w.put(16,1);}
            for(int i=0;i<14;i++){w.put(2,3);w.put(1,1);}
        }
        require(pos+skips<=n&&dc==k,"counts");
        tags.run(0,n-pos);
        // Invalid type-2 references consume no payload and do not change
        // damage. Keep four-tile zero skips separate from those no-ops.
        for(;pos<n-skips;pos++)w.put(2,2);
        for(;pos<n;pos++)w.put(2,0);
        initial=full15(tags,bits);body=partial15(w,64);
        require(int(body.size())==bytes,"partial length");
    }
};
#ifdef MVS_PATH_COUNTS
static void inspect15(const std::vector<Patch15>& seq,int mode){
    Arm arm(mode|6);current=0;
    const bool batch=mode!=0;
    std::int64_t copies=0,drains=0,flushes=0,deferred=0,peak=0,bytes=0;
    for(const auto& p:seq){
        ++current;
        arm.decoder.decode(p.baseline,p.initial);
        paths={};details={};cost={};
        arm.decoder.decode(p.area,p.body);
        require(paths.partial==p.n&&paths.refined==p.k&&paths.skipped==p.skips,"partial counts");
        require(details.copies==p.copies&&details.symbols==p.symbols&&details.hits==p.hits,"copy or symbol count");
        if(!batch)require(details.copyInlineFlushes==p.flushes,"direct draw count");
        copies+=details.copies;drains+=details.copyDrains;deferred+=details.deferred;
        peak=std::max(peak,details.peak);flushes+=details.copyInlineFlushes;bytes+=p.body.size();
    }
    std::cout<<"counts=["<<int(batch)<<","<<current<<","<<bytes<<","<<copies<<","<<drains<<","<<flushes
        <<","<<deferred<<","<<peak<<"]"<<std::endl;
}
#else
static void same15(const std::vector<Patch15>& seq,int mode){
    Arm base(0),candidate(mode);
    auto& a=base.decoder;auto& b=candidate.decoder;
    Buffer first(width*height),second(width*height);
    current=0;int shown=0;
    for(const auto& p:seq){
        ++current;
        require(a.decode(p.baseline,p.initial)==b.decode(p.baseline,p.initial),"baseline damage");
        require(a.decode(p.area,p.body)==b.decode(p.area,p.body),"partial damage");
        compare(a,b,p.area);
        if(current%128==0||current==seq.size()){
            state(a,b);
            const Rect full{0,0,width,height};
            require(a.publish(full,first,true)==b.publish(full,second,true)&&first==second,"scaled pixels");++shown;
        }
    }
    std::cout<<"checked=["<<current<<","<<shown<<"]"<<std::endl;
}
static void time15(const std::vector<Patch15>& seq,int mode){
    Arm arm(mode);
    std::vector<long long> ns(seq.size());
    current=0;
    for(const auto& p:seq){
        arm.decoder.decode(p.baseline,p.initial);
        auto start=Clock::now();
        arm.decoder.decode(p.area,p.body);
        ns[current++]=std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now()-start).count();
    }
    std::cout<<"run=["<<mode;
    for(auto t:ns)std::cout<<","<<t;
    std::cout<<"]"<<std::endl;
}
#endif
static int partial15Run(int pattern,unsigned seed,bool reverse,int candidate){
    require(seed==8815&&pattern>=0&&pattern<=3,"test mode");
    std::vector<Patch15> seq(1621);current=0;
    for(auto& p:seq)p.generate(pattern,seed+(++current));
    std::cin>>std::ws;require(std::cin.eof(),"extra records");
    std::cout<<"fixture=["<<pattern<<","<<threads()<<","<<int(reverse)<<"]"<<std::endl;
#ifdef MVS_PATH_COUNTS
    inspect15(seq,0);inspect15(seq,candidate);
#else
    same15(seq,candidate);
    for(int mode:{0,candidate,candidate,0})time15(seq,reverse?candidate-mode:mode);
#endif
    return 0;
}
