// Offline-only differential and crossover run. Serial numbers come from
// the 12 sustained-motion boundaries in 88-9, followed by end of stream.
#pragma once
constexpr unsigned publishAt[]={284,413,526,786,960,1077,1268,1423,1531,1740,1846,1983,2141};
static bool shouldPublish(unsigned serial){
    return std::binary_search(std::begin(publishAt),std::end(publishAt),serial);
}
static void copyEdges(){
    constexpr Rect r{3,13,1027,515};
    constexpr int cols=(r.w+7)/8,n=cols*((r.h+7)/8);
    Decoder reference(width,height);
    Arm candidate(8);
    auto& d=candidate.decoder;
    auto both=[&](const Buffer& b){
        require(reference.decode(r,b)==d.decode(r,b),"edge damage");
        state(reference,d);
    };
    // Non-aligned origin, clipped edges, vertical chains longer than the
    // queue capacity and a left copy spanning a row boundary.
    Buffer last;
    for(int trial=0;trial<3;trial++){
        Writer tags,bits;tags.put(1,0);
        int fresh=trial==0?1:535;
        tags.run(5,fresh);
        for(int i=0;i<fresh;i++){
            bits.put(3,2);bits.put(3,2|(i%2));bits.put(4,2);
        }
        if(trial==0){tags.run(1,cols-1);tags.run(2,n-cols);}
        if(trial==1){tags.run(1,2*cols);tags.run(2,n-fresh-2*cols);}
        if(trial==2){
            tags.run(3,1);bits.put(8,255);
            tags.run(1,7);tags.run(0,11);tags.run(2,n-fresh-19);
        }
        tags.put(8,109);tags.finish();bits.put(8,109);bits.finish();
        unsigned off=6+unsigned(tags.data.size());
        Buffer b{0,64,64,byte(off>>16),byte(off>>8),byte(off)};
        b.insert(b.end(),tags.data.begin(),tags.data.end());
        b.insert(b.end(),bits.data.begin(),bits.data.end());
        both(b);
        Writer refine;
        refine.put(2,1);refine.put(6,0);refine.put(2,0);
        for(int i=1;i<n;i++)refine.put(2,2);
        refine.put(24,0x6d7673);refine.finish();
        Buffer patch{1,0,0};
        patch.insert(patch.end(),refine.data.begin(),refine.data.end());
        both(patch);
        last=std::move(b);
    }
    auto rejects=[](auto fn){
        try{fn();}catch(const std::runtime_error&){return true;}
        return false;
    };
    auto bad=last;bad.pop_back();
    Buffer out(width*height);
    require(rejects([&]{d.decode(r,bad);})&&rejects([&]{d.frame();})&&
        rejects([&]{d.publish(r,out,true);})&&rejects([&]{d.decode(r,last);}),"failed stream visible");
    std::cout<<"edge=6 rejected=4"<<std::endl;
}
static void matrixCheck(const std::vector<Sample>& seq,int cell,unsigned seed){
    copyEdges();
    Generator otherCopy(seed,cell/2?0:2,cell%2!=0),otherAC(seed,cell/2,cell%2==0);
    Arm base(0),candidate(8);
    auto& a=base.decoder;auto& b=candidate.decoder;
    Buffer first(width*height),second(width*height);
    int copyChanged=0,acChanged=0,shown=0;
    current=0;
    for(const auto& s:seq){
        ++current;
        auto regen=[&](Generator& gen,bool changeCopy){
            Sample t=s;t.body.clear();gen.generate(t);
            require(t.area==s.area&&t.body.size()==s.body.size(),"fixture geometry");
            if(changeCopy&&s.kind==0){
                std::size_t offset=s.body[3]*65536+s.body[4]*256+s.body[5];
                require(offset>6&&offset<s.body.size()&&std::equal(s.body.begin(),s.body.begin()+6,t.body.begin())&&
                    std::equal(s.body.begin()+offset,s.body.end(),t.body.begin()+offset),"coefficient drift");
                copyChanged+=t.body!=s.body;
            }else if(!changeCopy&&s.kind==2)acChanged+=t.body!=s.body;
            else require(t.body==s.body,"unrelated bytes changed");
        };
        regen(otherCopy,true);regen(otherAC,false);
        require(apply(a,s)==apply(b,s),"batch damage");
        compare(a,b,s.area);
        if(current%256==0||current==seq.size())state(a,b);
        if(shouldPublish(current)){
            const Rect screen{0,0,width,height},scaled{0,0,width/2,height/2};
            require(a.publish(screen,first,true)==scaled&&b.publish(screen,second,true)==scaled&&first==second,"publish");
            ++shown;
        }
    }
    require(shown==13&&copyChanged&&acChanged,"matrix coverage");
    std::cout<<"checked="<<current<<" copyChanged="<<copyChanged<<" acChanged="<<acChanged<<" shown="<<shown<<std::endl;
}
static void matrixTiming(const std::vector<Sample>& seq,int mode){
    Arm arm(mode);
    Buffer out(width*height);
    std::vector<long long> times(seq.size()),shown;
    shown.reserve(std::size(publishAt));
    current=0;
    auto ns=[](Clock::time_point t){
        return std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now()-t).count();
    };
    for(const auto& s:seq){
        auto begin=Clock::now();
        apply(arm.decoder,s);
        times[current++]=ns(begin);
        if(shouldPublish(current)){
            begin=Clock::now();
            arm.decoder.publish({0,0,width,height},out,true);
            shown.push_back(ns(begin));
            require(out.back()==255,"publish failed");
        }
    }
    std::cout<<"published=["<<mode;
    for(auto t:shown)std::cout<<","<<t;
    std::cout<<"]\nrun=["<<mode;
    for(auto t:times)std::cout<<","<<t;
    std::cout<<"]"<<std::endl;
}
