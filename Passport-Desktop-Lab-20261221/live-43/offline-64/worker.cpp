// Isolated lab worker. The parent passes a private shared memory
// handle belonging to this child. One outstanding update, no queued frames.
#ifdef _WIN32
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <io.h>
#include <fcntl.h>
#else
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#include <climits>
#endif
#include <chrono>
#include <cstdio>
#include "decoder.hpp"
using namespace mvs;
using U32=std::uint32_t;
using Clock=std::chrono::steady_clock;
struct View{
#ifdef _WIN32
    HANDLE handle;
    void* output=nullptr;
    ~View(){
        if(output)UnmapViewOfFile(output);
        if(handle)CloseHandle(handle);
    }
#else
    std::size_t size;
    void* output=nullptr;
    ~View(){if(output)munmap(output,size);}
#endif
};
static U32 elapsed(Clock::time_point start,Clock::time_point end){
    return U32(std::chrono::duration_cast<std::chrono::microseconds>(end-start).count());
}
static void reply(std::array<U32,7> words){
    require(std::fwrite(words.data(),4,words.size(),stdout)==words.size()&&!std::fflush(stdout),"reply");
}
int main(){
#ifdef _WIN32
    _setmode(_fileno(stdin),_O_BINARY);
    _setmode(_fileno(stdout),_O_BINARY);
#endif
    try{
        std::array<U32,6> init{};
        require(std::fread(init.data(),1,sizeof(init),stdin)==sizeof(init)&&init[0]==0x4d565336,"hello");
        require(init[1]&&init[1]<=5120&&init[2]&&init[2]<=2880&&init[3]<=1,"screen");
        int w=int(init[1]),h=int(init[2]);
        const bool half=init[3]!=0;
        std::size_t size=half?((w+1)/2)*((h+1)/2)*4:w*h*4;
#ifdef _WIN32
        View map{reinterpret_cast<HANDLE>(std::uintptr_t(init[4])|(std::uintptr_t(init[5])<<32))};
        map.output=MapViewOfFile(map.handle,FILE_MAP_WRITE,0,0,size);
#else
        require(init[5]==0&&init[4]>2&&init[4]<=INT_MAX,"descriptor");
        int fd=int(init[4]);
        struct stat st{};
        require(!fstat(fd,&st)&&st.st_size==off_t(size),"extent");
        View map{size};
        void* p=mmap(nullptr,size,PROT_READ|PROT_WRITE,MAP_SHARED,fd,0);
        close(fd);
        if(p!=MAP_FAILED)map.output=p;
#endif
        require(map.output!=nullptr,"map");
        std::span<byte> view(static_cast<byte*>(map.output),size);
        Decoder session(w,h);
        std::vector<byte> body;
        reply({0,0,0,U32(w),U32(h),U32(size),0});
        U32 serial=0;
        for(;;){
            std::array<U32,6> req{};
            auto bytes=std::fread(req.data(),1,sizeof(req),stdin);
            if(!bytes&&std::feof(stdin))return 0;
            require(bytes==sizeof(req)&&++serial!=0&&req[0]==serial,"sequence");
            // The high bit belongs to the local pipe only. The viewer
            // validates the wire length before it reaches this protocol.
            bool external=(req[5]>>31)!=0;
            req[5]&=0x7fffffff;
            require(req[1]<=U32(w)&&req[2]<=U32(h)&&req[3]<=U32(w)-req[1]&&req[4]<=U32(h)-req[2]&&
                req[5]>0&&(external?req[5]==req[3]*req[4]*4:req[5]<=(32u<<20)),"request");
            body.resize(req[5]);
            require(std::fread(body.data(),1,body.size(),stdin)==body.size(),"short payload");
            auto a=Clock::now();
            Rect area{int(req[1]),int(req[2]),int(req[3]),int(req[4])};
            Rect dirty=external?session.importBGRA(area,body):session.decode(area,body);
            auto b=Clock::now();
            Rect box=session.publish(dirty,view,half);
            auto c=Clock::now();
            // A successful response makes the pixels available until the
            // parent has finished reading and sends the next request.
            reply({serial,U32(box.x),U32(box.y),U32(box.w),U32(box.h),elapsed(a,b),elapsed(b,c)});
        }
    }catch(const std::exception&){
        return 2;
    }
}
