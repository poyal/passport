// Isolated MVS benchmark. Compare every post-warmup shape with a separate
// synchronous decoder before timing. No network, screen capture or login.
#define MVS_STATE_CHECK
#include "tiles.hpp"
#include <chrono>
#include <fstream>
#include <iostream>
#include <string_view>
using namespace mvs;
using Buffer=std::vector<byte>;
using Clock=std::chrono::steady_clock;
#include "group-check.hpp"
#include "single-check.hpp"
#ifdef MVS_TRIAL_PROFILE
static void profile(bool fast){
    _setmode(_fileno(stdin),_O_BINARY);
    Buffer input[3];
    for(auto& data:input){
        std::uint32_t n=0;
        require(bool(std::cin.read(reinterpret_cast<char*>(&n),4))&&n>=6&&n<4194304,"size");
        data.resize(n);
        require(bool(std::cin.read(reinterpret_cast<char*>(data.data()),n)),"body");
    }
    require(std::cin.peek()==EOF,"trailing");
    TileTeam team(3,512,6);
    Decoder d(5120,2880,&team,fast,fast);
    std::int64_t timer=0;
    for(int i=0;i<100000;i++)timer+=Cost::elapsed(Clock::now());
    std::cout<<"timer="<<timer<<"\n";
    for(int rep=-1;rep<12;rep++){
        for(int k=0;k<3;k++){
            cost={};
            auto start=Clock::now();
            d.decode({0,0,5120,2880},input[k]);
            auto total=Cost::elapsed(start);
            if(rep>=0)std::cout<<"profile=["<<k<<","<<total<<","<<cost.ops<<","<<cost.samples
                <<","<<cost.bits<<","<<cost.refs<<","<<cost.space<<","<<cost.join<<"]\n";
        }
    }
}
#endif
struct Config{unsigned workers;int jobs;int slim;};
// Exercise the complete short-code prefix space and unrelated, truncated
// coefficient streams. Compare values AND the following bits with the scalar parser.
static void differential(){
    std::uint32_t seed=87;
    auto next=[&](){seed=1664525u*seed+1013904223u;return byte(seed>>24);};
    int truncated=0;
    for(unsigned i=0;i<65536;i++){
        std::array<byte,96> raw{};
        for(auto& b:raw)b=next();
        raw[0]=byte(i>>8);raw[1]=byte(i);
        auto compare=[&](bool dc){
            const int threshold=next();
            const auto size=dc?raw.size():1+next()%raw.size();
            auto run=[&](int fast,Tile& out){
                Bits b(Bytes(raw.data(),size));
                try{
                    if(dc)out[0]=std::int16_t(fast?b.shortDC():b.dc());
                    else{
                        b.get(1+(i&7));
                        if(fast==2)b.shortLuma<true>(out,threshold);
                        else if(fast)b.shortLuma(out,threshold);
                        else b.luma(out,threshold);
                    }
                    return b.get(16);
                }catch(const std::runtime_error&){return -1;}
            };
            Tile plain{},quick{};
            const int a=run(false,plain),b=run(true,quick);
            require(a==b&&plain==quick,"coefficient mismatch");
            Tile packed{};
            require(run(2,packed)==a&&plain==packed,"packed mismatch");
            truncated+=a<0;
        };
        compare(true);compare(false);
        Bits a(raw),b(raw);
        Tile prior{},c{},ref{};
        for(int k:{0,64,128})prior[k]=std::int16_t((i*113+k*7)&65535);
        auto readDC=[&](Bits& bits,Tile& t){
            for(int k:{64,128})t[k]=std::int16_t((prior[k]/2-bits.dc())*2);
            t[0]=std::int16_t(prior[0]-bits.dc());
        };
        readDC(a,ref);
        if(!b.unitDC(prior,c))readDC(b,c);
        require(ref==c&&a.get(24)==b.get(24),"packed DC mismatch");
    }
    require(truncated>0,"missing truncation");
    std::cout<<"prefixChecks=131072 packed=196608 truncated="<<truncated<<"\n";
}
// Exact comparison for row reuse with signed DC/AC extremes, quantization
// changes and nonsparse fallbacks. The last block is deliberately incomplete.
static void rowCheck(){
    TileTeam team(3,512,6);
    std::uint32_t seed=88001;
    auto next=[&](){seed=1664525u*seed+1013904223u;return seed;};
    Kernel kernel;
    for(int i=0;i<64;i++)kernel.zig[i]=byte(i);
    constexpr int count=1025;
    std::vector<Pixels> slow(count),fast(count);
    for(int pass=0;pass<64;pass++){
        team.fullUpdate(true);
        for(int i=0;i<64;i++){
            kernel.luma[i]=byte(next()>>24);
            kernel.chroma[i]=byte(next()>>24);
        }
        for(int i=0;i<count;i++){
            Tile t{};
            for(int k:{0,1,64,128})t[k]=std::int16_t(next()>>16);
            if(i%3==0)t[1]=0;
            if(i%5==0)t[63]=std::int16_t(next()>>16);
            if(i%7==0)t[2]=std::int16_t(next()>>16);
            if(i%11==0)t[0]=-32768;
            kernel.render(t,slow[i]);
            team.push(kernel,t,fast[i].data(),32,8,8,false);
        }
        team.finish();
        require(fast==slow,"single-row mismatch");
    }
    std::cout<<"rowChecks="<<count*64<<"\n";
}
int main(int argc,char** argv){
    try{
#ifdef MVS_TRIAL_PROFILE
        if(argc==2&&std::string_view(argv[1])=="--profile"){profile(false);return 0;}
        if(argc==2&&std::string_view(argv[1])=="--profile-fast"){profile(true);return 0;}
#endif
        if(argc==2&&std::string_view(argv[1])=="--groups"){groupCheck();return 0;}
        if(argc==2&&std::string_view(argv[1])=="--single"){singleCheck();return 0;}
        if(argc==2&&std::string_view(argv[1])=="--check"){differential();return 0;}
        if(argc==2&&std::string_view(argv[1])=="--tile-check"){rowCheck();return 0;}
        require(argc==3||argc==4,"sweep input repeats [compact]");
        std::ifstream src(argv[1],std::ios::binary);
        auto word=[&]{std::uint32_t n;require(bool(src.read(reinterpret_cast<char*>(&n),4)),"word");return int(n);};
        int w=word(),h=word(),loops=std::stoi(argv[2]);
        require(w>=512&&w<=5120&&h>=512&&h<=2880&&loops>=3&&loops<=90&&loops%3==0,"size");
        Buffer packets[3];
        for(auto& b:packets){
            int n=word();require(n>0&&n<32*1024*1024,"packet");
            b.resize(n);require(bool(src.read(reinterpret_cast<char*>(b.data()),n)),"data");
        }
        require(src.peek()==EOF,"trailing");
        Rect r{0,0,w,h};
        const unsigned n=TileTeam::defaultThreads();
        std::vector<Config> configs={{n,512,false},{n,256,false},{n,128,false},{n,64,false},
            {1,512,false},{2,512,false},{3,512,false},{6,512,false},
            {n,512,true},{n,256,true},{n,128,true},{3,256,true},{6,256,true}};
        if(argc==4){
            if(std::string_view(argv[3])=="compact")
                configs={{n,512,0},{n,512,1},{n,512,2},{2,512,2},{3,512,2},{6,512,2}};
            else if(std::string_view(argv[3])=="flow")
                configs={{3,512,3},{3,512,4},{3,512,5},{3,512,6},{3,256,6},{2,512,6}};
            else {
                require(std::string_view(argv[3])=="prefix","mode");
                configs={{n,512,0},{n,512,2},{n,512,3},{3,512,3},{2,512,3}};
            }
        }
        std::vector<Buffer> expected;
        {
            Decoder plain(w,h);
            for(int i=0;i<6;i++){
                plain.decode(r,packets[i%3]);
                if(i>=3)expected.emplace_back(plain.frame().begin(),plain.frame().end());
            }
        }
        for(int pass=0;pass<2;pass++){
            for(auto c:configs){
                TileTeam team(c.workers,c.jobs,c.slim);
                Decoder candidate(w,h,&team);
                for(int i=0;i<6;i++){
                    candidate.decode(r,packets[i%3]);
                    if(i>=3)require(std::equal(candidate.frame().begin(),candidate.frame().end(),
                                              expected[i%3].begin()),"mismatch");
                }
                std::cout<<"row=["<<pass<<","<<c.workers<<","<<c.jobs<<","<<int(c.slim);
                for(int i=0;i<loops;i++){
                    auto start=Clock::now();
                    candidate.decode(r,packets[i%3]);
                    auto dt=std::chrono::duration_cast<std::chrono::microseconds>(Clock::now()-start).count();
                    std::cout<<","<<dt;
                }
                require(std::equal(candidate.frame().begin(),candidate.frame().end(),expected.back().begin()),"last mismatch");
                std::cout<<"]\n"<<std::flush;
            }
            std::reverse(configs.begin(),configs.end());
        }
        std::cout<<"verified="<<w<<"x"<<h<<" checks="<<configs.size()*8<<"\n";
    }catch(const std::exception& e){std::cerr<<e.what()<<"\n";return 2;}
}
