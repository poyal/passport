// Offline only. Generate full updates from counts with the exact body length.
// Never use real screen pixels or change the live receiver.
#define MVS_RUN_REPLAY
#include "continuous-89-11.cpp"
struct Layout{int cols,rows,copies,groups,fresh,dir;};
struct Totals{
    long long tiles=0,fresh=0,repeats=0,copies=0,ac=0,left=0,up=0,groups=0;
};
static Sample generate(int bytes,Layout a,unsigned seed,Totals& totals,bool varied=false){
    require(bytes>=25&&bytes<=300000&&a.cols>=1&&a.cols<=640&&a.rows>=1&&a.rows<=360,"geometry");
    const int tiles=a.cols*a.rows,coded=tiles-a.copies;
    require(tiles>=4096&&a.copies>0&&coded>0&&a.groups>0&&a.groups<=std::min(a.copies,coded)
        &&a.fresh>0&&a.fresh<=coded&&a.dir>=0&&a.dir<=2,"counts");
    Writer tags,bits;tags.put(1,0);
    Spread draw(a.groups,coded,seed),copy(a.groups,a.copies,seed+1);
    int at=0;
    for(int j=0;j<a.groups;j++){
        const int num=draw.next(),c=copy.next();
        tags.run(5,num);at+=num;
        const bool above=a.dir==2||(a.dir==0&&(j+seed)%2);
        const int left=above?std::min(c,std::max(0,a.cols-at)):c;
        tags.run(1,left);tags.run(2,c-left);
        at+=c;totals.left+=left;totals.up+=c-left;
    }
    require(at==tiles,"coverage");
    tags.put(8,109);tags.finish();
    const int offset=6+int(tags.data.size()),budget=(bytes-offset-1)*8-coded;
    require(budget>=9,"coefficient budget");
    const int fresh=std::min(a.fresh,budget/9);
    const int ac=(budget-9*fresh)/3;
    require(fresh>=1&&ac<=60*fresh,"AC budget");
    Spread extras(fresh,ac,seed+3);
    int emitted=0;
    for(int i=0;i<coded;i++){
        if(std::int64_t(i)*fresh<std::int64_t(emitted)*coded){bits.put(1,1);continue;}
        bits.put(3,2);bits.put(3,2|((emitted/7)&1));
        const int len=extras.next();
        for(int j=0;j<len;j++){
            seed=1664525u*seed+1013904223u;
            // A signed AC symbol with unary length one occupies six bits
            // before and after the near-DC boundary. Replace two short slots.
            if(varied&&j+1<len&&(seed>>28)<8){bits.put(6,48|((seed>>22)&7));++j;}
            else bits.put(3,(seed>>28)<3?0:2|((seed>>24)&1));
        }
        bits.put(4,2);++emitted;
    }
    bits.put(8,109);bits.finish();
    Sample s{};s.area={0,0,a.cols*8,a.rows*8};
    s.body={0,64,64,byte(offset>>16),byte(offset>>8),byte(offset)};
    s.body.insert(s.body.end(),tags.data.begin(),tags.data.end());
    s.body.insert(s.body.end(),bits.data.begin(),bits.data.end());
    require(int(s.body.size())==bytes&&emitted==fresh,"encoded size");
    totals.tiles+=tiles;totals.copies+=a.copies;totals.fresh+=fresh;
    totals.groups+=a.groups;totals.ac+=ac;totals.repeats+=coded-fresh;
    return s;
}
struct Arm{
    TileTeam team{std::min(3u,TileTeam::defaultThreads()),512,6};
    Decoder d{width,height,&team,false,false,false,false,PartialCopies::Ordered};
    explicit Arm(int m){d.runMode=m;}
};
static void same(const Decoder& a,const Decoder& b,Rect area){
    require(a.writes()==b.writes()&&a.lastRead()==b.lastRead()&&a.lastWrite()==b.lastWrite(),"cache position");
    auto l=a.frame(),r=b.frame();
    for(int y=area.y;y<area.y+area.h;y++){
        const int start=4*(width*y+area.x);
        require(!std::memcmp(l.data()+start,r.data()+start,4*area.w),"pixels");
    }
}
static long long timed(Decoder& d,const Sample& s,Rect& damage){
    const auto t=Clock::now();damage=d.decode(s.area,s.body);
    return std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now()-t).count();
}
#ifndef MVS_TAB_REPLAY
static void edges();
int main(int argc,char** argv){
    int run=0,i=0;
    try{
        if(argc==2&&std::string_view(argv[1])=="--edges"){edges();return 0;}
        require(argc==1,"mode");
        int cases=0;require((std::cin>>cases)&&cases>0&&cases<=16,"cases");
        for(run=1;run<=cases;run++){
            int count,mode,order,varied;
            require((std::cin>>count>>mode>>order>>varied)&&count>0&&count<=4096&&mode>=1&&mode<=3&&order>=0&&order<=1
                &&(varied==0||varied==1),"case");
            Arm a(0),b(mode);Totals totals;
            int marks=0;
            std::cout<<"{\"ns\":[";
            for(i=0;i<=count;i++){
                int kind=0,bytes=268460,mark=0;Layout l{};
                if(i)require((std::cin>>kind>>bytes>>mark>>l.cols>>l.rows>>l.copies>>l.groups>>l.fresh>>l.dir)
                    &&kind>=0&&kind<=2&&(!kind||!l.cols)&&(mark==0||mark==1),"input");
                auto s=l.cols?generate(bytes,l,89531+i,totals,varied!=0):makeBody(kind,bytes,89531+i);
                Rect x,y;long long before,after;
                if((i+order)%2){before=timed(a.d,s,x);after=timed(b.d,s,y);}
                else{after=timed(b.d,s,y);before=timed(a.d,s,x);}
                require(x==y,"damage");
                same(a.d,b.d,s.area);
                if(mark||!i)compareState(a.d,b.d);
                if(i)std::cout<<(i==1?"":",")<<"["<<before<<","<<after<<"]";
                marks+=mark;
            }
            std::cout<<"],\"marks\":"<<marks<<",\"counts\":["<<totals.tiles<<","<<totals.fresh<<","<<totals.repeats
                <<","<<totals.left<<","<<totals.up<<","<<totals.ac<<","<<totals.groups<<"],\"spans\":["
                <<b.d.joined<<","<<b.d.horizontal<<","<<b.d.vertical<<"]}"<<std::endl;
        }
        require((std::cin>>std::ws).eof(),"trailing input");
    }catch(const std::exception& e){
        std::cerr<<"run "<<run<<" input "<<i<<" "<<e.what()<<std::endl;
        return 1;
    }
}
// Row crossings, clipped right/bottom tiles and all 64 grid alignments.
static void edges(){
    Arm a(2),b(3);Decoder serial(width,height);
    auto check=[&](const Sample& s,bool state){
        const auto r=serial.decode(s.area,s.body);
        require(a.d.decode(s.area,s.body)==r&&b.d.decode(s.area,s.body)==r,"edge damage");
        same(serial,a.d,s.area);same(serial,b.d,s.area);
        if(state){compareState(serial,a.d);compareState(serial,b.d);}
    };
    check(makeBody(0,268460,99),true);
    Totals totals;
    for(int i=0;i<64;i++){
        auto s=generate(13107,{71,69,2090,129,2500,i%3},124+i,totals);
        int dx=i%8,dy=i/8;
        s.area={dx,dy,568-dx,552-dy};
        check(s,false);
        s.area={width-568+dx,height-552+dy,568-dx,552-dy};
        check(s,i%8==7);
    }
    // Exercise several capacity flushes in one update, then refine the result.
    check(generate(180000,{503,215,53700,5300,27500,2},923,totals,true),true);
    check(makeBody(2,52100,108),true);
    require(b.d.joined&&b.d.horizontal&&b.d.vertical,"span coverage");
    std::cout<<"edges=130 checkpoints=11 joined="<<b.d.joined<<" horizontal="<<b.d.horizontal
        <<" vertical="<<b.d.vertical<<std::endl;
}
#endif
