#ifdef _WIN32
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <psapi.h>
#endif
#include "latest.hpp"
#include "compact.hpp"
#include <atomic>
#include <fstream>
#include <iostream>

using namespace latest;
using Buffer=std::vector<byte>;
struct Usage{long long bytes,handles;};
Usage usage(){
#ifdef _WIN32
    PROCESS_MEMORY_COUNTERS_EX m{};
    DWORD handles=0;
    require(K32GetProcessMemoryInfo(GetCurrentProcess(),reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&m),sizeof(m))
        &&GetProcessHandleCount(GetCurrentProcess(),&handles),"process stats");
    return {static_cast<long long>(m.PrivateUsage),handles};
#else
    return {0,0};
#endif
}
struct Fixture {
    int w,h;
    Buffer data[3],patch,band;
    const Buffer above{0,15,25,0,0,8,0x23,0x68,0x6d};
    std::vector<Input> frames[12];
    std::vector<Buffer> expected;
    Fixture(const char* file,bool half){
        std::ifstream source(file,std::ios::binary);
        auto word=[&](){U32 n=0;require(bool(source.read(reinterpret_cast<char*>(&n),4)),"word");return n;};
        w=int(word());h=int(word());
        require((w==1280||w==5120)&&h==w*9/16,"fixture");
        for(auto& buf:data){
            U32 length=word();require(length&&length<=32*1024*1024,"size");
            buf.resize(length);require(bool(source.read(reinterpret_cast<char*>(buf.data()),length)),"body");
        }
        const Rect whole{0,0,w,h};
        patch.resize(7*7*4);
        for(unsigned i=0;i<patch.size();i++)patch[i]=byte(7*i);
        const int bandHeight=w==1280?24:96;
        band.resize(w*bandHeight*4,51);
        const Input base{whole,false,data[0]},refine{whole,false,data[1]},mixed{whole,false,data[2]};
        const Input corner{{1,1,7,7},true,patch},edge{{w-7,h-7,7,7},true,patch};
        const Input motion{{0,8,8,8},false,above},strip{{0,33,w,bandHeight},true,band};
        frames[0]={base};frames[1]={refine};frames[2]={corner};frames[3]={motion};
        frames[4]={motion};frames[5]={strip,edge};frames[6]={mixed};frames[7]={mixed};
        frames[8]={edge,corner,motion};frames[9]={strip};frames[10]={base};frames[11]={refine};
        // An independent, synchronous decoder publishes every rectangle.
        Decoder oracle(w,h);
        for(auto& frame:frames){
            for(auto& u:frame){
                if(u.raw)oracle.importBGRA(u.area,u.data);
                else oracle.decode(u.area,u.data);
            }
            auto& buf=expected.emplace_back(w*h*(half?1:4));
            oracle.publish(whole,buf,half);
            for(std::size_t i=0;i<buf.size();i+=4)std::swap(buf[i],buf[i+2]);
        }
    }
};
void apply(const Output& out,Buffer& screen,int w,int h){
    require(out.boxes.size()<=512&&out.bytes.size()<=screen.size(),"output size");
    std::size_t pos=0;
    for(auto r:out.boxes){
        require(r.x>=0&&r.y>=0&&r.w&&r.h&&r.x+r.w<=w&&r.y+r.h<=h,"output bounds");
        for(int j=0;j<r.h;j++){
            require(pos+4*r.w<=out.bytes.size(),"partial patch");
            std::memcpy(screen.data()+4*((j+r.y)*w+r.x),out.bytes.data()+pos,4*r.w);
            pos+=4*r.w;
        }
    }
    require(pos==out.bytes.size(),"padding");
}
void negative(){
    Latest core(16,16,true);
    Buffer raw(256,50),invalid{3};
    bool rejected=false;
    try{core.submit(std::array<Input,2>{{{{0,0,8,8},true,raw},{{1,2,8,8},false,invalid}}});}
    catch(const std::exception&){rejected=true;}
    bool exposed=false;
    core.serve([&](const Output&){exposed=true;});
    require(rejected&&!exposed&&core.counters().frames==0,"transaction failure");
}
void run(Fixture& source,bool reduced,int seconds){
    const int div=reduced?2:1;
    Latest core(source.w,source.h,reduced);
    Buffer screen(source.expected[0].size());
    std::atomic<U32> shown=0;
    std::atomic<bool> failed=false;
    std::atomic<bool> hold=false;
    std::atomic<bool> started=false;
    std::thread consumer([&](){
        try{
            core.serve([&](const Output& image){
                require(image.serial>shown,"order");
                if(image.serial==1){
                    started=true;
                    while(hold)std::this_thread::sleep_for(Ms(1));
                }
                apply(image,screen,source.w/div,source.h/div);
                require(screen==source.expected[(image.serial-1)%12],"pixel mismatch");
                if(image.serial%120==50)std::this_thread::sleep_for(Ms(75));
                shown=image.serial;
            });
        }catch(...){failed=true;core.stop();}
    });
    auto until=[&](auto done){
        auto limit=Clock::now()+Ms(15000);
        while(!done()){
            require(!failed&&Clock::now()<limit,"consumer timeout");
            std::this_thread::sleep_for(Ms(1));
        }
    };
    auto finish=[&](){hold=false;core.stop();consumer.join();};
    U32 n=0,hidden=0;
    auto submit=[&](){core.submit(source.frames[n%12]);++n;};
    auto draw=[&](){core.request();until([&](){return shown==n;});};
    try{
        // Block the first present while decoding the remaining eleven messages.
        // Resume with one credit and verify the latest reference-dependent image.
        hold=true;submit();core.request();until([&](){return started.load();});
        for(int i=1;i<12;i++)submit();
        hold=false;until([&](){return shown==1;});draw();
        require(core.counters().merged==10&&core.counters().concurrent==11,"parallel");
        for(int i=0;i<24;i++){submit();draw();}
        until([&](){auto c=core.counters();return c.draws+c.unchanged+c.merged==n;});
        auto warm=core.counters();
        require(warm.unchanged>=4&&warm.fast&&warm.medium&&warm.large,"cadence");
        Usage first=usage();long long peak=first.bytes;
        auto begin=Clock::now();
        const U32 total=seconds?seconds*30:120;
        bool credit=false;
        U32 target=0;
        const auto base=n;
        for(U32 i=0;i<total;i++){
            if(seconds)std::this_thread::sleep_until(begin+std::chrono::microseconds((i+1)*1000000ull/30));
            submit();
            if(credit&&shown>=target)credit=false;
            // The inactive tab receives all frames but requests no image.
            if(i%120>=60&&i%120<72)++hidden;
            else if(!credit&&shown<n){core.request();credit=true;target=n;}
            if(i%120==119){
                if(credit)until([&](){return shown>=target;});
                credit=false;
                if(shown!=n)draw();
                peak=std::max(peak,usage().bytes);
            }
            if(seconds&&(i+1)%9000==0)std::cerr<<"minutes="<<(i+1)/1800<<" frames="<<n-base<<" visible="<<shown-base<<" peak="<<peak<<"\n";
        }
        if(credit)until([&](){return shown>=target;});
        if(shown!=n)draw();
        auto end=Clock::now();
        Usage last=usage();
        finish();
        auto count=core.counters();
        require(!failed&&shown==n&&count.frames==n&&count.unchanged+count.draws+count.merged==n,"final");
        require(last.bytes-first.bytes<32*1024*1024&&last.handles-first.handles<=2,"resource growth");
        std::cout<<"{\"width\":"<<source.w<<",\"half\":"<<int(reduced)<<",\"seconds\":"<<seconds
            <<",\"elapsedMs\":"<<std::chrono::duration_cast<Ms>(end-begin).count()<<",\"warmup\":"<<base
            <<",\"frames\":"<<n-base<<",\"lastSerial\":"<<shown<<",\"hidden\":"<<hidden
            <<",\"draws\":"<<count.draws-warm.draws<<",\"unchanged\":"<<count.unchanged-warm.unchanged
            <<",\"merged\":"<<count.merged-warm.merged<<",\"overlap\":"<<count.concurrent
            <<",\"rectangles\":"<<count.rectangles-warm.rectangles<<",\"bytes\":"<<count.bytes-warm.bytes
            <<",\"snapshotBytes\":"<<count.snapshotBytes-warm.snapshotBytes<<",\"peakBytes\":"<<peak
            <<",\"growthBytes\":"<<last.bytes-first.bytes<<",\"handleDelta\":"<<last.handles-first.handles<<"}\n";
    }catch(...){if(consumer.joinable())finish();throw;}
}
static void testOpaque(){
    OpaqueRgb rgb;
    constexpr unsigned count=1u<<18;
    Buffer src(4*count+8192);
    for(unsigned chunk=0;chunk<64;chunk++){
        const unsigned prefix=chunk%2?8192:0;
        for(unsigned i=0;i<prefix;i++)src[i]=byte(i);
        for(unsigned i=0;i<count;i++){
            const unsigned value=i+count*chunk;
            auto p=&src[prefix+4*i];
            p[0]=byte(value);p[1]=byte(value>>8);p[2]=byte(value>>16);p[3]=255;
        }
        Bytes view{src.data(),prefix+4*count};
        require(rgb.pack(view,prefix)&&view.size()==prefix+3*count,"opaque size");
        require(!std::memcmp(view.data(),src.data(),prefix),"opaque mask");
        for(unsigned i=0;i<count;i++){
            const auto p=view.data()+prefix+3*i;
            require((unsigned(p[0])|(unsigned(p[1])<<8)|(unsigned(p[2])<<16))==i+count*chunk,"opaque color");
        }
    }
    unsigned cases=0;
    for(unsigned pos:{3u,7u,11u,15u,524287u,4*count-1}){
        for(unsigned a:{0u,127u,254u}){
            auto& alpha=src[8192+pos];
            alpha=byte(a);Bytes view=src;
            require(!rgb.pack(view,8192)&&view.data()==src.data()&&view.size()==src.size()&&
                view[8192+pos]==a,"nonopaque fallback");
            alpha=255;cases++;
        }
    }
    Bytes small{src.data(),1048560},odd{src.data(),1048577};
    require(!rgb.pack(small,0)&&!rgb.pack(odd,0),"opaque boundary");
    std::cout<<"packedColors="<<64*count<<" preservedMasks=32 originalAlpha="<<cases<<" boundary=2\n";
}
int main(int argc,char** argv){
    try{
        if(argc==2&&!std::strcmp(argv[1],"--opaque")){testOpaque();return 0;}
        require(argc==4,"probe file seconds half");
        int seconds=std::stoi(argv[2]);bool half=std::stoi(argv[3])!=0;
        require(seconds>=0&&seconds<=14400,"seconds");
        negative();
        Fixture f(argv[1],half);
        run(f,half,seconds);
    }catch(const std::exception& e){std::cerr<<e.what()<<"\n";return 2;}
}
