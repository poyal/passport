// Included inside Decoder by the offline runner. Full updates only.
public:
    int runMode=0;
    std::uint64_t joined=0,horizontal=0,vertical=0;
private:
    struct PendingSpan {Rect to;int sx,sy;bool above,single;};
    std::vector<PendingSpan> spans;
    void paintSpan(Rect first,int pixels,bool above){
        for(int y=0;y<first.h;y++){
            auto dst=&fb[4*((first.y+y)*width+first.x)];
            const int bytes=4*pixels;
            if(above)std::memcpy(dst,dst-32*width,bytes);
            else{
                // Expand the left neighbour in disjoint, doubling steps.
                for(int done=0;done<bytes;){
                    const int len=std::min(32+done,bytes-done);
                    std::memcpy(dst+done,dst-32,len);
                    done+=len;
                }
            }
        }
    }
    void flushSpans(){
        if(spans.empty())return;
        drainCopies();
#ifdef MVS_PHASE_REPLAY
        const auto start=Cost::Timer::now();
#endif
        for(const auto& s:spans){
            if(s.single)copyPixels(s.to,s.sx,s.sy);
            else paintSpan(s.to,s.to.w,s.above);
        }
        spans.clear();
#ifdef MVS_PHASE_REPLAY
        cost.copies+=Cost::elapsed(start);
#endif
    }
    void queueSpan(PendingSpan span){
        spans.push_back(span);
        if(spans.size()==1024)flushSpans();
    }
    int copySpan(Rect area,int type,int i,int run,int lastDct,const Tile& prediction,Rect& previous){
        Rect first=tile(area,i);
        const bool above=type==2;
        // First-column and external reads retain the decoder's clipping rules.
        if(above?first.y==area.y:first.x==area.x){
            if(runMode!=3)return 0;
            const int at=index(first);
            auto& r=refs[at];
            r.generation=generation;r.source=at-(above?stride:1);
            r.sx=std::int16_t(above?first.x:previous.x);
            r.sy=std::int16_t(above?first.y-8:previous.y);
            // Preserve the original first-column and external read semantics.
            if(r.sx>=0&&r.sy>=0&&r.sx<width&&r.sy<height)
                queueSpan({first,r.sx,r.sy,above,true});
            previous=first;
            return 1;
        }
        const int room=area.x+area.w-first.x;
        const int n=std::min(run,(room+7)/8),at=index(first);
        const int pixels=std::min(room,8*n);
        const bool extend=!above&&lastDct==at-1&&runMode>=2;
        if(!extend&&n==1&&runMode!=3)return 0;
        for(int j=0;j<n;j++){
            Ref& r=refs[at+j];
            r.generation=generation;r.source=at+j-(above?stride:1);
            r.sx=std::int16_t(first.x+8*j-(above?0:8));
            r.sy=std::int16_t(first.y-(above?8:0));
        }
        if(extend){
            // The left neighbour was decoded from the current prediction.
            // TileTeam can paint a repeated row span as a single draw job.
            enqueue({first.x,first.y,pixels,first.h},prediction,true);
            joined+=n;
        }else{
            // Within this single full update each destination is unique.
            // Every intra-frame source is earlier in raster order. Replaying
            // reads in FIFO order preserves chains across multiple rows.
            if(runMode==3)queueSpan({{first.x,first.y,pixels,first.h},0,0,above,false});
            else{drainCopies();paintSpan(first,pixels,above);}
            (above?vertical:horizontal)+=n;
        }
        previous=tile(area,i+n-1);
        return n;
    }
