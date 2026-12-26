#define MVS_TEST
#include "decoder.hpp"
#ifdef MVS_TILE_TEAM
#include "../offline-74/tiles.hpp"
#endif
#include <iostream>
#include <vector>
#include <cstdio>
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#endif
using namespace mvs;
static void readBytes(void* dest,size_t length){
    require(std::fread(dest,1,length,stdin)==length,"fixture read");
}
static int word(){
    std::uint32_t val;readBytes(&val,4);require(val<=0x7fffffff,"number");
    return int(val);
}
static Rect rect(){return {word(),word(),word(),word()};}
static void compare(Bytes bytes,const char* msg){
    static std::vector<byte> scratch;
    scratch.resize(bytes.size());
    readBytes(scratch.data(),scratch.size());
    if(!std::equal(bytes.begin(),bytes.end(),scratch.begin())){
        const auto j=std::mismatch(bytes.begin(),bytes.end(),scratch.begin()).first-bytes.begin();
        std::cerr<<" difference at "<<j<<" expected="<<int(scratch[j])<<" got="<<int(bytes[j]);
        throw std::runtime_error(msg);
    }
}
static void state(const Decoder& d){
    require(word()==d.lastWrite()&&word()==d.lastRead()&&word()==int(d.writes()),"cache counters");
    std::vector<byte> descriptors;
    for(auto& ref:d.descriptors()){
        auto put=[&](const auto& v){
            const auto p=reinterpret_cast<const byte*>(&v);
            descriptors.insert(descriptors.end(),p,p+sizeof(v));
        };
        put(ref.y);put(ref.generation);put(ref.source);put(ref.sx);put(ref.sy);
        put(ref.threshold);put(ref.cb);put(ref.cr);put(ref.valid);put(ref.valid);
    }
    compare(descriptors,"reference");
    compare(Bytes(reinterpret_cast<const byte*>(d.entries().data()),
        99*std::min<std::uint64_t>(65000,d.writes()+1)),"cache bytes");
}
static int negative(){
    int errors=0;
    auto reject=[&](std::vector<byte> p,Rect r=Rect{0,0,8,8}){
        Decoder bad(16,16);
        try{bad.decode(r,p);}catch(std::runtime_error&){
            bool refused=false;
            try{bad.decode({0,0,8,8},std::array<byte,129>{2});}catch(std::runtime_error&){refused=true;}
            require(refused,"continued invalid stream");
            try{std::array<byte,256> buf{};bad.publish(r,buf,true);}catch(std::runtime_error&){++errors;return;}
        }
        throw std::runtime_error("accepted bad update");
    };
    reject({});reject({3});reject({2,0});reject({0,1,2,255,255,255,0,0});
    reject({0,1,2,0,0,7,0,0});reject({1,14,19,0,0,0});
    reject({1,14,19,0x40,0,0});reject({1,14,19,0xff,0,0});
    reject({0,1,2,0,0,7,0x50,0xff});reject({0,1,2,0,0,7,0x7f,0});
    reject({1,0,0,0,0,0},{0,0,0,8});reject({1,0,0,0,0,0},{9,0,8,8});
    return errors;
}
int main(){
#ifdef _WIN32
    _setmode(_fileno(stdin),_O_BINARY);
#endif
    int cases=0,states=0,highest=0;
    try{
        for(;;){
            const int w=word(),h=word();if(!w&&!h)break;
#ifdef MVS_TILE_TEAM
            TileTeam team;
            Decoder d(w,h,&team);
#else
            Decoder d(w,h);
#endif
            std::vector<byte> small(((w+1)/2)*((h+1)/2)*4);
            for(;;){
                int n=word();if(n==0)break;
                require(n<=32*1024*1024,"input length");
                const auto box=rect(),want=rect();bool snapshot=word()!=0;
                std::vector<byte> payload(n);
                readBytes(payload.data(),n);
                const Rect got=d.decode(box,payload);
                require(got==want,"damage");
                d.publish(got,small,true);
                compare(d.pixels(),"RGBA");compare(small,"half BGRA");
                if(snapshot){state(d);++states;}
                highest=std::max(highest,int(d.writes()));
                ++cases;
            }
        }
        require(std::getc(stdin)==EOF&&cases>500&&states>30&&highest>65000,"fixture coverage");
        auto errors=negative();
        std::cout<<"{\"frames\":"<<cases<<",\"states\":"<<states<<",\"cacheWrites\":"<<highest<<",\"invalid\":"<<errors<<"}\n";
        return 0;
    }catch(const std::exception& e){
        std::cerr<<" case "<<cases+1<<" "<<e.what()<<"\n";return 2;
    }
}
