// Exercise the actual partial mode, including source invalidation and
// queue drains that cannot be covered by the timing fixtures alone.
#pragma once
static Buffer full15(Writer& tags,Writer& bits){
    tags.put(8,109);tags.finish();bits.put(8,109);bits.finish();
    const unsigned off=6+unsigned(tags.data.size());
    Buffer b{0,64,64,byte(off>>16),byte(off>>8),byte(off)};
    b.insert(b.end(),tags.data.begin(),tags.data.end());
    b.insert(b.end(),bits.data.begin(),bits.data.end());
    return b;
}
static Buffer partial15(Writer& w,int chroma=0){
    w.put(24,0x6d7673);w.finish();
    Buffer out{1,byte(chroma),byte(chroma)};
    out.insert(out.end(),w.data.begin(),w.data.end());return out;
}
#ifndef MVS_PATH_COUNTS
// A deferred upper copy A overlaps its own destination. The immediate
// horizontal copy B must see A, then a refinement C may overwrite B's
// source. Non-uniform pixels make both incorrect reorderings observable.
static void barrier15(){
    constexpr int side=528;
    constexpr Rect seedArea{0,0,32,32};
    Buffer pixels(32*32*4);
    for(int i=0;i<32*32;i++){
        pixels[4*i]=byte(i%32);pixels[4*i+1]=byte(i/32);pixels[4*i+3]=255;
    }
    Writer t,b;t.put(1,0);t.run(0,2);t.run(2,1);t.run(1,1);t.run(5,1);t.run(0,1);
    b.put(3,2);b.put(3,2);b.put(4,2);
    const auto initial=full15(t,b);
    auto patch=[](int mask){
        Writer w;
        for(int i=0;i<4096;i++){
            if(i==64&&(mask&4)){w.put(2,1);w.put(6,0);w.put(2,0);}
            else w.put(2,i<2&&(mask&(1<<i))?2:0);
        }
        return partial15(w);
    };
    const auto abc=patch(7),a=patch(1),bOnly=patch(2),ac=patch(5),c=patch(4);
    TileTeam team(threads(),512,6);
    Decoder ref(side,side),test(side,side,&team,false,false,false,false,PartialCopies::Ordered),wrong(side,side);
    int checked=0;
    for(int dy=1;dy<8;dy++)for(int dx=1;dx<8;dx++){
        Rect area{dx,8,512,512};
        for(auto* d:{&ref,&test,&wrong}){
            d->decode({0,dy,16,24},initial);
            d->importBGRA(seedArea,pixels);
        }
        const Rect changed=ref.decode(area,abc);
        require(changed==Rect{dx,8,16,16}&&test.decode(area,abc)==changed,"barrier damage");
        state(ref,test);
        auto differs=[&](){
            return !std::equal(ref.frame().begin(),ref.frame().end(),wrong.frame().begin());
        };
        wrong.decode(area,bOnly);wrong.decode(area,a);wrong.decode(area,c);
        require(differs(),"B must observe A");
        wrong.importBGRA(seedArea,pixels);
        wrong.decode(area,ac);wrong.decode(area,bOnly);
        require(differs(),"B must precede C");++checked;
    }
    std::cout<<"barrier="<<checked<<" detected="<<checked*2<<std::endl;
}
static void edge15(int mode){
    partialSources(mode==16?PartialCopies::Disjoint:PartialCopies::Ordered);
    Decoder ref(width,height);
    Arm test(mode);auto& d=test.decoder;
    // A clipped 129 x 65 tile grid. The top row copies left, all others
    // copy above so a source is frequently itself a queued destination.
    const Rect r{3,5,1031,515};
    constexpr int n=129*65;
    Writer t,b;t.put(1,0);t.run(5,1);t.run(1,128);t.run(2,n-129);
    b.put(3,2);b.put(3,2);b.put(4,2);
    const auto start=full15(t,b);
    auto patch=[](int kind){
        Writer w;
        for(int i=0;i<n;i++){
            if(i==0&&kind!=2){
                w.put(2,1);w.put(6,2);w.put(2,2);w.put(2,3);w.put(2,0);
            }else if(kind==1&&i==4099){
                w.put(2,3);w.put(1,0);w.put(16,1);
            }else if(kind==1&&i==4100){
                w.put(2,3);w.put(1,1);
            }else w.put(2,kind!=2||i==1||i==129?2:0);
        }
        return partial15(w);
    };
    int steps=0;
    auto check=[&](Rect area,const Buffer& body){
        const Rect expected=ref.decode(area,body);
        require(expected==d.decode(area,body),"edge damage");
        state(ref,d);++steps;
        return expected;
    };
    const auto chain=patch(0);
    check(r,start);check(r,chain);check(r,patch(1));
    require(d.lastRead()==2&&d.writes()==2,"cache order");
    // Replacing the source invalidates both the first horizontal and the
    // first vertical reference. Neither may enqueue or add to damage.
    Writer white,plain;white.put(1,0);white.run(0,1);
    check({r.x,r.y,8,8},full15(white,plain));
    require(check(r,patch(2))==Rect{},"stale reference");
    check(r,start);check(r,chain);
    // A new origin within the same descriptor slots forces both routes.
    check({1,5,r.w,r.h},chain);
    check({3,1,r.w,r.h},chain);
    check({6,7,r.w,r.h},chain);
    // A failed marker after two capacity drains must poison this stream.
    auto bad=chain;bad.pop_back();
    auto rejects=[](auto fn){
        try{fn();}catch(const std::runtime_error&){return true;}
        return false;
    };
    Buffer out(width*height);
    require(rejects([&]{d.decode(r,bad);})&&rejects([&]{d.frame();})&&
        rejects([&]{d.publish(r,out,true);})&&rejects([&]{d.decode(r,start);}),"failed stream");
    std::cout<<"edge="<<steps<<" rejected=4"<<std::endl;
}
#endif
