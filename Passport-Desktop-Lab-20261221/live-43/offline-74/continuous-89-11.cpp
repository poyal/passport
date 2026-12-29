// Offline MVS replay. Only counts and byte lengths cross stdin. One generated
// body at a time. Keep the frame and all predictor state for an entire run.
#define MVS_STATE_CHECK
#include "generator-88-10.hpp"
#include <chrono>
#include <string_view>
using namespace synthetic;
using Clock=std::chrono::steady_clock;

static Sample makeBody(int kind,int bytes,unsigned seed){
    require(kind>=0&&kind<=2&&bytes>=25&&bytes<=300000,"body bounds");
    Sample s{};
    const bool partial=kind==2,small=kind==1,shortBody=bytes<80;
    const int cols=shortBody?4:small?16:bytes<3000?64:640;
    int rows=partial?277*(bytes-6)/(100*cols):
        (shortBody?2*(bytes-11):4*bytes)/cols;
    rows=std::clamp(rows,1,small?255:360);
    if(!partial&&!small)rows=std::max(rows,(4096+cols-1)/cols);
    const int tiles=cols*rows;
    // Below 1024 bytes a full-sized rectangle can need a solid suffix.
    // Keep these rectangles below all partial refinements in this corpus.
    const int coded=std::min(tiles,4*bytes);
    const bool solid=!partial&&coded<tiles;
    s.area={0,solid?height-rows*8:0,cols*8,rows*8};
    require(partial||(tiles<4096)==small,"area class");
    require((!solid||s.area.y>=2304)&&(!partial||s.area.h<=2304),"reference area");
    Writer out;
    if(partial){
        const int changed=bytes-6-tiles/4;
        require(tiles%4==0&&changed>0&&changed<=tiles,"refinement budget");
        s.body={1,0,0};
        int emitted=0;
        for(int i=0;i<tiles;i++){
            if(std::int64_t(i)*changed<std::int64_t(emitted)*tiles)out.put(2,0);
            else{out.put(10,256);++emitted;}
        }
        require(emitted==changed,"refinement count");
        out.put(24,0x6d7673);
    }else{
        Writer tags;
        tags.put(1,0);tags.run(5,coded);tags.run(0,tiles-coded);
        tags.put(8,109);tags.finish();
        s.body={0,15,25,0,0,byte(6+tags.data.size())};
        s.body.insert(s.body.end(),tags.data.begin(),tags.data.end());
        // The base tile costs one bit. Spend the rest on new coefficients.
        const int symbols=((bytes-int(s.body.size())-1)*8-coded)/3;
        const int fresh=symbols/6;
        require(fresh>0&&fresh<coded,"coefficient budget");
        int emitted=0,ac=symbols-5*fresh;
        for(int i=0;i<coded;i++){
            if(std::int64_t(i)*fresh<std::int64_t(emitted)*coded){out.put(1,1);continue;}
            out.put(3,0);
            for(int j=0;j<3;j++)out.put(3,2+(emitted&1));
            const int count=std::min(ac,emitted+1==fresh?ac:2*(emitted&1));
            require(count<15,"coefficient range");
            for(int j=0;j<count;j++){
                seed=1664525u*seed+1013904223u;
                out.put(3,2+((seed>>24)&1));
            }
            ac-=count;
            out.put(4,2);++emitted;
        }
        require(emitted==fresh&&ac==0,"full count");
        out.put(8,109);
    }
    out.finish();
    s.body.insert(s.body.end(),out.data.begin(),out.data.end());
    require(int(s.body.size())==bytes,"byte mismatch");
    return s;
}
static void compareState(const Decoder& a,const Decoder& b){
    require(a.entries()==b.entries(),"cache");
    const auto& x=a.descriptors();const auto& y=b.descriptors();
    require(x.size()==y.size(),"reference count");
    for(std::size_t i=0;i<x.size();++i){
        const auto& l=x[i];const auto& r=y[i];
        require(l.generation==r.generation&&l.source==r.source&&l.sx==r.sx&&l.sy==r.sy&&
            l.cb==r.cb&&l.cr==r.cr&&l.valid==r.valid&&l.threshold==r.threshold&&l.y==r.y,"reference state");
    }
    const auto left=a.frame(),right=b.frame();
    require(std::equal(left.begin(),left.end(),right.begin(),right.end()),"frame");
}
#ifndef MVS_RUN_REPLAY
int main(int argc,char** argv){
    int run=0,i=0;
    try{
        const bool check=argc==2&&std::string_view(argv[1])=="--check";
        require(argc==1||check,"mode");
        for(run=1;run<=4;run++){
            int count=0;
            require((std::cin>>count)&&count>=75&&count<=4096,"count");
            TileTeam team{std::min(3u,TileTeam::defaultThreads()),512,6};
            Decoder d(width,height,&team,false,false,false,false,PartialCopies::Ordered);
            std::unique_ptr<Decoder> reference;
            if(check)reference=std::make_unique<Decoder>(width,height);
            int marks=0;
            for(i=0;i<=count;++i){
                int kind=0,size=268460,mark=0;
                if(i)require((std::cin>>kind>>size>>mark)&&(mark==0||mark==1),"metadata");
                auto s=makeBody(kind,size,89531+i);
                const auto start=Clock::now();
                const auto damage=d.decode(s.area,s.body);
                const auto ns=std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now()-start).count();
                if(check){
                    require(reference->decode(s.area,s.body)==damage,"damage");
                    require(d.writes()==reference->writes()&&d.lastWrite()==reference->lastWrite()&&
                        d.lastRead()==reference->lastRead(),"cursors");
                    if(mark||!i)compareState(d,*reference);
                }
                if(i)std::cout<<run<<" "<<i<<" "<<s.body.size()<<" "<<s.area.w*s.area.h<<" "<<(check?0:ns)<<"\n";
                marks+=mark;
                if(i==count)require(mark&&marks==12,"markers");
            }
            std::cout.flush();
            std::cerr<<"completed "<<run<<" "<<count<<" "<<marks<<std::endl;
        }
        require((std::cin>>std::ws).eof(),"trailing input");
    }catch(const std::exception& e){
        std::cerr<<"run "<<run<<" input "<<i<<" "<<e.what()<<std::endl;
        return 1;
    }
}
#endif
