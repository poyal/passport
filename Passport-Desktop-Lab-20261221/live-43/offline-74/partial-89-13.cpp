// Numeric input only. Produce one synthetic rectangle at a time. Binary
// output is consumed only by the hidden test tab's local fixture process.
#include "continuous-89-12.cpp"
#include <io.h>
#include <fcntl.h>

static Sample refinement(int n,unsigned seed){
    require(n>=25&&n<=60000,"partial size");
    const int cols=n<3000?std::min(100,((n-6)/4)*4):201;
    const int heightLimit=std::min(40,2*(n-6)/cols);
    const int rows=cols%4?heightLimit-heightLimit%4:heightLimit;
    const int tiles=rows*cols,budget=8*(n-6)-2*tiles;
    const int take=(budget+69)/70;
    require(tiles%4==0&&take>0&&take<=tiles&&budget/take>=16,"partial budget");
    Spread changes(tiles,take,seed),length(take,budget,seed+1);
    Writer bits;
    for(int i=0;i<tiles;i++){
        seed=1664525u*seed+1013904223u;
        if(!changes.next()){
            // A copy with no valid source is ignored by the reference path.
            bits.put(2,(seed>>29)?2:0);continue;
        }
        const int b=length.next(),units=(seed>>30)==0?std::min(2,(b-16)/3):0;
        const int last=b-16-3*units;
        require(last>=0&&last<64,"last");
        bits.put(2,1);bits.put(6,last);
        for(int j=0;j<last;j+=24)bits.put(std::min(24,last-j),0);
        for(int j=0;j<2;j++){
            bits.put(1,0);
            if(j<units)bits.put(3,(seed>>(20+j))&1);
            bits.put(4,10);
        }
    }
    bits.put(24,0x6d7673);bits.finish();
    Sample s{};s.area={0,0,cols*8,rows*8};s.body={1,14,19};
    s.body.insert(s.body.end(),bits.data.begin(),bits.data.end());
    require(int(s.body.size())==n,"size");
    return s;
}
static Sample build(int i,int kind,int n,Layout l,Totals& totals){
    auto s=kind==2?refinement(n,89531+i):l.cols?generate(n,l,89531+i,totals):makeBody(kind,n,89531+i);
    // Every refinement below 64 now uses the one-bit unchanged residual.
    if(kind!=2){s.body[1]=64;s.body[2]=64;}
    return s;
}
#ifndef MVS_PHASE_REPLAY
#include "residual-89-19.hpp"
static void word(int x){std::cout.write(reinterpret_cast<const char*>(&x),4);}
int main(int argc,char** argv){
    int i=0;
    try{
        const auto option=argc==2?std::string_view(argv[1]):std::string_view{};
        const bool wide=option=="--wide"||option=="--split";
        const bool dense=option=="--dense";
        const bool measured=wide||dense||option=="--measured"||option=="--emit-19";
        const bool emit=option=="--emit"||option=="--emit-19";
        const bool reuse=argc==2&&std::string_view(argv[1])=="--prefix";
        const bool rapid=measured||reuse||(argc==2&&std::string_view(argv[1])=="--rapid");
        const bool stages=rapid||(argc==2&&std::string_view(argv[1])=="--stages");
        require(emit||stages||(argc==2&&std::string_view(argv[1])=="--check"),"mode");
        if(emit)_setmode(_fileno(stdout),_O_BINARY);
        int count=0;
        require((std::cin>>count)&&count==900,"count");
        Totals totals;
        std::unique_ptr<Arm> a,b;
        if(emit&&measured)a=std::make_unique<Arm>(3);
        if(!emit){
            a=std::make_unique<Arm>(3);b=std::make_unique<Arm>(3);
            b->d.fastPartial=true;
            if(stages){a->d.fastPartial=true;b->d.fastStages(true);}
            if(rapid){a->d.fastStages(true);b->d.rapidMode(true);}
            if(reuse){a->d.rapidMode(true);b->d.trackPrefixes();}
            if(measured){a->d.rapidMode(true);b->d.groupedResiduals=true;}
            if(dense){a->d.groupedResiduals=true;b->d.denseCodes=true;}
            if(wide){
                a->d.groupedResiduals=true;
                b->d.wideCodes=true;
                b->team.splitBatches(option=="--split");
            }
        }
        for(i=0;i<=count;i++){
            int kind=0,n=268460;Layout l{};
            if(i)require((std::cin>>kind>>n>>l.cols>>l.rows>>l.copies>>l.groups>>l.fresh>>l.dir)
                &&kind>=0&&kind<=2&&(!kind||!l.cols),"input");
            int take=0;
            if(measured&&i)require((std::cin>>take)&&((kind==2&&take>0)||(kind!=2&&!take)),"tile count");
            auto s=take?variedRefinement(n,take,89531+i,a->d):build(i,kind,n,l,totals);
            if(emit){
                // Only full updates replace the predictors in this corpus.
                if(measured&&kind!=2)a->d.decode(s.area,s.body);
                word(s.area.w);word(s.area.h);word(n);
                std::cout.write(reinterpret_cast<const char*>(s.body.data()),n);
                require(s.area.x==0&&s.area.y==0&&std::cout.good(),"output");
            }else{
                Rect x,y;long long t0,t1;
                const auto before=b->d.writes();
                if(i%2){t0=timed(a->d,s,x);t1=timed(b->d,s,y);}
                else{t1=timed(b->d,s,y);t0=timed(a->d,s,x);}
                require(x==y,"damage");
                if(take)require(b->d.writes()-before==unsigned(take),"refined count");
                same(a->d,b->d,s.area);
                if(i%75==0)compareState(a->d,b->d);
                if(i){
                    std::cout<<i<<" "<<kind<<" "<<n<<" "<<t0<<" "<<t1;
                    if(measured)std::cout<<" "<<take;
                    std::cout<<"\n";
                }
            }
        }
        require((std::cin>>std::ws).eof(),"trailing input");
        if(reuse)require(b->d.prefixHits()>0,"no prefix hits");
    }catch(const std::exception& e){
        std::cerr<<"input "<<i<<" "<<e.what()<<std::endl;
        return 1;
    }
}
#endif
