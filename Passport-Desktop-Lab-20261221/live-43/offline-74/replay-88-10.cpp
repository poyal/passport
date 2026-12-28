// Headless in-memory test. Build the measurements separately from the counters.
#define MVS_STATE_CHECK
#ifdef MVS_PATH_COUNTS
// Extra counters exist only in the offline diagnostic executable.
#define MVS_DETAIL_COUNTS
#endif
#include "generator-88-10.hpp"
#include <chrono>
#include <string_view>
using namespace synthetic;
using Clock=std::chrono::steady_clock;
static Rect apply(Decoder& d,const Sample& s){
    return s.kind==4?d.importBGRA(s.area,s.body):d.decode(s.area,s.body);
}
static unsigned threads(){return std::min(3u,TileTeam::defaultThreads());}
struct Arm {
    TileTeam team{threads(),512,6};
    Decoder decoder;
    explicit Arm(int mode):decoder(width,height,&team,mode&1,mode&2,mode&4,mode&8,
        mode&32?PartialCopies::Ordered:mode&16?PartialCopies::Disjoint:PartialCopies::Immediate){}
};
static unsigned current=0;
#ifndef MVS_PATH_COUNTS
static void testChroma(){
    int truncated=0;
    unsigned seed=8810;
    for(unsigned i=0;i<65536;i++){
        std::array<byte,80> data{};
        for(auto& v:data){seed=1664525u*seed+1013904223u;v=byte(seed>>24);}
        data[0]=byte(i>>8);data[1]=byte(i);
        for(int j=0;j<3;j++){
            const std::size_t length=j==0?1:j==1?2:data.size();
            const int limit=j==2?int(i%65):64;
            auto read=[&](bool fast,Tile& tile){
                Bits reader(Bytes(data.data(),length));
                try{
                    if(fast)reader.chroma<true>(tile.data(),limit);
                    else reader.chroma(tile.data(),limit);
                    return reader.get(j==2?16:1);
                }catch(const std::runtime_error&){return -1;}
            };
            Tile a{},b{};
            const int slow=read(false,a),fast=read(true,b);
            require(slow==fast&&a==b,"chroma decoding");
            truncated+=slow<0;
        }
    }
    require(truncated>0,"short input");
    std::cout<<"symbols=196608 rejected="<<truncated<<std::endl;
}
static void cursors(Decoder& reference,Decoder& d){
    require(reference.writes()==d.writes()&&reference.lastWrite()==d.lastWrite()&&
        reference.lastRead()==d.lastRead(),"cache state");
}
static void compare(Decoder& reference,Decoder& d,Rect box){
    const auto a=reference.frame(),b=d.frame();
    require(a.size()==4*width*height&&b.size()==a.size(),"unexpected comparison size");
    // Check the entire input rectangle even if the decoder reports no damage.
    for(int j=box.y;j<box.y+box.h;j++){
        const int offset=4*(j*width+box.x);
        require(std::memcmp(&a[offset],&b[offset],4*box.w)==0,"different pixels");
    }
    cursors(reference,d);
}
static void state(Decoder& a,Decoder& b){
    require(a.entries()==b.entries(),"cache");
    const auto& x=a.descriptors();const auto& y=b.descriptors();
    require(x.size()==y.size(),"descriptor count");
    for(std::size_t j=0;j<x.size();j++){
        const auto& l=x[j];const auto& r=y[j];
        require(l.generation==r.generation&&l.source==r.source&&l.sx==r.sx&&l.sy==r.sy&&
            l.cb==r.cb&&l.cr==r.cr&&l.valid==r.valid&&l.threshold==r.threshold&&l.y==r.y,"descriptor");
    }
    cursors(a,b);
    const auto left=a.frame(),right=b.frame();
    require(std::equal(left.begin(),left.end(),right.begin(),right.end()),"different frame");
}
#else
static void inspect(const std::vector<Sample>& seq,bool batch=false,bool matrix=false){
    // Use the same decoder as live mode 4. Report only aggregate counts.
    Arm arm((batch?12:4)|(matrix?3:0));
    struct Total {DetailCounts detail;Cost timers;long long elapsed=0;int inputs=0;};
    Total totals[5]{};
    for(const auto& s:seq){
        ++current;
        auto& t=totals[s.kind];
        paths={};
        details=t.detail;cost=t.timers;
        auto start=Clock::now();
        apply(arm.decoder,s);
        t.elapsed+=Cost::elapsed(start);
        if(matrix)require(paths.full==s.tiles&&paths.parsed==s.parsed&&paths.dc==s.dc&&paths.units==s.hits&&
            paths.blocks==s.blocks&&paths.partial==s.partial&&paths.skipped==s.skip&&paths.refined==s.refined&&
            paths.narrow==s.narrow,"matrix path counts");
        t.detail=details;t.timers=cost;++t.inputs;
    }
    for(int kind:{0,2}){
        const auto& [x,timer,elapsed,count]=totals[kind];
        std::cout<<"detail=["<<kind<<","<<count<<","<<elapsed<<","<<x.copies<<","<<x.copyFinishNs
            <<","<<x.inlineFlushes<<","<<x.inlineNs<<","<<timer.space<<","<<timer.join
            <<","<<x.symbols<<","<<x.hits<<","<<x.endings<<","<<x.shortBits<<","<<x.longBits;
        if(matrix)std::cout<<","<<x.deferred<<","<<x.copyDrains<<","<<x.peak
            <<","<<x.copyInlineFlushes<<","<<x.copyInlineNs<<","<<x.copyJoinNs;
        std::cout<<"]"<<std::endl;
    }
}
static void counters(const std::vector<Sample>& seq){
    Arm arm(3);
    for(const auto& s:seq){
        ++current;paths={};cost={};
        apply(arm.decoder,s);
        require(paths.full==s.tiles&&paths.parsed==s.parsed&&paths.dc==s.dc&&paths.units==s.hits&&
            paths.blocks==s.blocks&&paths.partial==s.partial&&paths.skipped==s.skip&&paths.refined==s.refined&&
            paths.narrow==s.narrow,"path counts");
    }
    std::cout<<"counts="<<current<<std::endl;
}
#endif
#ifndef MVS_PATH_COUNTS
static void check(const std::vector<Sample>& seq){
    testChroma();
    Decoder reference(width,height);
    std::vector<std::unique_ptr<Arm>> arms;
    for(int mode=0;mode<=4;mode++)arms.push_back(std::make_unique<Arm>(mode));
    for(const auto& s:seq){
        ++current;
        const auto box=apply(reference,s);
        for(auto& arm:arms){
            auto& d=arm->decoder;
            require(apply(d,s)==box,"damage");
            compare(reference,d,s.area);
            if(current%256==0||current==seq.size())state(reference,d);
        }
    }
    std::cout<<"checked="<<current<<" arms="<<arms.size()<<std::endl;
}
static void timing(const std::vector<Sample>& seq,int mode){
    Arm arm(mode);
    std::vector<long long> elapsed(seq.size());
    current=0;
    for(const auto& s:seq){
        auto t=Clock::now();
        apply(arm.decoder,s);
        elapsed[current++]=std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now()-t).count();
    }
    std::cout<<"run=["<<mode;
    for(auto ns:elapsed)std::cout<<","<<ns;
    std::cout<<"]"<<std::endl;
}
#include "batch-88-12.hpp"
#include "partial-88-14.hpp"
#endif
#include "dense-88-13.hpp"
#include "check-88-15.hpp"
#include "replay-88-15.hpp"
int main(int argc,char** argv){
    try{
        require(argc==3,"mode seed");
        const auto seed=unsigned(std::stoul(argv[2]));
        const std::string_view cmd=argv[1];
        if(cmd.size()==3&&(cmd[0]=='p'||cmd[0]=='q')&&cmd[1]>='0'&&cmd[1]<='3'&&(cmd[2]=='a'||cmd[2]=='b'))
            return partial15Run(cmd[1]-'0',seed,cmd[2]=='b',cmd[0]=='p'?16:32);
#ifndef MVS_PATH_COUNTS
        if(cmd=="partialSources")return partialSources();
        if(cmd=="partialEdges"){edge15(16);edge15(32);barrier15();return 0;}
#endif
        if(cmd=="denseLeft"||cmd=="denseUp")return dense(cmd=="denseUp",seed);
        const bool matrix=cmd.size()>2&&cmd[0]=='m'&&cmd[1]>='0'&&cmd[1]<='5';
        const int cell=matrix?cmd[1]-'0':0;
        Generator generator=matrix?Generator(seed,cell/2,cell%2!=0):Generator(seed);
        std::vector<Sample> seq(2141);
        for(auto& s:seq){
            ++current;
            require(bool(std::cin>>s.kind>>s.tiles>>s.parsed>>s.dc>>s.hits>>s.blocks
                >>s.partial>>s.skip>>s.refined>>s.narrow>>s.bytes),"input");
            require((current==1&&s.kind==4)||(current==2&&s.kind==3)||(current>=3&&s.kind>=0&&s.kind<=2),"sequence");
            generator.generate(s);
        }
        std::cin>>std::ws;require(std::cin.eof(),"trailing records");
        std::cout<<"seed="<<seed<<" threads="<<threads()<<std::endl;
        current=0;
#ifdef MVS_PATH_COUNTS
        if(matrix&&cmd.substr(2)=="detail"){
            inspect(seq,false,true);
            current=0;
            inspect(seq,true,true);
        }else if(cmd=="detail")inspect(seq);
        else{require(cmd=="counts","diagnostic build");counters(seq);}
#else
        if(matrix&&(cmd.substr(2)=="test"||cmd.substr(2)=="confirm")){
            matrixCheck(seq,cell,seed);
            const bool reverse=(cell%2!=0)!=(cmd.substr(2)=="confirm");
            for(int mode:{0,8,8,0})matrixTiming(seq,reverse?8-mode:mode);
        }else if(cmd=="check")check(seq);
        else{
            require(cmd.size()>=1&&cmd.size()<=32&&cmd.find_first_not_of("01234")==std::string_view::npos,"mode");
            {Arm warm(0);for(int i=0;i<128;i++)apply(warm.decoder,seq[i]);}
            for(char mode:cmd)timing(seq,mode-'0');
        }
#endif
    }catch(const std::exception& e){std::cerr<<"serial="<<current<<" "<<e.what()<<"\n";return 2;}
}
