// Differential check with either the 88-14 full mode or the 88-15 partial mode.
// Put a copy before a refinement, then model incorrectly postponing the
// copy until after the refinement. A previous full update can store an
// unaligned source. That source need not line up with the partial grid.
#pragma once
static int partialSources(PartialCopies policy=PartialCopies::Immediate){
    constexpr int side=528;
    constexpr Rect full{0,0,side,side},update{0,8,512,512};
    Writer tags,bits;
    tags.put(1,0);tags.run(0,2);tags.run(2,1);tags.run(5,1);tags.put(8,109);tags.finish();
    bits.put(3,2);bits.put(3,2);bits.put(4,2);bits.put(8,109);bits.finish();
    Buffer initial{0,64,64,0,0,byte(6+tags.data.size())};
    initial.insert(initial.end(),tags.data.begin(),tags.data.end());
    initial.insert(initial.end(),bits.data.begin(),bits.data.end());
    auto patch=[](bool copy,bool refine){
        Writer w;w.put(2,copy?2:0);w.put(2,refine?1:0);
        if(refine){w.put(6,0);w.put(2,0);}
        for(int i=2;i<4096;i++)w.put(2,0);
        w.put(24,0x6d7673);w.finish();
        Buffer body{1,0,0};body.insert(body.end(),w.data.begin(),w.data.end());
        return body;
    };
    const auto both=patch(true,true),copy=patch(true,false),refine=patch(false,true);
    TileTeam workers(threads(),512,6);
    Decoder ordered(side,side),parallel(side,side,&workers,false,false,false,policy==PartialCopies::Immediate,policy),later(side,side);
    Buffer clear(side*side*4);
    int hazards=0,worst=0,mismatch=0;
    for(int dy=0;dy<8;dy++)for(int dx=0;dx<8;dx++){
        for(auto* d:{&ordered,&parallel,&later}){
            d->importBGRA(full,clear);
            d->decode({dx,dy,16,16},initial);
            const auto& ref=d->descriptors()[side/8];
            require(ref.source==0&&ref.sx==dx&&ref.sy==dy&&ref.generation==d->descriptors()[0].generation,
                    "unexpected copy source");
        }
        const auto area=ordered.decode(update,both);
        require(area==Rect{0,8,16,8}&&parallel.decode(update,both)==area,"partial damage");
        require(std::equal(ordered.frame().begin(),ordered.frame().end(),parallel.frame().begin()),"current pixels");
        later.decode(update,refine);later.decode(update,copy);
        const auto a=ordered.frame(),b=later.frame();
        int diff=0;
        for(std::size_t offset=0;offset<a.size();offset+=4)
            if(std::memcmp(a.data()+offset,b.data()+offset,4)!=0)++diff;
        // copyPixels advances one row at a time. A source overlapping
        // its own destination may propagate a changed pixel further down.
        bool changed[16][16]{};
        for(int y=8;y<16;y++)for(int x=8;x<16;x++)changed[y][x]=true;
        int expected=0;
        for(int y=0;y<8;y++)for(int x=0;x<8;x++){
            changed[8+y][x]=changed[dy+y][dx+x];
            expected+=changed[8+y][x];
            const auto offset=4*((y+8)*side+x);
            require((std::memcmp(a.data()+offset,b.data()+offset,4)!=0)==changed[8+y][x],"pixel location");
        }
        require(diff==expected&&bool(diff)==bool(dx*dy),"unexpected overlap");
        std::cout<<"offset="<<dx<<","<<dy<<","<<diff<<"\n";
        hazards+=diff!=0;worst=std::max(worst,diff);mismatch+=diff;
    }
    std::cout<<"ordered=64 reorderedDifferent="<<hazards<<" maxPixels="<<worst<<" totalPixels="<<mismatch<<std::endl;
    return 0;
}
