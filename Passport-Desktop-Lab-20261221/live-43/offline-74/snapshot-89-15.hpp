// Included inside Latest only for the half-size AVX2 replay. The presentation
// thread owns the lock and the tile team is idle after the last decoder flush.
bool fuse=false;
bool prepared=false;
void prepareRows(Output& out,Bytes fb){
    std::array<std::size_t,512> offsets;
    std::size_t bytes=0;
    for(std::size_t i=0;i<out.boxes.size();++i){
        auto r=out.boxes[i];
        offsets[i]=bytes;
        bytes+=4*((r.w+1)/2)*((r.h+1)/2);
    }
    prepared=bytes>=256*1024;
    if(!prepared){
        for(auto r:out.boxes)save(fb,r);
        return;
    }
    out.bytes.resize(bytes);
    for(auto r:out.boxes)stats.snapshotBytes+=4ull*r.w*r.h;
    // Split every rectangle on even rows. The source and destination of
    // each job remain disjoint from every other job, including clipped edges.
    auto stripe=[&](int lane,int lanes) noexcept {
        for(std::size_t i=0;i<out.boxes.size();++i){
            const auto r=out.boxes[i];
            const int rows=(r.h+1)/2,pitch=4*((r.w+1)/2);
            const int end=rows*(lane+1)/lanes;
            for(int y=rows*lane/lanes;y<end;++y){
                const auto at=4*((r.y+2*y)*w+r.x);
                const bool second=2*y+1<r.h;
                const auto* a=fb.data()+at;
                const auto* b=second?a+4*w:a;
                std::memcpy(shadow.data()+at,a,r.w*4);
                if(second)std::memcpy(shadow.data()+at+4*w,b,r.w*4);
                reduce(a,b,out.bytes.data()+offsets[i]+y*pitch,r.w);
            }
        }
    };
    team.stripes(stripe);
    for(auto& r:out.boxes)r={r.x/2,r.y/2,(r.w+1)/2,(r.h+1)/2};
}
