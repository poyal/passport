#pragma once
#include "stream.hpp"
#include <vector>
#if defined(MVS_TRIAL_PROFILE) || defined(MVS_PATH_COUNTS)
#include <chrono>
#endif

namespace mvs {
#if defined(MVS_TRIAL_PROFILE) || defined(MVS_PATH_COUNTS)
// Sample at a prime stride to avoid locking to short repeating patterns.
struct Cost {
    using Timer=std::chrono::steady_clock;
    using Time=Timer::time_point;
    static std::int64_t elapsed(Time from){
        return std::chrono::duration_cast<std::chrono::nanoseconds>(Timer::now()-from).count();
    }
    std::int64_t ops=0,samples=0,bits=0,refs=0,space=0,join=0;
#ifdef MVS_PHASE_REPLAY
    std::int64_t copies=0;
#endif
    bool sample(){return ++ops%61==1;}
};
inline thread_local Cost cost;
#endif
struct Rect{
    int x=0,y=0,w=0,h=0;
    bool operator==(const Rect&)const=default;
    void include(Rect r){
        if(!w){*this=r;return;}
        int right=std::max(x+w,r.x+r.w),bottom=std::max(y+h,r.y+r.h);
        x=std::min(x,r.x);y=std::min(y,r.y);w=right-x;h=bottom-y;
    }
};
struct Ref{
    std::array<std::int8_t,64> y{};
    std::uint32_t generation=0;
    int source=-1;
    std::int16_t sx=0,sy=0;
    std::int8_t cb=0,cr=0;
    byte threshold=0,valid=0;
};
using Color=std::array<byte,4>;
using Entry=std::array<std::int8_t,99>;
struct TileSink {
    // A full update's DCT tiles have exactly two chroma DC values. Refinements
    // can have coefficients in both chroma planes and must keep the full tile.
    virtual void fullUpdate(bool){}
    virtual bool shortCodes()const{return false;}
    virtual bool compactRefs()const{return false;}
    virtual void push(Kernel&,const Tile&,byte*,int,int,int,bool)=0;
    virtual void finish()=0;
protected:
    ~TileSink()=default;
};
enum class PartialCopies { Immediate, Disjoint, Ordered };
class Decoder {
    static constexpr int slots=65000;
    Kernel kernel;
    const int width,height,stride;
    std::vector<byte> fb;
    std::vector<Ref> refs;
    std::vector<Entry> cache;
    int latest=0,cursor=0;
    std::uint32_t generation=0;
    std::uint64_t inserted=0;
    bool failed=false;
    TileSink* team=nullptr;
    TileSink* active=nullptr;
    const bool packed,sparse,quickChroma,batchCopies;
    const PartialCopies partialCopies;
    struct PendingCopy {std::uint16_t x,y,sx,sy;byte w,h;};
    static constexpr int copyLimit=4096;
    std::vector<PendingCopy> copies;
#ifdef MVS_TAB_REPLAY
    // One byte per aligned tile. A nonzero value identifies an exact
    // unchanged prefix of the current Ref with both chroma planes constant.
    std::vector<byte> prefixes;
    std::uint64_t reused=0;
#ifdef MVS_WINDOW_TRIAL
    std::uint64_t refinements=0,groupTiles=0;
    std::uint64_t testedBands=0,decodedBands=0;
#endif
    void forget(Rect r){
        if(prefixes.empty())return;
        const int first=r.x/8,last=(r.x+r.w+7)/8;
        for(int j=r.y/8;j<(r.y+r.h+7)/8;++j)
            std::fill_n(prefixes.data()+j*stride+first,last-first,byte(0));
    }
#endif
    void enqueue(Rect t,const Tile& coefficients,bool repeat=false){
        active->push(kernel,coefficients,&fb[4*(t.y*width+t.x)],4*width,t.w,t.h,repeat);
    }
    static Color color(Bits& bits){
        Color c{};
        int y=bits.get(8),b=bits.get(6)*4,r=bits.get(6)*4;
        Kernel::rgb(c.data(),y,b,r);
        return c;
    }
    static void bitmap(Bits& bits,Pixels& pixels,Color a,Color b){
        int mask=bits.get(8);
        for(int j=0;j<8;j++){
            int line=(mask&(128>>j))?255:bits.get(8);
            for(int i=0;i<8;i++)
                std::memcpy(&pixels[32*j+4*i],((line&(128>>i))?a:b).data(),4);
        }
    }
    void put(Rect t,const Pixels& pixels){
        for(int i=0;i<t.h;i++)
            std::memcpy(&fb[4*((t.y+i)*width+t.x)],&pixels[32*i],4*t.w);
    }
    void copyPixels(Rect t,int x,int y){
        int bytes=4*std::min(t.w,width-x);
        for(int j=0;j<t.h&&y+j<height;j++)
            std::memmove(&fb[4*((t.y+j)*width+t.x)],&fb[4*((y+j)*width+x)],bytes);
    }
    void drainCopies(){
#ifdef MVS_DETAIL_COUNTS
        const auto direct=details.inlineNs,flushes=details.inlineFlushes,wait=cost.join;
        auto begin=Cost::Timer::now();
#endif
        active->finish();
#ifdef MVS_DETAIL_COUNTS
        details.copyFinishNs+=Cost::elapsed(begin);
        details.copyInlineNs+=details.inlineNs-direct;
        details.copyJoinNs+=cost.join-wait;
        details.copyInlineFlushes+=details.inlineFlushes-flushes;
        ++details.copyDrains;
#endif
        // Producers and workers no longer touch these destinations. A later
        // copy can read an earlier copy, so retain the exact stream order.
#ifdef MVS_PHASE_REPLAY
        const auto copyStart=Cost::Timer::now();
#endif
        for(const auto& c:copies)copyPixels({c.x,c.y,c.w,c.h},c.sx,c.sy);
#ifdef MVS_PHASE_REPLAY
        cost.copies+=Cost::elapsed(copyStart);
#endif
        copies.clear();
    }
    void copy(Rect t,int x,int y,bool interior=false){
        if(x<0||y<0||x>=width||y>=height)return;
#ifdef MVS_DETAIL_COUNTS
        ++details.copies;
#endif
        if(active){
            if(interior){
                if(copies.empty()&&!copies.capacity())copies.reserve(copyLimit);
                copies.push_back({std::uint16_t(t.x),std::uint16_t(t.y),std::uint16_t(x),
                    std::uint16_t(y),byte(t.w),byte(t.h)});
#ifdef MVS_DETAIL_COUNTS
                ++details.deferred;
                details.peak=std::max(details.peak,std::int64_t(copies.size()));
#endif
                if(copies.size()==copyLimit)drainCopies();
                return;
            }
            drainCopies();
        }
        copyPixels(t,x,y);
    }
    Rect tile(Rect area,int index)const{
        int cols=(area.w+7)/8,dx=8*(index%cols),dy=8*(index/cols);
        return {area.x+dx,area.y+dy,std::min(8,area.w-dx),std::min(8,area.h-dy)};
    }
    int index(Rect r)const{return r.y/8*stride+r.x/8;}
    void load(int slot,Pixels& p){
        require(slot>=1&&slot<slots&&std::uint64_t(slot)<=inserted,"empty cache");
        cursor=slot;
        const auto& e=cache[slot];
        Tile c{};
        std::copy_n(e.begin(),64,c.begin());
        std::copy_n(e.begin()+64,15,c.begin()+128);
        std::copy_n(e.begin()+79,20,c.begin()+64);
        kernel.render(c,p);
    }
    void store(const Tile& c){
        if(++latest==slots)latest=1;
        ++inserted;
        auto& e=cache[latest];
        for(int i=0;i<64;i++)e[i]=std::int8_t(c[i]);
        for(int i=0;i<15;i++)e[64+i]=std::int8_t(c[128+i]);
        for(int i=0;i<20;i++)e[79+i]=std::int8_t(c[64+i]);
    }
#ifdef MVS_RUN_REPLAY
    // This branch is compiled only into the isolated continuous replay.
    #include "../offline-74/copy-runs-89-12.hpp"
#endif
    template<bool quick> void full(Rect area,Bytes payload,bool defer=false){
#ifdef MVS_TAB_REPLAY
        forget(area);
#endif
        require(payload.size()>=8,"short full update");
        auto offset=std::size_t(payload[3])*65536+payload[4]*256+payload[5];
        require(offset>6&&offset<payload.size(),"body offset");
        Bits tags(payload.subspan(6,offset-6)),bits(payload.subspan(offset));
        tags.get();
        Color solid{0,0,0,255},a{255,255,255,255},b{181,213,254,255};
        Tile prediction{};
        Pixels pixels{},previousDct{};
        Rect previous=area;
        int prevRef=-1;
        require(++generation!=0,"generation exhausted");
        const int count=((area.w+7)/8)*((area.h+7)/8);
#ifdef MVS_PATH_COUNTS
        paths.full+=count;
#endif
#if defined(__AVX2__) && !defined(MVS_SCALAR)
        const bool narrow=quick&&active&&active->compactRefs();
#endif
        for(int i=0;i<count;){
            const int type=tags.get(3);
            int run=tags.run();
            require(run<=count-i,"tile count");
#ifdef MVS_RUN_REPLAY
            while(run){
                if(runMode&&active&&!defer&&(type==1||type==2)){
                    const int used=copySpan(area,type,i,run,prevRef,prediction,previous);
                    if(used){i+=used;run-=used;continue;}
                }
                --run;
#else
            while(run--){
#endif
                Rect t=tile(area,i++);
                const int at=index(t);
                Ref& ref=refs[at];
                ref.generation=generation;ref.source=-1;
                bool write=true;
                switch(type){
                    case 0:pixels.fill(255);break;
                    case 1:case 2:{
                        bool above=type==2;
                        ref.source=at-(above?stride:1);
                        ref.sx=std::int16_t(above?t.x:previous.x);
                        ref.sy=std::int16_t(above?t.y-8:previous.y);
                        // Within a single full update each tile is written once.
                        // Only read a tile already visited in this rectangle.
                        // Cross-row and external references take the old barrier.
                        const bool local=above?t.y>area.y:t.x>area.x;
                        copy(t,ref.sx,ref.sy,defer&&local);
                        write=false;break;
                    }
                    case 3:bitmap(bits,pixels,{255,255,255,255},{0,0,0,255});break;
                    case 4:{
                        bool pair=bits.get()!=0,reuse=bits.get()!=0;
                        if(pair){
                            if(!reuse){a=color(bits);b=color(bits);}
                            bitmap(bits,pixels,a,b);
                        }else{
                            if(!reuse)solid=color(bits);
                            for(int j=0;j<256;j+=4)std::memcpy(&pixels[j],solid.data(),4);
                        }
                        break;
                    }
                    case 5:{
                        if(bits.get()){
                            require(prevRef>=0,"missing DCT reference");
                            ref=refs[prevRef];
                            if(active){enqueue(t,prediction,true);write=false;}
                            else pixels=previousDct;
                        }else{
#ifdef MVS_TRIAL_PROFILE
                            const bool timed=cost.sample();
                            auto stamp=timed?Cost::Timer::now():Cost::Time{};
#endif
                            const bool keep=bits.get()!=0;
                            ref.threshold=payload[bits.get()?2:1];
#ifdef MVS_FAST_LUMA
                            // Full DCT uses only the three prior DC values.
                            // The team copies a job at enqueue. Reuse the
                            // prediction storage without carrying luma AC.
                            auto& c=prediction;
                            std::fill_n(c.begin()+1,63,std::int16_t(0));
#else
                            Tile c{};
#endif
                            auto dc=[&](){return quick?bits.shortDC():bits.dc();};
                            bool read=false;
                            if constexpr(quick)read=packed&&!keep&&bits.unitDC(prediction,c);
#ifdef MVS_PATH_COUNTS
                            ++paths.parsed;
                            paths.dc+=quick&&packed&&!keep;
                            paths.units+=read;
#endif
                            if(!read){
                                for(int k:{64,128})
                                    c[k]=keep?prediction[k]:std::int16_t((prediction[k]/2-dc())*2);
                                c[0]=std::int16_t(prediction[0]-dc());
                            }
                            if constexpr(quick){
#ifdef MVS_TAB_REPLAY
                                if(denseCodes){
                                    const bool hit=bits.denseBand(c,ref.threshold);
#ifdef MVS_WINDOW_TRIAL
                                    ++testedBands;
                                    decodedBands+=unsigned(hit);
#endif
                                    if(!hit)bits.groupLuma(c,ref.threshold);
                                }else if(wideCodes)bits.wideLuma(c,ref.threshold);
                                else if(kernel.fastStages)bits.groupLuma(c,ref.threshold);
                                else
#endif
                                if(packed)bits.shortLuma<true>(c,ref.threshold);
                                else bits.shortLuma(c,ref.threshold);
                            }else bits.luma(c,ref.threshold);
#ifdef MVS_TRIAL_PROFILE
                            if(timed){cost.samples++;cost.bits+=Cost::elapsed(stamp);stamp=Cost::Timer::now();}
#endif
#if defined(__AVX2__) && !defined(MVS_SCALAR)
                            if(narrow){
                                // The reference stores the low byte, including negative
                                // and out-of-range values. Mask before saturating pack.
                                const auto mask=_mm256_set1_epi16(255);
                                for(int k=0;k<64;k+=32){
                                    auto a0=_mm256_loadu_si256(reinterpret_cast<const __m256i*>(c.data()+k));
                                    auto a1=_mm256_loadu_si256(reinterpret_cast<const __m256i*>(c.data()+k+16));
                                    auto b0=_mm256_packus_epi16(_mm256_and_si256(a0,mask),_mm256_and_si256(a1,mask));
                                    _mm256_storeu_si256(reinterpret_cast<__m256i*>(ref.y.data()+k),
                                        _mm256_permute4x64_epi64(b0,0xd8));
                                }
                            }else
#endif
                            for(int k=0;k<64;k++)ref.y[k]=std::int8_t(c[k]);
                            ref.cb=std::int8_t(c[64]);ref.cr=std::int8_t(c[128]);ref.valid=1;
#ifdef MVS_TRIAL_PROFILE
                            if(timed)cost.refs+=Cost::elapsed(stamp);
#endif
#ifndef MVS_FAST_LUMA
                            prediction=c;
#endif
                            if(active){enqueue(t,c);write=false;}
                            else {kernel.render(c,pixels);previousDct=pixels;}
                        }
                        prevRef=at;break;
                    }
                    case 6:load(bits.get(16),pixels);break;
                    case 7:load(cursor+1,pixels);break;
                }
                if(write)put(t,pixels);
                previous=t;
            }
        }
        require(tags.get(8)==109&&bits.get(8)==109,"full marker");
#ifdef MVS_RUN_REPLAY
        if(runMode==3)flushSpans();
#endif
        if(defer&&!copies.empty())drainCopies();
    }
    static int step(Bits& b,int base){
        if(base)return base+(base>0?1:-1)*b.get();
        if(!b.get())return 0;
        return b.get()?-1:1;
    }
    bool refine(Rect t,const Ref& ref,Bits& bits,int crCount,int cbCount,Pixels& px){
#ifdef MVS_TRIAL_PROFILE
        const bool timed=cost.sample();
        auto stamp=timed?Cost::Timer::now():Cost::Time{};
#endif
        require(ref.valid!=0,"missing baseline");
#ifdef MVS_WINDOW_TRIAL
        ++refinements;
#endif
#ifdef MVS_PATH_COUNTS
        ++paths.refined;
        paths.narrow+=active&&sparse&&!crCount&&!cbCount;
#endif
        Tile c{};
        c[0]=ref.y[0];
        const int last=bits.get(6);
        const int threshold=ref.threshold;
        int prev=1;
#ifdef MVS_TAB_REPLAY
        const bool unchanged=kernel.rapid&&threshold>=15&&last>=8&&last<threshold&&bits.zeroRun(last);
#ifdef MVS_WINDOW_TRIAL
        // Count tiles once, even if several groups are decoded.
        bool usedGroup=false;
#endif
        bool flat=false;
        if(!prefixes.empty()&&((t.x|t.y)&7)==0){
            auto& prefix=prefixes[index(t)];
            flat=unchanged&&t.w==8&&t.h==8&&crCount&&cbCount&&bits.sameChroma();
            if(flat&&prefix==last){
                // Pixel contents already match. Still perform the complete
                // cache insertion in wire order, including circular wrap.
                if(++latest==slots)latest=1;
                ++inserted;++reused;
                auto& e=cache[latest];e.fill(0);
                std::copy_n(ref.y.begin(),last+1,e.begin());
                e[64]=ref.cr;e[79]=ref.cb;
                return false;
            }
            prefix=flat?byte(last):0;
        }
        if(unchanged){
            int j=0;
            for(;j+15<=last;j+=16){
                auto v=_mm_loadu_si128(reinterpret_cast<const __m128i*>(ref.y.data()+j));
                _mm256_storeu_si256(reinterpret_cast<__m256i*>(c.data()+j),_mm256_cvtepi8_epi16(v));
            }
            for(;j<=last;++j)c[j]=ref.y[j];
        }else
#endif
        for(int i=threshold==0?0:1;i<=last;i++){
#ifdef MVS_TAB_REPLAY
            // With threshold >=15, zero is an unchanged residual for both
            // zero and signed coefficients. Never consume across a boundary.
            if(fastPartial&&threshold>=15&&i+7<threshold&&i+7<=last){
                if(groupedResiduals&&bits.steps8(ref.y.data()+i,c.data()+i)){
#ifdef MVS_WINDOW_TRIAL
                    if(!usedGroup){++groupTiles;usedGroup=true;}
#endif
                    i+=7;prev+=8;
                    continue;
                }
                if(bits.skipFour()){
                    const auto v=_mm_loadl_epi64(reinterpret_cast<const __m128i*>(ref.y.data()+i));
                    _mm_storeu_si128(reinterpret_cast<__m128i*>(c.data()+i),_mm_cvtepi8_epi16(v));
                    i+=7;prev+=8;
                    continue;
                }
            }
#endif
            const int base=prev<64?ref.y[prev]:0;
            ++prev;
            int v;
            if(i<threshold&&threshold>=15)v=step(bits,base);
            else if(!base)v=bits.dc();
            else{
                const int n=threshold<15?(i<threshold?3:4):3;
                v=base+(base>0?1:-1)*bits.get(n);
            }
            c[i]=std::int8_t(v);
        }
#ifdef MVS_TAB_REPLAY
        if(flat){c[128]=ref.cr;c[64]=ref.cb;}
        else
#endif
        {
            c[128]=std::int8_t(step(bits,ref.cr));
#ifdef MVS_TAB_REPLAY
            const bool shortAC=quickChroma||fastPartial;
#else
            const bool shortAC=quickChroma;
#endif
            if(shortAC)bits.chroma<true>(&c[128],crCount);
            else bits.chroma(&c[128],crCount);
            c[64]=std::int8_t(step(bits,ref.cb));
            if(shortAC)bits.chroma<true>(&c[64],cbCount);
            else bits.chroma(&c[64],cbCount);
        }
#ifdef MVS_TRIAL_PROFILE
        if(timed){cost.samples++;cost.bits+=Cost::elapsed(stamp);}
#endif
        if(active)enqueue(t,c);else kernel.render(c,px);
#ifdef MVS_TRIAL_PROFILE
        if(timed)stamp=Cost::Timer::now();
#endif
        if(threshold==0){
            for(int j=63;j>=1;j--)c[j]=c[j-1];
            c[0]=ref.y[0];
        }
        if(sparse&&threshold!=0&&!last&&!crCount&&!cbCount){
            if(++latest==slots)latest=1;
            ++inserted;
            auto& e=cache[latest];
            e.fill(0);e[0]=std::int8_t(c[0]);e[64]=std::int8_t(c[128]);e[79]=std::int8_t(c[64]);
        }
#ifdef MVS_TAB_REPLAY
        else if(fastPartial){
            if(++latest==slots)latest=1;
            ++inserted;
            auto& e=cache[latest];
            const auto mask=_mm256_set1_epi16(255);
            for(int k=0;k<64;k+=32){
                auto x=_mm256_loadu_si256(reinterpret_cast<const __m256i*>(c.data()+k));
                auto y=_mm256_loadu_si256(reinterpret_cast<const __m256i*>(c.data()+k+16));
                auto v=_mm256_packus_epi16(_mm256_and_si256(x,mask),_mm256_and_si256(y,mask));
                _mm256_storeu_si256(reinterpret_cast<__m256i*>(e.data()+k),_mm256_permute4x64_epi64(v,0xd8));
            }
            if(kernel.rapid){
                auto save16=[&](int offset,int plane){
                    const auto v=_mm256_and_si256(mask,_mm256_loadu_si256(reinterpret_cast<const __m256i*>(c.data()+plane)));
                    const auto packed=_mm_packus_epi16(_mm256_castsi256_si128(v),_mm256_extracti128_si256(v,1));
                    _mm_storeu_si128(reinterpret_cast<__m128i*>(e.data()+offset),packed);
                };
                save16(64,128);
                save16(79,64); // Overwrite the sixteenth Cr value with Cb[0].
                for(int k=16;k<20;k++)e[79+k]=std::int8_t(c[64+k]);
            }else{
                for(int k=0;k<15;k++)e[64+k]=std::int8_t(c[128+k]);
                for(int k=0;k<20;k++)e[79+k]=std::int8_t(c[64+k]);
            }
        }
#endif
        else store(c);
#ifdef MVS_TRIAL_PROFILE
        if(timed)cost.refs+=Cost::elapsed(stamp);
#endif
        return true;
    }
    Rect partial(Rect area,Bytes payload){
#ifdef MVS_TAB_REPLAY
        if((area.x|area.y)&7)forget(area);
#endif
        require(payload.size()>=6,"short partial");
        Bits bits(payload.subspan(3));
        Rect damage{};
        const int n=((area.w+7)/8)*((area.h+7)/8);
#ifdef MVS_PATH_COUNTS
        paths.partial+=n;
#endif
        Pixels pixels{};
        for(int i=0;i<n;i++){
            if(sparse&&n-i>=4&&bits.skipFour()){
#ifdef MVS_PATH_COUNTS
                paths.skipped+=4;
#endif
                i+=3;continue;
            }
            int type=bits.get(2);
            if(!type)continue;
            Rect t=tile(area,i);
            auto& ref=refs[index(t)];
#ifdef MVS_TAB_REPLAY
            if(type!=1&&!prefixes.empty())prefixes[index(t)]=0;
#endif
            if(type==2){
                if(ref.source<0||ref.generation!=refs[ref.source].generation)continue;
                // The previous full update can have a different pixel grid.
                // All later writes are to the right in this row or below it.
                // An earlier source is safe. Ordered also permits the source
                // to meet its OWN tile: that tile is written only by this copy,
                // with the original row order and memmove inside copyPixels.
                // Neither mode may cross a later write. Chained reads use FIFO.
                const bool past=partialCopies!=PartialCopies::Immediate&&
                    (ref.sy+t.h<=t.y||(ref.sy<=t.y&&
                        (partialCopies==PartialCopies::Ordered?ref.sx<=t.x:ref.sx+t.w<=t.x)));
                copy(t,ref.sx,ref.sy,past);
            }else{
                if(type==1){
                    if(refine(t,ref,bits,std::min<int>(64,payload[1]),std::min<int>(64,payload[2]),pixels)&&!active)put(t,pixels);
                }else{
                    load(bits.get()?cursor+1:bits.get(16),pixels);
                    put(t,pixels);
                }
            }
            damage.include(t);
        }
        require(bits.get(24)==0x6d7673,"partial marker");
        if(!copies.empty())drainCopies();
        return damage;
    }
public:
#ifdef MVS_TAB_REPLAY
    bool fastPartial=false;
    bool groupedResiduals=false;
    bool wideCodes=false;
    bool denseCodes=false;
    void fastStages(bool enable){kernel.fastStages=enable;}
    void rapidMode(bool enable){kernel.rapid=enable;}
    void trackPrefixes(){prefixes.assign(refs.size(),byte(0));}
    std::uint64_t prefixHits()const{return reused;}
#ifdef MVS_WINDOW_TRIAL
    std::uint64_t refinedTiles()const{return refinements;}
    std::uint64_t groupedTiles()const{return groupTiles;}
    auto bandCounts()const{return std::pair{testedBands,decodedBands};}
#endif
#endif
    Decoder(int w,int h,TileSink* workers=nullptr,bool packCodes=false,bool skipEmpty=false,bool fastChroma=false,
            bool batch=false,PartialCopies partial=PartialCopies::Immediate):
        width(w),height(h),stride((w+7)/8),team(workers),packed(packCodes),sparse(skipEmpty),quickChroma(fastChroma),
        batchCopies(batch),partialCopies(partial){
        require(w>0&&h>0&&w<=5120&&h<=2880,"frame size");
        fb.resize(std::size_t(w)*h*4);refs.resize(stride*((h+7)/8));cache.resize(slots);
        constexpr byte defaults[64]={
            16,11,11,14,24,22,24,33,11,12,11,11,26,18,19,23,
            13,13,14,24,20,21,22,28,13,17,14,21,23,25,34,34,
            17,22,18,25,31,32,34,44,24,20,17,27,35,40,44,54,
            30,35,28,30,34,44,54,64,35,30,33,38,45,55,65,75};
        constexpr byte corner[5][5]={
            {19,19,24,47,76},{19,21,26,66,99},{24,26,56,99,99},
            {47,66,99,99,99},{76,99,99,99,99}};
        int p=0;
        for(int d=0;d<15;d++)for(int k=0;k<8;k++){
            int y=d%2?k:7-k,x=d-y;
            if(x>=0&&x<8)kernel.zig[p++]=byte(y*8+x);
        }
        for(int i=0;i<64;i++){
            kernel.luma[i]=defaults[i];
            kernel.chroma[i]=i/8<5&&i%8<5?corner[i/8][i%8]:99;
        }
    }
    // Raw and inflated Zlib pixels share the framebuffer with MVS motion
    // copies. They do not advance the MVS tile cache or the DCT predictors.
    Rect importBGRA(Rect r,Bytes pixels){
        require(!failed,"session invalid");
        failed=true;
        require(r.x>=0&&r.y>=0&&r.w>0&&r.h>0&&r.w<=width-r.x&&r.h<=height-r.y&&
            pixels.size()==std::size_t(r.w)*r.h*4,"pixel input");
#ifdef MVS_TAB_REPLAY
        forget(r);
#endif
        for(int y=0;y<r.h;y++){
            auto* out=&fb[4*((r.y+y)*width+r.x)];
            const auto* in=&pixels[4*y*r.w];
            for(int x=0;x<r.w;x++,out+=4,in+=4){
                out[0]=in[2];out[1]=in[1];out[2]=in[0];out[3]=255;
            }
        }
        failed=false;
        return r;
    }
    // Only defer the pixel writes. Parse in wire order, retaining the
    // per-rectangle predictor lifetime and cache writes. copy() drains the
    // team before reading even a source outside its own rectangle.
    template<class Input> bool canFullGroup(std::span<const Input> group)const{
        require(!failed,"session invalid");
        if(!team||group.size()<2||group.size()>64)return false;
        int pixels=0;
        for(std::size_t i=0;i<group.size();++i){
            const auto& u=group[i];
            const auto a=u.area;
            if(u.raw||u.data.empty()||u.data.size()>(32u<<20)||u.data[0]!=0||
               a.x<0||a.y<0||a.w<=0||a.h<=0||a.w>width-a.x||a.h>height-a.y||
               ((a.x|a.y|a.w|a.h)&7))return false;
            for(std::size_t j=0;j<i;++j){
                const auto b=group[j].area;
                if(a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h)return false;
            }
            pixels+=a.w*a.h;
        }
        return pixels>=512*512;
    }
    template<class Input> bool tryFullGroup(std::span<const Input> group){
        if(!canFullGroup(group))return false;
        // A false result always precedes mutation. A parse error instead
        // invalidates the stream, exactly as for a single rectangle.
        failed=true;
        active=team;
        try{
            active->fullUpdate(true);
            for(const auto& u:group){
                if(active->shortCodes())full<true>(u.area,u.data);
                else full<false>(u.area,u.data);
            }
        }catch(...){
            active->finish();active=nullptr;
            throw;
        }
        active->finish();active=nullptr;
        failed=false;
        return true;
    }
    Rect decode(Rect area,Bytes payload){
        // A failed update may have mutated predictor state. Never publish it
        // and never continue this stream after a decoding error.
        require(!failed,"session invalid");
        failed=true;
        require(!payload.empty()&&payload.size()<=(32u<<20),"size");
        Rect damage{};
        if(payload[0]==2){
            require(payload.size()==129,"quantization");
#ifdef MVS_TAB_REPLAY
            std::fill(prefixes.begin(),prefixes.end(),byte(0));
#endif
            std::copy_n(payload.data()+1,64,kernel.luma);
            std::copy_n(payload.data()+65,64,kernel.chroma);
        }else{
            require(area.x>=0&&area.y>=0&&area.w>0&&area.h>0&&
                area.w<=width-area.x&&area.h<=height-area.y,"rectangle");
#ifdef MVS_TEST
            active=team; // Also run the small differential vectors through the team.
#else
            active=area.w*area.h>=512*512?team:nullptr;
#endif
            try{
                // A refinement with both chroma limits zero has no chroma AC.
                // enqueue() copies all 64 luma coefficients before cache remapping.
                const bool dcChroma=sparse&&payload.size()>=6&&payload[0]==1&&!payload[1]&&!payload[2];
                if(active)active->fullUpdate(payload[0]==0||dcChroma);
                if(payload[0]==0){
                    if(active&&active->shortCodes())full<true>(area,payload,batchCopies);
                    else full<false>(area,payload,batchCopies);
                    damage=area;
                }
                else if(payload[0]==1)damage=partial(area,payload);
                else require(false,"unknown update");
            }catch(...){
                if(active)active->finish();
                copies.clear();
                throw;
            }
            if(active)active->finish();
            active=nullptr;
        }
        failed=false;
        return damage;
    }
    // Round outward to complete 2x2 cells. Unchanged neighbours come from
    // the original framebuffer even when an odd-sized tile changed.
    Rect publish(Rect r,std::span<byte> output,bool half)const{
        require(!failed,"session invalid");
        const int w=half?(width+1)/2:width,h=half?(height+1)/2:height;
        require(output.size()>=std::size_t(w)*h*4,"output capacity");
        if(!r.w)return {};
        require(r.x>=0&&r.y>=0&&r.w>0&&r.h>0&&r.w<=width-r.x&&r.h<=height-r.y,"damage");
        Rect box=half?Rect{r.x/2,r.y/2,(r.x+r.w+1)/2-r.x/2,(r.y+r.h+1)/2-r.y/2}:r;
        for(int j=box.y;j<box.y+box.h;j++){
            auto* dst=&output[4*(j*w+box.x)];
            int row=half?2*j:j;
            const byte* top=&fb[4*(row*width+(half?box.x*2:box.x))];
            const byte* bottom=row+1<height?top+4*width:top;
            for(int i=0;i<box.w;i++,dst+=4){
                if(half){
                    const int dx=2*(box.x+i)+1<width?4:0;
                    for(int k=0;k<3;k++){
                        int a=i*8+2-k;
                        dst[k]=byte((top[a]+top[a+dx]+bottom[a]+bottom[a+dx]+2)/4);
                    }
                }else{dst[0]=top[4*i+2];dst[1]=top[4*i+1];dst[2]=top[4*i];}
                dst[3]=255;
            }
        }
        return box;
    }
    // The owner must finish copying before decoding another rectangle.
    Bytes frame() const {require(!failed,"session invalid");return fb;}
#if defined(MVS_TEST) || defined(MVS_STATE_CHECK)
    Bytes pixels()const{return fb;}
    const auto& descriptors()const{return refs;}
    const auto& entries()const{return cache;}
    int lastWrite()const{return latest;}
    int lastRead()const{return cursor;}
    std::uint64_t writes()const{return inserted;}
#endif
};
} // namespace mvs
