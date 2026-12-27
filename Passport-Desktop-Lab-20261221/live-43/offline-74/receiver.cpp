// Private, little-endian worker protocol. The trusted parent unwraps the
// authenticated RFB transport, including any persistent Zlib decompression.
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#endif
#include "latest.hpp"
#include "compact.hpp"
#include <cstdio>
#include <atomic>
#include <cstdlib>
#include <string_view>

using namespace latest;
static_assert(std::endian::native==std::endian::little);
static constexpr U32 magic=0x34375250;
static bool enabled(const char* name){
#ifdef _MSC_VER
    char flag[2]{};
    std::size_t size=0;
    return getenv_s(&size,flag,sizeof(flag),name)==0&&size==2&&flag[0]=='1';
#else
    const char* opt=std::getenv(name);
    return opt&&std::string_view(opt)=="1";
#endif
}
static long long millis(){
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
}
static void read(void* dest,std::size_t n){
    require(std::fread(dest,1,n,stdin)==n,"truncated input");
}
static void write(const void* src,std::size_t n){
    if(n)require(std::fwrite(src,1,n,stdout)==n,"output");
}
int main(){
#if defined(MVS_FAST_LUMA) && defined(__AVX2__)
    if(enabled("PASSPORT_LAB_TEST_LUMA")){
        Pixels pixels;
        byte y[64],expected[4];
        for(int cb=0;cb<256;cb++)for(int cr=0;cr<256;cr++)for(int n=0;n<256;n+=64){
            for(int k=0;k<64;k++)y[k]=byte(n+k);
            Kernel::paintLuma(y,cb,cr,pixels);
            for(int k=0;k<64;k++){
                Kernel::rgb(expected,y[k],cb,cr);
                if(std::memcmp(expected,pixels.data()+4*k,4))return 3;
            }
        }
        std::puts("colors=16777216");
        return 0;
    }
#endif
#ifdef _WIN32
    _setmode(_fileno(stdin),_O_BINARY);
    _setmode(_fileno(stdout),_O_BINARY);
#endif
    try{
        std::array<U32,4> init{};
        read(init.data(),sizeof(init));
        require(init[0]==magic&&init[1]&&init[1]<=5120&&init[2]&&init[2]<=2880&&init[3]<=1,"init");
        U32 w=init[1],h=init[2],half=init[3];
        const bool pipeline=enabled("PASSPORT_LAB_PIPELINE");
        Latest core(int(w),int(h),half!=0,pipeline);
        const bool timed=enabled("PASSPORT_LAB_STAGES"),compact=enabled("PASSPORT_LAB_COMPACT");
        const bool regions=compact&&enabled("PASSPORT_LAB_REGIONS");
        const bool stable=regions&&enabled("PASSPORT_LAB_STABLE");
        U32 serial=0;
        std::atomic_bool failed=false;
        std::thread display([&]{
            try{
                Compact encoder;
                core.serve([&](Output& out){
                    auto kind=compact?encoder.prepare(out,(w+half)/(1+half),(h+half)/(1+half),regions,stable):0u;
                    auto body=encoder.data(out,kind);
                    if(timed)std::fprintf(stderr,"packed %u %lld\n",out.serial,millis());
                    std::array<U32,7> header{magic,out.serial,(w+half)/(1+half),(h+half)/(1+half),
                        U32(out.boxes.size()),U32(body.size()),out.gap|(kind<<8)};
                    write(header.data(),sizeof(header));
                    for(const auto& b:out.boxes){
                        std::array<U32,4> rect{U32(b.x),U32(b.y),U32(b.w),U32(b.h)};
                        write(rect.data(),sizeof(rect));
                    }
                    write(body.data(),body.size());
                    require(!std::fflush(stdout),"flush");
                    encoder.commit(out,kind);
                });
            }catch(...){failed=true;core.stop();}
        });
        try{
            std::vector<byte> body;
            std::vector<Input> update;
            std::array<U32,512> lengths{};
            for(;;){
                U32 count=0;
                auto n=std::fread(&count,1,4,stdin);
                if(!n&&std::feof(stdin))break;
                require(n==4,"header");
                if(count==0x80000001){core.request();continue;}
                require(count&&count<=512,"rectangles");
                update.clear();
                std::size_t total=0;
                for(U32 i=0;i<count;i++){
                    std::array<U32,6> header{};
                    read(header.data(),sizeof(header));
                    const auto [x,y,rw,rh,type,length]=header;
                    require(x<=w&&y<=h&&rw<=w-x&&rh<=h-y,"rectangle");
                    require(length>0&&((type==0&&length==4*rw*rh)||
                        (type==1011&&length<=32u*1024*1024)),"size");
                    require(total+length<=std::size_t(w)*h*4+1048576,"update bytes");
                    if(!pipeline||body.size()<total+length)body.resize(total+length);
                    read(body.data()+total,length);
                    if(type==1011)require(body[total]<=2,"MVS kind");
                    // Store lengths separately until vector reallocation is over.
                    update.push_back({{int(x),int(y),int(rw),int(rh)},type==0,{}});
                    lengths[i]=length;
                    total+=length;
                }
                total=0;
                for(std::size_t i=0;i<update.size();i++){
                    update[i].data=Bytes(body.data()+total,lengths[i]);
                    total+=lengths[i];
                }
                const auto start=timed?millis():0;
                core.submit(update);
                if(timed)std::fprintf(stderr,"decode %u %lld %lld\n",++serial,start,millis());
            }
        }catch(...){failed=true;}
        core.stop();
        display.join();
        return failed?2:0;
    }catch(...){return 2;}
}
