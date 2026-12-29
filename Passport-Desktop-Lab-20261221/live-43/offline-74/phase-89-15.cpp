// Standalone, synthetic inputs only. Profile the producer separately from
// sampled worker jobs. Never sum concurrent thread times into a latency.
#define MVS_PHASE_REPLAY
#define MVS_TRIAL_PROFILE
#include "partial-89-13.cpp"
#include "latest.hpp"

// Compare every output byte, including unchanged frames, small changes
// immediately after a large update and odd right/bottom borders.
static void snapshots(){
    int checks=0,parallel=0;
    for(const int odd:{0,1}){
        const int w=1296-odd,h=777+odd;
        latest::Latest old(w,h,true,true,false,true,true),trial(w,h,true,true,false,true,true);
        old.replayMode(true,true,true);trial.replayMode(true,true,true,true);
        latest::Output a,b;
        auto compare=[&](const std::vector<latest::Input>& batch){
            old.submit(batch);trial.submit(batch);
            require(!old.takeForComparison(a),"control path");
            parallel+=trial.takeForComparison(b);
            require(a.boxes==b.boxes&&a.bytes==b.bytes,"output mismatch");
            ++checks;
        };
        std::vector<byte> pixels(4*w*h);
        unsigned seed=117;
        for(auto& c:pixels){seed=seed*1664525u+1013904223u;c=byte(seed>>24);}
        const Rect all{0,0,w,h};
        compare({{all,true,pixels}}); // Initial snapshot before workers exist.
        compare({{all,true,pixels}});
        require(a.boxes.empty(),"identical");
        Totals totals;
        auto sample=generate(17925,{65,65,1510,59,2345,0},97,totals,true);
        compare({{sample.area,false,sample.body}});
        for(int i=0;i<32;++i){
            pixels[0]^=1;
            const Rect wide{i,i,800+i,511};
            const Rect edge{w-345,h-617,345,617};
            auto part=[&](Rect r){return latest::Input{r,true,Bytes(pixels.data()+4*i,4*r.w*r.h)};};
            compare({part(wide),part(edge)});
            compare({part({w-1,h-1,1,1})});
            compare({part({w-1,h-1,1,1})});
            require(a.boxes.empty(),"stale shadow");
        }
    }
    require(parallel>=64,"insufficient fused coverage");
    std::cout<<"snapshots="<<checks<<" fused="<<parallel<<"\n";
}

// Exercise extreme coefficients, arbitrary quantization, signed rounding,
// and every leading 12-bit prefix including slow paths and short tails.
static void boundaries(){
    Kernel a{},b{};b.fastStages=true;
    int p=0;
    for(int d=0;d<15;++d)for(int k=0;k<8;++k){
        int y=d%2?k:7-k,x=d-y;
        if(x>=0&&x<8)a.zig[p++]=byte(8*y+x);
    }
    std::copy_n(a.zig,64,b.zig);
    unsigned seed=0xf8915u;
    auto random=[&](){return seed=1664525u*seed+1013904223u;};
    for(int i=0;i<65536;++i){
        Tile c{};
        int n=std::array<int,8>{1,2,3,4,15,16,17,64}[i%8];
        for(int j=0;j<64;++j){
            if(j<n)c[j]=std::int16_t(random()>>16);
            a.luma[j]=byte(random()>>24);
        }
        c[0]=std::int16_t(i);
        byte x[64]{},y[64]{};
        require(a.plane(c.data(),a.luma,x)==b.plane(c.data(),a.luma,y)
            &&std::equal(x,x+64,y),"plane mismatch");
    }
    int valid=0,invalid=0;
    for(int threshold:{0,14,15,16,31,64,255})for(int i=0;i<4096;++i)for(int n:{1,2,48}){
        byte data[48];for(auto& t:data)t=byte(random()>>24);
        data[0]=byte(i>>4);data[1]=byte(i<<4);
        Bits x(Bytes(data,n)),y(Bytes(data,n));
        Tile l{},r{};bool ok=true,fastOk=true;
        try{x.shortLuma(l,threshold);}catch(const std::runtime_error&){ok=false;}
        try{y.groupLuma(r,threshold);}catch(const std::runtime_error&){fastOk=false;}
        require(ok==fastOk,"code acceptance");
        if(!ok){++invalid;continue;}
        ++valid;require(l==r,"coefficients");
        for(;;){
            int left=-1,right=-1;
            try{left=x.get();}catch(const std::runtime_error&){}
            try{right=y.get();}catch(const std::runtime_error&){}
            require(left==right,"bit alignment");if(left<0)break;
        }
    }
    std::cout<<"planes=65536 valid="<<valid<<" rejected="<<invalid<<"\n";
}

int main(int argc,char** argv){
    int i=0;
    try{
        if(argc==2&&std::string_view(argv[1])=="--edges"){boundaries();snapshots();return 0;}
        const bool fast=argc==2&&std::string_view(argv[1])=="--fast";
        require(argc==1||fast,"mode");
        int count=0;
        require((std::cin>>count)&&count==900,"count");
        Totals totals;
        Arm a(3);
        a.d.fastPartial=true;
        a.d.fastStages(fast);
        for(i=0;i<=count;++i){
            int kind=0,n=268460;Layout l{};
            if(i)require((std::cin>>kind>>n>>l.cols>>l.rows>>l.copies>>l.groups>>l.fresh>>l.dir)
                &&kind>=0&&kind<=2&&(!kind||!l.cols),"input");
            auto s=build(i,kind,n,l,totals);
            Rect damage;
            cost={};
            auto elapsed=timed(a.d,s,damage);
            auto jobs=a.team.collectDraw();
            if(i)std::cout<<i<<" "<<kind<<" "<<n<<" "<<elapsed<<" "<<cost.space<<" "<<cost.join<<" "
                <<cost.copies<<" "<<cost.ops<<" "<<cost.samples<<" "<<cost.bits<<" "<<cost.refs<<" "
                <<jobs.ops<<" "<<jobs.samples<<" "<<jobs.bits<<" "<<jobs.copies<<"\n";
        }
        require((std::cin>>std::ws).eof(),"trailing input");
    }catch(const std::exception& e){
        std::cerr<<"input "<<i<<" "<<e.what()<<std::endl;return 1;
    }
}
