#pragma once
#include "present.hpp"
#ifdef MVS_TILE_TEAM
#include "tiles.hpp"
#endif
#include <thread>

namespace latest {
using namespace mvs;
using U32=std::uint32_t;
struct Input { Rect area; bool raw; Bytes data; };
struct SubmitTrace {
    Clock::time_point enter,locked,admitted;
    Clock::duration mvs{},raw{};
    bool inspect=false;
    int groupState=0; // 0 excluded, 1 eligible baseline, 2 actually grouped
};
struct DisplayTrace {
    Clock::time_point begin,copy,copied,scale,scaled;
    Clock::time_point requestRead{},accepted{},eligible{};
    U32 requestedAt=0;
};
struct Output {
    U32 serial=0, gap=0;
    DisplayTrace trace{};
    std::vector<Rect> boxes;
    // Packed RGBA rectangles in boxes order. No row padding or stale pixels.
    std::vector<byte> bytes;
};
struct Counters {
    std::uint64_t frames=0,rectangles=0,draws=0,unchanged=0,merged=0,bytes=0,snapshotBytes=0;
    std::uint64_t concurrent=0,fast=0,medium=0,large=0;
};

// One producer owns the codec. One consumer owns the presentation shadow.
// No queue of bitmaps. A display credit permits at most one outstanding patch.
class Latest {
    static constexpr int cell=32;
    const int w,h,nx,ny;
    const bool half;
#ifdef MVS_TILE_TEAM
    TileTeam team;
#endif
    Decoder decoder;
    std::vector<byte> dirty,shadow;
    const bool bounded,timed,priority,grouped;
    Clock::time_point requestRead{},accepted{},eligible{};
    U32 requestedAt=0;
    std::vector<int> first,right;
    int touched=0;
    std::mutex mu;
    std::condition_variable cv;
    bool want=false,closed=false,rendering=false,waiting=false,force=false;
    U32 seq=0,seen=0;
    Counters stats{};
    Clock::time_point last{},due{};
    int gap=0;
    void mark(Rect r){
        if(!r.w||!r.h)return;
        for(int y=r.y/cell;y<=(r.y+r.h-1)/cell;y++){
            if(bounded){
                first[y]=std::min(first[y],r.x/cell);
                right[y]=std::max(right[y],(r.x+r.w-1)/cell+1);
            }
            for(int x=r.x/cell;x<=(r.x+r.w-1)/cell;x++){
                auto& flag=dirty[y*nx+x];
                if(!flag){flag=1;touched++;}
            }
        }
    }
    // Exact comparison avoids hash collisions. Copy only changed cells.
    // Source ownership stays under the mutex only through this step.
    bool different(Bytes fb,int x,int y)const{
        if(force)return true;
        const int count=std::min(cell,w-x)*4,rows=std::min(cell,h-y);
        for(int j=0;j<rows;j++){
            const int at=4*((y+j)*w+x);
            if(std::memcmp(&shadow[at],&fb[at],count)!=0)return true;
        }
        return false;
    }
    void save(Bytes fb,Rect r){
        stats.snapshotBytes+=4ull*r.w*r.h;
        if(r.w==w){
            const int at=4*r.y*w;
            std::memcpy(shadow.data()+at,fb.data()+at,4*r.w*r.h);
            return;
        }
        for(int j=0;j<r.h;j++){
            const int at=4*((r.y+j)*w+r.x);
            std::memcpy(shadow.data()+at,fb.data()+at,4*r.w);
        }
    }
#ifdef MVS_TAB_REPLAY
    #include "snapshot-89-15.hpp"
    #include "half-89-17.hpp"
#endif
    void snapshot(Output& out){
        auto fb=decoder.frame();
#ifdef MVS_TAB_REPLAY
        if(slim){captureHalf(out,fb);return;}
#endif
        out.boxes.clear();
        bool all=false;
        for(int j=0;j<ny;j++){
            int left=-1;
            const int end=bounded&&!force?right[j]:nx;
            for(int i=bounded&&!force?first[j]:0;i<=end;i++){
                const bool changed=i<end&&(force||dirty[j*nx+i])&&different(fb,i*cell,j*cell);
                if(changed){if(left<0)left=i;continue;}
                if(left<0)continue;
                const int l=left*cell,t=j*cell;
                Rect r{l,t,std::min(w,i*cell)-l,std::min(h-t,cell)};
                if(!all){
                    auto& boxes=out.boxes;
                    if(!boxes.empty()&&boxes.back().x==r.x&&boxes.back().w==r.w&&
                       boxes.back().y+boxes.back().h==r.y)boxes.back().h+=r.h;
                    else if(boxes.size()<512)boxes.push_back(r);
                    else all=true;
                }
                left=-1;
            }
            if(bounded){first[j]=nx;right[j]=0;}
        }
        if(all)out.boxes.assign(1,{0,0,w,h});
        if(timed)out.trace.copy=Clock::now();
#ifdef MVS_TAB_REPLAY
        if(fuse)prepareRows(out,fb);
        else
#endif
        for(auto r:out.boxes)save(fb,r);
        if(timed)out.trace.copied=Clock::now();
        std::fill(dirty.begin(),dirty.end(),byte(0));
        force=false;touched=0;
    }
    void pack(Output& out){
#ifdef MVS_TAB_REPLAY
        if(slim){packHalf(out);return;}
#endif
        const int div=half?2:1;
        std::size_t size=0,start=0;
        for(auto r:out.boxes)size+=4*((r.w+div-1)/div)*((r.h+div-1)/div);
        out.bytes.resize(size);
        for(auto& r:out.boxes){
            Rect dst{r.x/div,r.y/div,(r.w+div-1)/div,(r.h+div-1)/div};
            byte* target=out.bytes.data()+start;
            start+=dst.w*dst.h*4;
            for(int j=0;j<dst.h;j++){
                int y=r.y+div*j;
                const byte* a=&shadow[4*(y*w+r.x)];
                if(!half){
                    std::memcpy(target,a,r.w*4);
                    for(int i=3;i<r.w*4;i+=4)target[i]=255;
                    target+=r.w*4;continue;
                }
                const byte* b=y+1<h?a+w*4:a;
                reduce(a,b,target,r.w);
                target+=4*dst.w;
            }
            r=dst;
        }
    }
    bool ready()const {return want&&seq!=seen&&Clock::now()>=due;}
public:
    Latest(int width,int height,bool reduced,bool narrow=false,bool trace=false,bool tuned=false,bool lean=false,bool prefer=false,bool group=false,
           bool packed=false,bool sparse=false,bool chroma=false,bool batchCopies=false,
           PartialCopies partial=PartialCopies::Immediate):w(width),h(height),nx((w+31)/32),ny((h+31)/32),
        half(reduced),
#ifdef MVS_TILE_TEAM
        team(tuned?std::min(3u,TileTeam::defaultThreads()):TileTeam::defaultThreads(),512,tuned?(lean?6:3):0),
        decoder(w,h,&team,packed,sparse,chroma,batchCopies,partial),
#else
        decoder(w,h,nullptr,packed,sparse,chroma,batchCopies,partial),
#endif
        dirty(nx*ny),shadow(4*w*h),bounded(narrow),timed(trace),priority(prefer),grouped(group),first(ny,nx),right(ny,0){}
    Latest(const Latest&)=delete;
#ifdef MVS_WINDOW_TRIAL
    // Single producer reads these after submit. Neither display nor tile
    // workers write prediction or reuse state.
    auto tileCounts()const{return std::pair{decoder.refinedTiles(),decoder.prefixHits()};}
    auto groupedTiles()const{return decoder.groupedTiles();}
    auto bandCounts()const{return decoder.bandCounts();}
#endif
#ifdef MVS_PHASE_REPLAY
    // Differential test only. The standalone driver has no display thread.
    bool takeForComparison(Output& out){
        if(!seen)force=true;
        snapshot(out);seen=seq;
        if(!prepared)pack(out);
        return prepared;
    }
#endif
#ifdef MVS_TAB_REPLAY
    void scheduleReplay(bool wide,bool split,bool dense){
        require(!seq&&slim&&decoder.groupedResiduals,"isolated timing replay");
        decoder.wideCodes=wide;
        decoder.denseCodes=dense;
        team.splitBatches(split);
    }
    void replayMode(bool spans,bool partial,bool fast=false,bool join=false,bool rapid=false,bool stageHalf=false,bool reuse=false,bool groupSteps=false){
        require(!seq&&!slim&&(!stageHalf||half),"replay configuration");
        decoder.rapidMode(rapid);
        decoder.groupedResiduals=groupSteps;
        if(reuse){require(rapid,"prefix mode");decoder.trackPrefixes();}
        slim=stageHalf;
        if(slim){
            taken.resize(nx*ny);
            stage.resize(4*((w+1)/2)*((h+1)/2));
            std::vector<byte>(stage.size()).swap(shadow);
        }
        fuse=join&&half;
        decoder.runMode=spans?3:0;
        decoder.fastPartial=partial;
        decoder.fastStages(fast);
    }
#endif
    // Called only with *complete* RFB messages. A malformed last rectangle
    // poisons the stream, even if preceding rectangles were already decoded.
    void submit(std::span<const Input> update,SubmitTrace* trace=nullptr){
        if(trace)trace->enter=Clock::now();
        std::unique_lock lock(mu);
        if(trace)trace->locked=Clock::now();
        // A display consumer returning from pack/write may still be trying
        // to take mu. A paid, due snapshot can take precedence even then.
        cv.wait(lock,[&]{return closed||(!priority&&!waiting)||!ready();});
        if(trace)trace->admitted=Clock::now();
        require(!closed,"closed");
        try{
            require(!update.empty()&&update.size()<=512&&seq<0xffffffffu,"update count");
            std::uint64_t area=0;
            if(rendering)stats.concurrent++;
            for(const auto& u:update){
                auto r=u.area;
                require(r.x>=0&&r.y>=0&&r.w>=0&&r.h>=0&&r.w<=w-r.x&&r.h<=h-r.y,"bounds");
                area+=std::uint64_t(r.w)*r.h;
                require(area<=2ull*w*h,"frame area");
            }
            auto pending=update;
            if(grouped||(trace&&trace->inspect)){
                // At most one group per message. Keep a trailing raw marker
                // ordered after all completed pixel writes.
                auto body=update.first(update.size()-(update.back().raw?1:0));
                const auto before=trace?Clock::now():Clock::time_point{};
                if(grouped&&decoder.tryFullGroup(body)){
                    if(trace)trace->groupState=2;
                    if(trace)trace->mvs+=Clock::now()-before;
                    for(const auto& u:body)mark(u.area);
                    pending=update.subspan(body.size());
                }else if(!grouped&&decoder.canFullGroup(body))trace->groupState=1;
            }
            for(const auto& u:pending){
                auto r=u.area;
                const auto before=trace?Clock::now():Clock::time_point{};
                auto damage=u.raw?decoder.importBGRA(r,u.data):decoder.decode(r,u.data);
                if(trace)(u.raw?trace->raw:trace->mvs)+=Clock::now()-before;
                mark(damage);
            }
            stats.rectangles+=update.size();
            // The deadline is anchored to the last take. A stream of new
            // changes cannot postpone it. Small edits wake a resting screen.
            if(seq==seen){
                gap=interval(touched,nx*ny);
                due=last+Ms(gap);
                if(timed)eligible=std::max(due,Clock::now());
            }
            ++seq;++stats.frames;
        }catch(...){closed=true;cv.notify_all();throw;}
        cv.notify_all();
    }
    static int interval(int changed,int total){
        return changed*100<=total*2?4:(changed*4<total?8:16);
    }
    void request(Clock::time_point readAt={}){
        std::lock_guard lock(mu);
        require(!closed&&!want,"unexpected display credit");
        if(timed){
            requestRead=readAt;
            accepted=Clock::now();
            requestedAt=seq;
        }
        want=true;
        cv.notify_all();
    }
    // No presentation work or credit required for inactive tabs. The codec
    // keeps receiving the full stream and retains the union of changed cells.
    void cancel(){
        std::lock_guard lock(mu);want=false;cv.notify_all();
    }
    void stop(){
        std::lock_guard lock(mu);closed=true;cv.notify_all();
    }
    Counters counters(){std::lock_guard lock(mu);return stats;}
    // Always finish the previous callback before accepting another patch.
    // CPU scaling, pipe writes and the consumer may overlap the next decode.
    template<class Present> void serve(Present present){
        PresentationWait wait;
        Output out;
        out.bytes.reserve(std::size_t(half?(w+1)/2:w)*(half?(h+1)/2:h)*4);
        out.boxes.reserve(512);
        for(;;){
            {
                std::unique_lock lock(mu);
                waiting=true;
                while(!closed&&!ready()){
                    if(want&&seq!=seen)wait.until(cv,lock,due);
                    else cv.wait(lock);
                }
                waiting=false;
                if(closed)return;
                if(!seen)force=true;
                if(timed){
                    out.trace.begin=Clock::now();
                    out.trace.requestRead=requestRead;
                    out.trace.accepted=accepted;
                    out.trace.eligible=eligible;
                    out.trace.requestedAt=requestedAt;
                }
                snapshot(out);
                stats.merged+=seq-seen-1;
                out.serial=seen=seq;out.gap=U32(gap);
                last=Clock::now();want=false;rendering=true;
                if(gap==4)stats.fast++;else if(gap==8)stats.medium++;else stats.large++;
                cv.notify_all();
            }
            if(timed)out.trace.scale=Clock::now();
#ifdef MVS_TAB_REPLAY
            if(!prepared)
#endif
            pack(out);
            if(timed)out.trace.scaled=Clock::now();
            const auto outputSize=out.bytes.size();
            present(out);
            {
                std::lock_guard lock(mu);
                rendering=false;
                if(!outputSize)stats.unchanged++;else stats.draws++;
                stats.bytes+=outputSize;
#ifdef MVS_TAB_REPLAY
                if(slim)stats.snapshotBytes+=outputSize;
#endif
            }
        }
    }
};
} // namespace latest
