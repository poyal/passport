#pragma once
#include "../offline-64/decoder.hpp"
#include <array>
#include <memory>
#include <thread>
#include <mutex>
#include <condition_variable>

namespace mvs {
// Only the final coefficient -> pixels transform is independent. The producer
// alone reads bits, changes predictors, advances caches and resolves copies.
// A fixed number of reusable batches bounds memory even under sustained load.
class TileTeam final:public TileSink {
    struct Job {
        Tile coefficients;
        byte* target;
        int w,h;
    };
    struct Block {
        Job jobs[512];
        Kernel* kernel;
        int size,stride;
    };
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

    static void render(Block& block){
        Pixels tile;
        for(int j=0;j<block.size;j++){
            const Job& job=block.jobs[j];
            block.kernel->render(job.coefficients,tile);
            for(int y=0;y<job.h;y++){
                byte* target=job.target+y*block.stride;
                auto* row=&tile[32*y];
                int bytes=job.w*4;
                for(;bytes>=32;bytes-=32,target+=32)std::memcpy(target,row,32);
                if(bytes)std::memcpy(target,row,bytes);
            }
        }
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
            {
                std::lock_guard lock(mu);
                freeList[available++]=b;
            }
            space.notify_one();
        }
    }
    void start(){
        blocks.reset(new Block[capacity]);
        for(int i=0;i<capacity;i++)freeList[available++]=&blocks[i];
        unsigned n=std::clamp(std::thread::hardware_concurrency()/3,1u,4u);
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
    void push(Kernel& kernel,const Tile& tile,byte* dst,int stride,int w,int h,bool repeat)override{
        if(!writing){
            if(!blocks)start();
            std::unique_lock lock(mu);
            space.wait(lock,[&]{return available>0;});
            writing=freeList[--available];
            writing->size=0;writing->kernel=&kernel;writing->stride=stride;
        }
        if(repeat&&writing->size){
            Job& prev=writing->jobs[writing->size-1];
            // Only consecutive equal tiles on the same scan line can fuse.
            if(prev.target+4*prev.w==dst&&prev.w%8==0&&prev.h==h){prev.w+=w;return;}
        }
        writing->jobs[writing->size++]={tile,dst,w,h};
        if(writing->size==512)post();
    }
    void finish()override{
        if(!posted){
            if(writing){
                render(*writing);
                std::lock_guard lock(mu);
                freeList[available++]=writing;
                writing=nullptr;
            }
            return;
        }
        post();
        std::unique_lock lock(mu);
        space.wait(lock,[&]{return available==capacity;});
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
