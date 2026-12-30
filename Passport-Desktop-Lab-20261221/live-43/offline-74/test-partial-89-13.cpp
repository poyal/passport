// Run independently of Electron. Compare all pixels, coefficient references,
// and cache entries for serial, parallel and fast refinement paths.
#include "continuous-89-12.cpp"
static Sample patch(Rect box,int density,unsigned phase,const Decoder& d){
    Sample s{};s.area=box;s.body={1,14,19};
    Writer w;
    const int cols=(box.w+7)/8,rows=(box.h+7)/8;
    unsigned seed=1007+phase;
    auto number=[&](){seed=1664525u*seed+1013904223u;return seed>>16;};
    auto step=[&](int base){
        const bool change=int(number()%100)<density;
        w.put(1,change);
        if(change&&!base)w.put(1,number()&1);
    };
    constexpr int stops[]={0,1,7,8,9,14,15,16,23,24,31,32,47,55,56,62,63};
    for(int i=0;i<cols*rows;i++){
        if(i%31==1){w.put(2,0);continue;}
        if(i%29==3){w.put(2,2);continue;}
        const auto& ref=d.descriptors()[(i/cols)*640+i%cols];
        require(ref.valid!=0,"empty seed");
        const int last=stops[(i+phase)%17],threshold=ref.threshold;
        w.put(2,1);w.put(6,last);
        int prev=1;
        for(int j=threshold?1:0;j<=last;j++){
            const int base=prev<64?ref.y[prev]:0;++prev;
            if(j<threshold&&threshold>=15)step(base);
            else if(!base){if(number()%5==0)w.put(3,2);else w.put(2,0);}
            else{
                const int n=threshold<15&&j>=threshold?4:3;
                w.put(n,number()%unsigned(1<<n));
            }
        }
        for(int plane=0;plane<2;plane++){
            step(plane?ref.cb:ref.cr);
            const int units=(i+plane)%5;
            for(int k=0;k<units;k++)w.put(3,number()&1);
            w.put(4,10);
        }
    }
    w.put(24,0x6d7673);w.finish();
    s.body.insert(s.body.end(),w.data.begin(),w.data.end());
    return s;
}
static void checkGroups(){
    for(unsigned mask=0;mask<256;mask++){
        std::int8_t ref[8]={-128,127,-1,1,-99,87,-23,12};
        for(int i=0;i<8;++i)if(mask&(1u<<i))ref[i]=0;
        for(unsigned word=0;word<65536;word++){
            const int pad=(word+mask)%8;
            const unsigned value=((word<<16)|0xabcd)>>pad;
            const byte bytes[]={byte(value>>24),byte(value>>16),byte(value>>8),byte(value)};
            Bits a(bytes);
            if(pad)a.get(pad);
            auto b=a;
            std::int16_t dst[8]{};
            require(b.steps8(ref,dst),"missing group");
            for(int i=0;i<8;++i){
                int v=ref[i];
                if(a.get())v+=v?(v>0?1:-1):(a.get()?-1:1);
                require(dst[i]==std::int8_t(v),"group value");
            }
            require(a.get(9)==b.get(9),"group length");
        }
        const byte tail[]={byte(mask)};
        Bits shortBits(tail);
        std::int16_t dst[8]{};
        require(!shortBits.steps8(ref,dst)&&shortBits.get(8)==int(mask),"tail");
    }
    std::cout<<"groups=16777216 tails=256"<<std::endl;
}
static void sweep(int round,bool rapid,bool reuse,bool grouped){
        Decoder serial(width,height);Arm a(3),b(3);b.d.fastPartial=true;
        if(rapid){a.d.fastPartial=true;a.d.fastStages(true);b.d.fastStages(true);b.d.rapidMode(true);}
        if(reuse){a.d.rapidMode(true);b.d.trackPrefixes();}
        if(grouped){a.d.rapidMode(true);b.d.groupedResiduals=true;}
        int checks=0,group=-1;
        long long before[5]{},after[5]{};
        auto check=[&](const Sample& s){
            const auto box=serial.decode(s.area,s.body);
            Rect x,y;long long t0,t1;
            if((checks+round)%2){t0=timed(a.d,s,x);t1=timed(b.d,s,y);}
            else{t1=timed(b.d,s,y);t0=timed(a.d,s,x);}
            require(x==box&&y==box,"damage");
            if(group>=0){before[group]+=t0;after[group]+=t1;}
            same(serial,a.d,s.area);same(serial,b.d,s.area);++checks;
        };
        check(makeBody(0,268460,42));
        Totals totals;
        for(int threshold:{0,7,14,15,16,24,64}){
            auto s=generate(17925,{65,65,1510,59,2345,0},112+threshold,totals);
            s.body[1]=s.body[2]=byte(threshold);
            group=-1;check(s);
            for(int pct:{0,2,10,50,100}){
                ++group;
                for(int side:{504,512,519}){
                    const Rect box{0,0,side,side==519?517:side};
                    check(patch(box,pct,checks+1000*(round/2),serial));
                }
            }
            compareState(serial,a.d);compareState(serial,b.d);
        }
        require(serial.writes()>65000,"cache wrap");
        // The two planes use different AC counts. Every refined tile
        // contains at least one chroma AC coefficient, even at 0% luma.
        if(reuse)require(!b.d.prefixHits(),"unexpected flat chroma");
        for(int i=0;i<5;i++)std::cout<<i<<" "<<before[i]<<" "<<after[i]<<"\n";
        std::cout<<"checks="<<checks<<" states=7 writes="<<serial.writes()<<std::endl;
}
// Differential tests for the hidden full-update decoder. No fixtures on disk.
static void bands(){
    int probes=0,accepted=0,bad=0;
    auto compare=[&](Bytes data,int skip,int limit){
        Bits origin(data);
        if(skip)origin.get(skip);
        Tile expected{};
        auto regular=origin;
        bool valid=true;
        try{regular.luma(expected,limit);}catch(const std::runtime_error&){valid=false;++bad;}
        for(int mode=0;mode<2;++mode){
            ++probes;
            Tile found{};
            auto trial=origin;
            bool fastOK=true;
            try{
                if(mode==0)trial.wideLuma(found,limit);
                else if(trial.denseBand(found,limit))++accepted;
                else trial.groupLuma(found,limit);
            }catch(const std::runtime_error&){fastOK=false;}
            require(valid==fastOK,"luma acceptance");
            if(!valid)continue;
            require(expected==found,"luma output");
            auto rest=regular;
            for(;;){
                int a=-1,b=-1;
                try{a=rest.get(1);}catch(const std::runtime_error&){}
                try{b=trial.get(1);}catch(const std::runtime_error&){}
                require(a==b,"following bits");
                if(a<0)break;
            }
        }
    };
    // Sweep EOB positions, scale changes and offsets. The first long
    // coefficient can also occur just beyond the fast prefix.
    unsigned seed=0x41af561u;
    auto randByte=[&](){seed=seed*1664525u+1013904223u;return byte(seed>>24);};
    for(int limit:{0,7,14,15,16,17,24,64,255}){
        for(int count=0;count<=63;++count)for(int skip=0;skip<8;++skip){
            Writer w;
            if(skip)w.put(skip,0);
            for(int k=0;k<count;++k){
                const int v=randByte()%3;
                w.put(3,v?v+1:0);
            }
            if(count<63)w.put(4,2);
            for(int i=0;i<10;++i)w.put(8,randByte());
            w.finish();
            compare(w.data,skip,limit);
            compare(Bytes(w.data.data(),7),skip,limit);
        }
        for(int i=0;i<4096;++i){
            byte raw[24];
            for(auto& v:raw)v=randByte();
            raw[0]=byte(i>>4);raw[1]=byte((i<<4)|(raw[1]&15));
            compare(raw,0,limit);
            compare(Bytes(raw,1+i%11),i%8,limit);
        }
    }
    require(accepted>500&&bad>0,"band exercise");
    std::cout<<"checks="<<probes<<" dense="<<accepted<<" malformed="<<bad<<std::endl;
}
int main(int argc,char** argv){
    try{
        if(argc==2&&std::string_view(argv[1])=="--bands"){bands();return 0;}
        const bool reuse=argc==2&&std::string_view(argv[1])=="--prefix";
        const bool grouped=argc==2&&std::string_view(argv[1])=="--grouped";
        const bool rapid=grouped||reuse||(argc==2&&std::string_view(argv[1])=="--rapid");
        require(argc==1||rapid,"mode");
        if(grouped)checkGroups();
        for(int i=0;i<8;i++)sweep(i,rapid,reuse,grouped);
    }catch(const std::exception& e){std::cerr<<e.what()<<std::endl;return 1;}
}
