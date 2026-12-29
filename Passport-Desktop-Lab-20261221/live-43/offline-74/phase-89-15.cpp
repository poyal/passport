// Standalone, synthetic inputs only. Profile the producer separately from
// sampled worker jobs. Never sum concurrent thread times into a latency.
#define MVS_PHASE_REPLAY
#define MVS_TRIAL_PROFILE
#include "partial-89-13.cpp"
#include "latest.hpp"

// Compare every output byte, including unchanged frames, small changes
// immediately after a large update and odd right/bottom borders.
static void snapshots(bool halfStage=false){
    int checks=0,parallel=0;
    for(const int odd:{0,1}){
        const int w=1296-odd,h=777+odd;
        latest::Latest old(w,h,true,true,false,true,true),trial(w,h,true,true,false,true,true);
        old.replayMode(true,true,true);trial.replayMode(true,true,true,true,halfStage,halfStage);
        latest::Output a,b;
        const int stride=(w+1)/2;
        std::vector<byte> baseline(4*stride*((h+1)/2)),screen(baseline);
        auto apply=[&](const latest::Output& patch,std::vector<byte>& frame){
            size_t pos=0;
            require(patch.boxes.size()<=512,"rectangle cap");
            for(auto r:patch.boxes){
                require(r.x>=0&&r.y>=0&&r.w>0&&r.h>0&&r.x+r.w<=stride&&r.y+r.h<=(h+1)/2,"bounds");
                for(int y=r.y;y<r.y+r.h;++y){
                    require(pos+4*r.w<=patch.bytes.size(),"truncated patch");
                    std::memcpy(frame.data()+4*(y*stride+r.x),patch.bytes.data()+pos,r.w*4);
                    pos+=4*r.w;
                }
            }
            require(pos==patch.bytes.size(),"patch length");
        };
        auto compare=[&](const std::vector<latest::Input>& batch){
            old.submit(batch);trial.submit(batch);
            require(!old.takeForComparison(a),"control path");
            parallel+=trial.takeForComparison(b);
            if(halfStage){
                apply(a,baseline);apply(b,screen);
                require(baseline==screen&&(!a.boxes.empty()||b.boxes.empty()),"canvas mismatch");
            }else require(a.boxes==b.boxes&&a.bytes==b.bytes,"output mismatch");
            ++checks;
        };
        std::vector<byte> pixels(4*w*h);
        unsigned seed=117;
        for(auto& c:pixels){seed=seed*1664525u+1013904223u;c=byte(seed>>24);}
        const Rect all{0,0,w,h};
        compare({{all,true,pixels}}); // Initial snapshot before workers exist.
        compare({{all,true,pixels}});
        require(a.boxes.empty(),"identical");
        if(halfStage){
            // Alternate cells to force the 512-box fallback. Include a change
            // invisible after averaging, followed by another at the same pixel.
            for(int j=0;j<h;j+=32)for(int i=(j/32%2)*32;i<w;i+=64)pixels[4*(w*j+i)]^=128;
            compare({{all,true,pixels}});
            require(b.boxes.size()==1&&b.boxes[0].w==stride&&b.boxes[0].h==(h+1)/2,"full fallback");
            for(int k=0;k<8;k++){
                pixels[0]=byte(k);
                compare({{{0,0,1,1},true,Bytes(pixels.data(),4)}});
            }
        }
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
    require(halfStage?parallel==0:parallel>=64,"unexpected fused coverage");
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

static void prefixCases(){
    Arm a(3),b(3);
    b.d.fastPartial=true;b.d.fastStages(true);b.d.rapidMode(true);b.d.trackPrefixes();
    auto compare=[&](Rect r,Bytes data,int hits){
        auto before=b.d.prefixHits();
        require(a.d.decode(r,data)==b.d.decode(r,data),"damage");
        require(b.d.prefixHits()==before+hits,"unexpected reuse");
        compareState(a.d,b.d);
    };
    auto seed=makeBody(0,268460,5);
    seed.body[1]=seed.body[2]=64;
    compare(seed.area,seed.body,0);
    auto draw=[&](Rect r,int last,int hits,int mode=1){
        Writer bits;
        bits.put(2,mode);
        if(mode==1){
            bits.put(6,last);
            for(int j=0;j<last;j+=24)bits.put(std::min(24,last-j),0);
            for(int j=0;j<2;j++){bits.put(1,0);bits.put(4,10);}
        }else if(mode==3){bits.put(1,0);bits.put(16,1);}
        bits.put(24,0x6d7673);bits.finish();
        std::vector<byte> body={1,14,19};
        body.insert(body.end(),bits.data.begin(),bits.data.end());
        compare(r,body,hits);
    };
    const Rect t{0,0,8,8};
    draw(t,63,0);draw(t,63,1);draw(t,62,0);draw(t,62,1);
    byte pixel[4]={255,0,4,0};
    for(int x:{8,7}){
        a.d.importBGRA({x,6,1,1},pixel);b.d.importBGRA({x,6,1,1},pixel);
        draw(t,62,x==8?1:0);
    }
    for(auto edge:{Rect{1,0,8,8},Rect{0,0,7,8},Rect{0,1,8,7}}){
        draw(edge,62,0);draw(t,62,0);draw(t,62,1);
    }
    draw(t,0,0,2);draw(t,62,0);draw(t,0,0,3);draw(t,62,0);
    std::array<byte,129> quant{};quant.fill(21);quant[0]=2;
    compare({},quant,0);draw(t,62,0);draw(t,62,1);
    compare(seed.area,seed.body,0);draw(t,62,0);draw(t,62,1);
    std::cout<<"prefix hits="<<b.d.prefixHits()<<" writes="<<b.d.writes()<<"\n";
}
static void residuals(){
    int probes=0;
    for(int skip=0;skip<8;++skip)for(int n=1;n<=63;++n)for(int set=-1;set<=n;++set){
        byte data[10]{};
        if(set>=0)data[(set+skip)/8]=byte(128>>((set+skip)%8));
        for(int len:{(skip+n-1)/8,10}){
            if(len*8<skip)continue;
            Bits bits(Bytes(data,len)),ref(Bytes(data,len));
            if(skip){bits.get(skip);ref.get(skip);}
            const bool ok=len*8>=skip+n&&(set==-1||set==n);
            require(bits.zeroRun(n)==ok,"zero run");
            if(ok)for(int i=0;i<n;++i)ref.get();
            for(int i=skip+(ok?n:0);i<len*8;++i)require(bits.get()==ref.get(),"residual alignment");
            ++probes;
        }
    }
    unsigned seed=17;
    auto random=[&](){seed=1664525u*seed+1013904223u;return byte(seed>>24);};
    for(int i=0;i<65536;++i){
        byte a[64],b[64],c[64];
        for(int j=0;j<64;++j){a[j]=random();b[j]=random();c[j]=random();}
        const int l=i&1?random():-1,u=i&2?random():-1,v=i&4?random():-1;
        Pixels x{},y{};
        for(int j=0;j<64;++j)Kernel::rgb(x.data()+4*j,l<0?a[j]:l,u<0?b[j]:u,v<0?c[j]:v);
        Kernel::paintMixed(a,b,c,l,u,v,y);
        require(x==y,"mixed RGB");
    }
    std::cout<<"residuals="<<probes<<" rgb=65536\n";
}
int main(int argc,char** argv){
    int i=0;
    try{
        if(argc==2&&std::string_view(argv[1])=="--edges"){boundaries();snapshots();return 0;}
        if(argc==2&&std::string_view(argv[1])=="--edges17"){residuals();snapshots(true);return 0;}
        if(argc==2&&std::string_view(argv[1])=="--prefix"){prefixCases();return 0;}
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
