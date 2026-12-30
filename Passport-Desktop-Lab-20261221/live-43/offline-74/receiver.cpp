// Private, little-endian worker protocol. The trusted parent unwraps the
// authenticated RFB transport, including any persistent Zlib decompression.
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#include "slot-88-23.hpp"
#endif
#include "latest.hpp"
#include "compact.hpp"
#include "blocks-89-8.hpp"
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
template<class Duration> static long long micros(Duration d){
    return std::chrono::duration_cast<std::chrono::microseconds>(d).count();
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
        const bool timed=enabled("PASSPORT_LAB_STAGES"),compact=enabled("PASSPORT_LAB_COMPACT");
        const bool tuned=enabled("PASSPORT_LAB_TUNED");
#ifndef MVS_TILE_TEAM
        require(!tuned,"tile team required");
#endif
        const bool lean=enabled("PASSPORT_LAB_LEAN");
        require(!lean||tuned,"tuning required");
        const bool credits=timed&&enabled("PASSPORT_LAB_CREDITS");
        const bool inspect=credits&&lean&&enabled("PASSPORT_LAB_SHAPES");
        const bool tracePaths=enabled("PASSPORT_LAB_PATHS");
#ifdef MVS_PATH_COUNTS
        require(tracePaths&&inspect,"diagnostic receiver requires path trace");
#else
        require(!tracePaths,"path counting build required");
#endif
        const bool chroma=enabled("PASSPORT_LAB_CHROMA");
        const bool batchCopies=enabled("PASSPORT_LAB_BATCH_COPIES");
        const bool partialCopies=enabled("PASSPORT_LAB_PARTIAL_COPIES");
        require(!(batchCopies&&partialCopies),"one copy mode at a time");
#ifdef MVS_DETAIL_COUNTS
        // Synthetic pipe only. Count the ordinary decoder without also
        // enabling packed, sparse or short chroma in the diagnostic build.
        const bool countPartial=enabled("PASSPORT_LAB_COUNT_PARTIAL");
#else
        constexpr bool countPartial=false;
#endif
        require(!(batchCopies||partialCopies||countPartial)||(inspect&&!chroma&&
            (!tracePaths||(countPartial&&!batchCopies))&&!enabled("PASSPORT_LAB_PRIORITY")&&
            !enabled("PASSPORT_LAB_GROUP")&&!enabled("PASSPORT_LAB_PACKED")&&!enabled("PASSPORT_LAB_SPARSE")),
            "isolated copy comparison only");
        const bool detail=enabled("PASSPORT_LAB_DETAIL");
#ifdef MVS_DETAIL_COUNTS
        require(detail&&tracePaths&&(countPartial||(enabled("PASSPORT_LAB_PACKED")&&enabled("PASSPORT_LAB_SPARSE")))&&
            !enabled("PASSPORT_LAB_GROUP")&&!enabled("PASSPORT_LAB_PRIORITY"),"isolated detail trace required");
#else
        require(!detail,"detail counting build required");
#endif
        require(!chroma||(inspect&&!tracePaths&&!enabled("PASSPORT_LAB_PRIORITY")&&!enabled("PASSPORT_LAB_GROUP")&&
            !enabled("PASSPORT_LAB_PACKED")&&!enabled("PASSPORT_LAB_SPARSE")),"single chroma comparison only");
        Latest core(int(w),int(h),half!=0,pipeline,timed,tuned,lean,enabled("PASSPORT_LAB_PRIORITY"),
                    lean&&enabled("PASSPORT_LAB_GROUP"),lean&&enabled("PASSPORT_LAB_PACKED"),
                    lean&&enabled("PASSPORT_LAB_SPARSE"),chroma||(detail&&!countPartial),batchCopies,
                    partialCopies?PartialCopies::Ordered:PartialCopies::Immediate);
#ifdef MVS_TAB_REPLAY
#ifdef MVS_WINDOW_TRIAL
        const bool fixture=enabled("PASSPORT_LAB_WINDOW_FIXTURE");
        const bool reuse=enabled("PASSPORT_LAB_PREFIX");
        const bool grouped=enabled("PASSPORT_LAB_GROUPED");
        const bool bands=enabled("PASSPORT_LAB_DENSE_AC");
        require(!bands||grouped,"band decoder requires grouped steps");
        require(!(reuse&&grouped),"one window experiment only");
        require(enabled("PASSPORT_LAB_WINDOW_TRIAL")&&!enabled("PASSPORT_LAB_OFFLINE_REPLAY")&&
            partialCopies&&lean&&inspect&&pipeline&&compact&&enabled("PASSPORT_LAB_SLOT")&&
            !enabled("PASSPORT_LAB_BLOCKS")&&!enabled("PASSPORT_LAB_OPAQUE_RGB")&&half==1&&
            (fixture?(w==1024&&h==512):(w==5120&&h==2880)),"isolated window comparison only");
        core.replayMode(true,true,true,true,true,true,reuse,grouped);
        if(bands)core.scheduleReplay(false,false,true);
        std::fprintf(stderr,"windowTrial %d\n",bands?3:grouped?2:int(reuse));
#else
        require(enabled("PASSPORT_LAB_OFFLINE_REPLAY")&&partialCopies&&lean&&timed&&credits,"offline replay only");
        core.replayMode(enabled("PASSPORT_LAB_RUN_SPANS"),enabled("PASSPORT_LAB_FAST_PARTIAL"),
                        enabled("PASSPORT_LAB_FAST_STAGES"),enabled("PASSPORT_LAB_FUSE_ROWS"),
                        enabled("PASSPORT_LAB_RAPID"),enabled("PASSPORT_LAB_HALF_STAGE"),enabled("PASSPORT_LAB_PREFIX"),
                        enabled("PASSPORT_LAB_GROUPED"));
        if(enabled("PASSPORT_LAB_WIDE_AC")||enabled("PASSPORT_LAB_DENSE_AC"))
            core.scheduleReplay(enabled("PASSPORT_LAB_WIDE_AC"),enabled("PASSPORT_LAB_SHORT_BATCH"),
                enabled("PASSPORT_LAB_DENSE_AC"));
#endif
#endif
        if(partialCopies)std::fprintf(stderr,"partialCopies 1\n");
        if(batchCopies)std::fprintf(stderr,"batchCopies 1\n");
        if(chroma)std::fprintf(stderr,"chroma 1\n");
        if(timed&&tuned)std::fprintf(stderr,"tuned 1\n");
        // One epoch anchor for both threads. Intervals use only the steady clock.
        const auto epoch=timed?micros(std::chrono::system_clock::now().time_since_epoch()):0;
        const auto origin=timed?Clock::now():Clock::time_point{};
        if(timed&&enabled("PASSPORT_LAB_FLOW"))
            std::fprintf(stderr,"anchor %lld %lld %d\n",epoch,micros(origin.time_since_epoch()),int(lean));
        const auto stamp=[&](Clock::time_point t){return epoch+micros(t-origin);};
        const bool regions=compact&&enabled("PASSPORT_LAB_REGIONS");
        const bool stable=regions&&enabled("PASSPORT_LAB_STABLE");
        const bool rgb=enabled("PASSPORT_LAB_OPAQUE_RGB");
        require(!rgb||(compact&&credits&&partialCopies),"isolated RGB comparison only");
        const bool mapped=enabled("PASSPORT_LAB_SLOT");
        const bool blocks=enabled("PASSPORT_LAB_BLOCKS");
        require(!blocks||mapped,"blocks require mapped output");
#ifdef MVS_TAB_REPLAY
        const bool replayRgb=enabled("PASSPORT_LAB_HALF_STAGE")&&!blocks;
#else
        const bool replayRgb=false;
#endif
        require(!mapped||((!rgb||replayRgb)&&compact&&credits&&partialCopies),"isolated slot comparison only");
#ifdef _WIN32
        picture::Slot slot;
        if(mapped){
            char key[32];
            read(key,sizeof(key));
            require(slot.open(key,((w+half)/(1+half))*((h+half)/(1+half))*4,false),"open slot");
        }
#else
        require(!mapped,"Windows trial only");
#endif
        U32 serial=0;
        std::atomic_bool failed=false;
        std::thread display([&]{
            try{
                Compact encoder;
                OpaqueRgb opaque;
                BlockTable table;
                core.serve([&](Output& out){
                    auto kind=compact?encoder.prepare(out,(w+half)/(1+half),(h+half)/(1+half),regions,stable):0u;
                    auto body=encoder.data(out,kind);
                    const bool delta=kind==2||kind==4;
                    const bool reduced=rgb&&(!mapped||!delta)&&opaque.pack(body,delta?out.bytes.size()/128:0);
                    const bool indexed=blocks&&table.encode(body);
                    const auto packed=timed?Clock::now():Clock::time_point{};
                    std::array<U32,7> header{magic,out.serial,(w+half)/(1+half),(h+half)/(1+half),
                        U32(out.boxes.size()),U32(body.size()),out.gap|(kind<<8)|(reduced?2048u:0u)|(mapped?4096u:0u)|(indexed?8192u:0u)};
#ifdef _WIN32
                    if(mapped)require(slot.publish(out.serial,body.data(),body.size()),"publish slot");
#endif
                    write(header.data(),sizeof(header));
                    for(const auto& b:out.boxes){
                        std::array<U32,4> rect{U32(b.x),U32(b.y),U32(b.w),U32(b.h)};
                        write(rect.data(),sizeof(rect));
                    }
                    if(!mapped)write(body.data(),body.size());
                    require(!std::fflush(stdout),"flush");
                    if(timed){
                        const auto flushed=Clock::now();
                        const auto& t=out.trace;
                        if(credits){
                            const auto us=[](auto x){return micros(x.time_since_epoch());};
                            std::fprintf(stderr,"credit %u %u %lld %lld %lld %lld %lld\n",out.serial,
                                t.requestedAt,us(t.requestRead),us(t.accepted),us(t.eligible),us(t.begin),us(t.copy));
                        }
                        std::fprintf(stderr,"present %u %lld %lld %lld %lld %lld %lld %lld\n",out.serial,
                            stamp(t.begin),stamp(t.copy),stamp(t.copied),stamp(t.scale),stamp(t.scaled),
                            stamp(packed),stamp(flushed));
                    }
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
                if(count==0x80000001){core.request(credits?Clock::now():Clock::time_point{});continue;}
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
                SubmitTrace t;
                t.inspect=inspect;
#ifdef MVS_PATH_COUNTS
                paths={};cost={};
#ifdef MVS_DETAIL_COUNTS
                details={};
#endif
#endif
                core.submit(update,timed?&t:nullptr);
                if(timed){
                    const auto done=Clock::now();
                    std::fprintf(stderr,"submit %u %lld %lld %lld %lld %lld %lld\n",++serial,
                        stamp(t.enter),stamp(t.locked),stamp(t.admitted),stamp(done),
                        micros(t.mvs),micros(t.raw));
#ifdef MVS_WINDOW_TRIAL
                    const auto [refined,reused]=core.tileCounts();
                    std::fprintf(stderr,"tileTotals %u %llu %llu %llu\n",serial,
                        static_cast<unsigned long long>(refined),static_cast<unsigned long long>(reused),
                        static_cast<unsigned long long>(core.groupedTiles()));
                    if(bands){
                        const auto [tested,hits]=core.bandCounts();
                        std::fprintf(stderr,"bandTotals %u %llu %llu\n",serial,
                            static_cast<unsigned long long>(tested),static_cast<unsigned long long>(hits));
                    }
#endif
                    if(inspect){
                        // Aggregate counts only. No coordinates, data or identifiers
                        // other than the same stream-local serial used by submit.
                        int kinds[4]{},small=0;
                        for(const auto& u:update){
                            int kind=u.raw?3:u.data[0];
                            ++kinds[kind];
                            if(kind==0&&u.area.w*u.area.h<512*512)++small;
                        }
                        std::fprintf(stderr,"shapes %u %d %d %d %d %d %d\n",serial,
                            kinds[0],small,kinds[1],kinds[2],kinds[3],t.groupState);
#ifdef MVS_PATH_COUNTS
                        std::fprintf(stderr,"paths %u %d %d %d %d %d %d %d %d %d %lld %lld\n",
                            serial,paths.full,paths.parsed,paths.dc,paths.units,paths.blocks,
                            paths.partial,paths.skipped,paths.refined,paths.narrow,
                            static_cast<long long>(cost.space/1000),static_cast<long long>(cost.join/1000));
#ifdef MVS_DETAIL_COUNTS
                        const auto& d=details;
                        if(countPartial)std::fprintf(stderr,"deferred %u %lld %lld\n",serial,d.deferred,d.peak);
                        std::fprintf(stderr,"detail %u %lld %lld %lld %lld %lld %lld %lld %lld %lld %lld %lld\n",
                            serial,d.copies,d.copyDrains,d.copyFinishNs,d.copyInlineFlushes,d.copyInlineNs,
                            d.copyJoinNs,d.symbols,d.hits,d.endings,d.shortBits,d.longBits);
#endif
#endif
                    }
                }
            }
        }catch(...){failed=true;}
        core.stop();
        display.join();
        return failed?2:0;
    }catch(...){return 2;}
}
