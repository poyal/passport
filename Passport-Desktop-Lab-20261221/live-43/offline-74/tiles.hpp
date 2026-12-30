#pragma once
#include "../offline-64/decoder.hpp"
#include <array>
#include <memory>
#include <thread>
#include <mutex>
#include <condition_variable>
#include <variant>

namespace mvs {
// Only the final coefficient -> pixels transform is independent. The producer
// alone reads bits, changes predictors, advances caches and resolves copies.
// A fixed number of reusable batches bounds memory even under sustained load.
class TileTeam final:public TileSink {
    using Short=std::array<std::int16_t,66>;
    template<class T> struct Job {
        T coefficients;
        byte* target;
        int w,h;
    };
    template<class T> struct Jobs {
        // Each job is initialized before publication. Do not clear unused entries.
        Job<T> data[512];
        Jobs() noexcept {}
    };
    struct Block {
        std::variant<Jobs<Tile>,Jobs<Short>> jobs;
        Kernel* kernel;
        int size,stride;
        bool luma,rows;
#ifdef MVS_TAB_REPLAY
        void (*stripe)(void*,int,int) noexcept=nullptr;
        void* context=nullptr;
#endif
#ifdef MVS_PHASE_REPLAY
        // One owner per block. Read only after the whole team has drained.
        Cost drawTime{};
#endif
    };
    const unsigned threadCount;
    const int batch;
#ifdef MVS_TAB_REPLAY
    bool shortBatches=false;
#endif
    const int compact;
    bool luma=false;
    static constexpr int capacity=12;
    std::unique_ptr<Block[]> blocks;
    Block* freeList[capacity]{};
    Block* queue[capacity]{};
    int count=0,read=0,available=0;
    bool stopped=false;
    std::mutex mu;
    std::condition_variable ready,space;
    std::vector<std::thread> workers;
    Block* writing=nullptr;
    bool posted=false;
    bool waitingForSpace=false;

    // In full updates only, slots 0..63 contain Y and 64..65 contain Cb/Cr DC.
    // A partial update can have arbitrary chroma AC. It always uses render().
    template<class T> static void renderFull(Kernel& kernel,const T& c,Pixels& out,bool rows){
        byte y[64];
        const int b=Kernel::limit((int(c[64])*kernel.chroma[0]+4)>>3);
        const int r=Kernel::limit((int(c[65])*kernel.chroma[0]+4)>>3);
        // With zigzag positions 0 and 1 only, the first transform produces
        // eight equal rows. Preserve both 32-bit wraps and rounding steps.
        if(rows&&c[1]!=0&&kernel.zig[1]==1&&std::all_of(c.begin()+2,c.begin()+64,[](auto v){return !v;})){
            auto first=[&](int k){
                return std::bit_cast<std::int32_t>(std::uint32_t(int(c[k])*kernel.luma[k])*8192u+1024u)>>11;
            };
            const auto dc=std::uint32_t(first(0))*8192u+(1u<<17);
            const auto ac=std::uint32_t(first(1));
            for(int i=0;i<4;i++){
                auto v=ac*std::uint32_t(Kernel::basis[i][1]);
                Kernel::rgb(out.data()+4*i,Kernel::limit(std::bit_cast<std::int32_t>(dc+v)>>18),b,r);
                Kernel::rgb(out.data()+4*(7-i),Kernel::limit(std::bit_cast<std::int32_t>(dc-v)>>18),b,r);
            }
            for(int i=1;i<8;i++)std::memcpy(out.data()+32*i,out.data(),32);
            return;
        }
        const int l=kernel.plane(c.data(),kernel.luma,y);
        if(l>=0){
            byte color[4];Kernel::rgb(color,l,b,r);
            for(int i=0;i<64;i++)std::memcpy(out.data()+4*i,color,4);
        }
#if defined(MVS_FAST_LUMA) && defined(__AVX2__) && !defined(MVS_SCALAR)
        else Kernel::paintLuma(y,b,r,out);
#else
        else for(int i=0;i<64;i++)Kernel::rgb(out.data()+4*i,y[i],b,r);
#endif
    }
    template<class T> static void draw(Block& block,const Jobs<T>& jobs){
        Pixels tile;
        for(int j=0;j<block.size;j++){
            const auto& job=jobs.data[j];
#ifdef MVS_PHASE_REPLAY
            auto& c=block.drawTime;
            const bool timed=c.sample();
            auto start=timed?Cost::Timer::now():Cost::Time{};
#endif
            if constexpr(std::is_same_v<T,Short>)renderFull(*block.kernel,job.coefficients,tile,block.rows);
            else if(block.luma)renderFull(*block.kernel,job.coefficients,tile,false);
            else block.kernel->render(job.coefficients,tile);
#ifdef MVS_PHASE_REPLAY
            if(timed){c.bits+=Cost::elapsed(start);++c.samples;start=Cost::Timer::now();}
#endif
            for(int y=0;y<job.h;y++){
                byte* target=job.target+y*block.stride;
                auto* row=&tile[32*y];
                int bytes=job.w*4;
                for(;bytes>=32;bytes-=32,target+=32)std::memcpy(target,row,32);
                if(bytes)std::memcpy(target,row,bytes);
            }
#ifdef MVS_PHASE_REPLAY
            if(timed)c.copies+=Cost::elapsed(start);
#endif
        }
    }
    static void render(Block& block){
#ifdef MVS_TAB_REPLAY
        if(block.stripe){
            block.stripe(block.context,block.size,block.stride);
            block.context=nullptr;
            block.stripe=nullptr;
            return;
        }
#endif
        std::visit([&](const auto& jobs){draw(block,jobs);},block.jobs);
    }
    void run(){
        for(;;){
            Block* b;
            {
                std::unique_lock lock(mu);
                ready.wait(lock,[&]{return count||stopped;});
                if(!count)return;
                b=queue[read];read=(read+1)%capacity;
                --count;
            }
            render(*b);
            bool notify;
            {
                std::lock_guard lock(mu);
                freeList[available++]=b;
                notify=compact<6||waitingForSpace;
            }
            if(notify)space.notify_one();
        }
    }
    void start(){
        blocks.reset(new Block[capacity]);
        for(int i=0;i<capacity;i++)freeList[available++]=&blocks[i];
        unsigned n=threadCount;
        workers.reserve(n);
        for(unsigned i=0;i<n;i++)workers.emplace_back([this]{run();});
    }
    void post(){
        if(!writing)return;
        {
            std::lock_guard lock(mu);
            queue[(read+count)%capacity]=writing;
            count++;posted=true;
            writing=nullptr;
        }
        ready.notify_one();
    }
public:
#ifdef MVS_PHASE_REPLAY
    Cost collectDraw(){
        std::lock_guard lock(mu);
        Cost c;
        if(blocks){
            require(available==capacity,"unfinished phase");
            for(int i=0;i<capacity;++i){
                auto& d=blocks[i].drawTime;
                c.ops+=d.ops;c.samples+=d.samples;c.bits+=d.bits;c.copies+=d.copies;
                d.ops=d.samples=d.bits=d.copies=0;
            }
        }
        return c;
    }
#endif
    static unsigned defaultThreads(){return std::clamp(std::thread::hardware_concurrency()/3,1u,4u);}
#ifdef MVS_TAB_REPLAY
    // Reuse idle workers while the producer is excluded by the snapshot lock.
    // No references to the stack callback survive the completion barrier.
    template<class F> void stripes(F& draw){
        static_assert(std::is_nothrow_invocable_v<F&,int,int>);
        if(!blocks){draw(0,1);return;}
        const int lanes=int(threadCount)+1;
        {
            std::lock_guard lock(mu);
            require(!posted&&!writing&&!count&&available==capacity,"team not idle");
            for(int i=1;i<lanes;++i){
                auto b=freeList[--available];
                b->stripe=[](void* ctx,int lane,int total) noexcept {(*static_cast<F*>(ctx))(lane,total);};
                b->context=&draw;b->size=i;b->stride=lanes;
                queue[(read+count)%capacity]=b;++count;
            }
            posted=true;
        }
        ready.notify_all();
        draw(0,lanes);
        finish();
    }
#endif
    explicit TileTeam(unsigned threads=defaultThreads(),int jobs=512,int slim=0):
        threadCount(threads),batch(jobs),compact(slim){
        require(threads>=1&&threads<=6&&jobs>=64&&jobs<=512&&slim>=0&&slim<=6,"team limits");
    }
    bool shortCodes()const override{return compact>=3;}
#ifdef MVS_TAB_REPLAY
    void splitBatches(bool enabled){
        require(!blocks,"configure batches before use");
        shortBatches=enabled;
    }
#endif
    bool compactRefs()const override{return compact>=4;}
    void fullUpdate(bool full)override{luma=compact&&full;}
    void push(Kernel& kernel,const Tile& tile,byte* dst,int stride,int w,int h,bool repeat)override{
        if(!writing){
            if(!blocks)start();
            std::unique_lock lock(mu);
            waitingForSpace=true;
#if defined(MVS_TRIAL_PROFILE) || defined(MVS_PATH_COUNTS)
            const bool empty=available==0;
            auto blocked=empty?Cost::Timer::now():Cost::Time{};
#endif
            space.wait(lock,[&]{return available>0;});
#if defined(MVS_TRIAL_PROFILE) || defined(MVS_PATH_COUNTS)
            if(empty)cost.space+=Cost::elapsed(blocked);
#endif
            waitingForSpace=false;
            writing=freeList[--available];
            writing->size=0;writing->kernel=&kernel;writing->stride=stride;writing->luma=luma;
            writing->rows=compact>=5;
            if(luma&&compact>=2)writing->jobs.emplace<Jobs<Short>>();
            else writing->jobs.emplace<Jobs<Tile>>();
        }
        if(luma&&compact>=2)append(std::get<Jobs<Short>>(writing->jobs),tile,dst,w,h,repeat);
        else append(std::get<Jobs<Tile>>(writing->jobs),tile,dst,w,h,repeat);
    }
private:
    template<class T> void append(Jobs<T>& jobs,const Tile& tile,byte* dst,int w,int h,bool repeat){
        if(repeat&&writing->size){
            auto& prev=jobs.data[writing->size-1];
            // Only consecutive equal tiles on the same scan line can fuse.
            if(prev.target+4*prev.w==dst&&prev.w%8==0&&prev.h==h){prev.w+=w;return;}
        }
        auto& job=jobs.data[writing->size++];
        if(luma){
            std::copy_n(tile.begin(),65,job.coefficients.begin());
            job.coefficients[65]=tile[128];
        }else if constexpr(std::is_same_v<T,Tile>)job.coefficients=tile;
        job.target=dst;job.w=w;job.h=h;
#ifdef MVS_TAB_REPLAY
        if(writing->size==(shortBatches&&!luma?std::min(160,batch):batch))post();
#else
        if(writing->size==batch)post();
#endif
    }
public:
    void finish()override{
        if(!posted){
            if(writing){
#ifdef MVS_DETAIL_COUNTS
                auto begin=Cost::Timer::now();
#endif
                render(*writing);
#ifdef MVS_DETAIL_COUNTS
                ++details.inlineFlushes;
                details.inlineNs+=Cost::elapsed(begin);
#endif
                std::lock_guard lock(mu);
                freeList[available++]=writing;
                writing=nullptr;
            }
            return;
        }
        post();
        std::unique_lock lock(mu);
        waitingForSpace=true;
#if defined(MVS_TRIAL_PROFILE) || defined(MVS_PATH_COUNTS)
        auto blocked=Cost::Timer::now();
#endif
        space.wait(lock,[&]{return available==capacity;});
#if defined(MVS_TRIAL_PROFILE) || defined(MVS_PATH_COUNTS)
        cost.join+=Cost::elapsed(blocked);
#endif
        waitingForSpace=false;
        posted=false;
    }
    ~TileTeam(){
        finish();
        {
            std::lock_guard lock(mu);
            stopped=true;
        }
        ready.notify_all();
        for(auto& t:workers)t.join();
    }
};
} // namespace mvs
