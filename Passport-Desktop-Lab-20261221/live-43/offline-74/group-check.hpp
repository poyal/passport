#pragma once
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#endif
// Included only by the offline benchmark. Data is produced by group-sweep.mjs.
struct Piece { Rect area; bool raw; Bytes data; };
static void groupCheck(){
#ifdef _WIN32
    _setmode(_fileno(stdin),_O_BINARY);
#endif
    auto word=[](){
        std::uint32_t n;
        require(bool(std::cin.read(reinterpret_cast<char*>(&n),4)),"shape");
        return n;
    };
    for(int side:{1,2,4,8}){
        constexpr int w=3456,h=2560;
        const int rw=w/side,rh=h/side;
        require(word()==unsigned(rw)&&word()==unsigned(rh),"geometry");
        Buffer data[4];
        for(auto& b:data){
            auto n=word();
            require(n>=8&&n<=1048576,"packet");
            b.resize(n);
            require(bool(std::cin.read(reinterpret_cast<char*>(b.data()),n)),"content");
        }
        std::vector<Piece> parts;
        for(int y=0;y<h;y+=rh)for(int x=0;x<w;x+=rw)
            parts.push_back({{x,y,rw,rh},false,data[0]});
        auto select=[&](int i){for(auto& u:parts)u.data=data[i];};
        Buffer expected[3];
        {
            Decoder ref(w,h);
            for(int i=0;i<3;i++){
                for(auto& u:parts)ref.decode(u.area,data[i]);
                expected[i].assign(ref.frame().begin(),ref.frame().end());
            }
        }
        std::array<int,4> sizes={0,512,256,128};
        for(int pass=0;pass<2;pass++){
            for(int size:sizes){
                TileTeam team(3,size?size:512,6);
                Decoder d(w,h,&team);
                auto run=[&](int i){
                    select(i);
                    auto start=Clock::now();
                    bool grouped=size&&d.tryFullGroup(std::span<const Piece>(parts));
                    if(!grouped)for(auto& u:parts)d.decode(u.area,u.data);
                    auto dt=std::chrono::duration_cast<std::chrono::microseconds>(Clock::now()-start).count();
                    require(grouped==bool(size&&side>1&&i!=2),"unexpected selection");
                    return dt;
                };
                auto check=[&](int i){
                    require(std::equal(d.frame().begin(),d.frame().end(),expected[i].begin()),"pixel mismatch");
                };
                for(int i=0;i<3;i++){run(i);check(i);}
                std::cout<<"group=["<<side<<","<<pass<<","<<size;
                for(int rep=0;rep<9;rep++){
                    for(int i=0;i<3;i++){
                        auto dt=run(i);
                        std::cout<<","<<dt;
                        if(rep==8)check(i);
                    }
                }
                std::cout<<"]\n";
            }
            std::reverse(sizes.begin(),sizes.end());
        }
        if(side==1)continue;
        TileTeam team(3,512,6);
        Decoder d(w,h,&team);
        auto attempt=[&](){return d.tryFullGroup(std::span<const Piece>(parts));};
        select(0);
        auto saved=parts.back();
        for(int i=0;i<8;i++){
            auto& u=parts.back();
            switch(i){
                case 0:u.raw=true;break;
                case 1:u.area=parts.front().area;break;
                case 2:u.area.x--;break;
                case 3:u.area.y+=8;break;
                case 4:u.data=data[2];break;
                case 5:u.data={};break;
                case 6:u.area.w=0;break;
                case 7:u.area.x=-8;break;
            }
            require(!attempt(),"invalid selection");u=saved;
        }
        // Above-copy reads the bottom row of a previously queued rectangle.
        parts[side].data=data[3];
        require(attempt(),"copy selection");
        {
            Decoder ref(w,h);
            for(auto& u:parts)ref.decode(u.area,u.data);
            require(std::equal(d.frame().begin(),d.frame().end(),ref.frame().begin()),"ordered copy");
        }
        select(0);
        parts.back().data=parts.back().data.first(7);
        int failures=0;
        try{attempt();}catch(const std::runtime_error&){++failures;}
        try{d.frame();}catch(const std::runtime_error&){++failures;}
        try{d.decode(parts[0].area,data[0]);}catch(const std::runtime_error&){++failures;}
        require(failures==3,"corrupt group published");
        std::cout<<"checks=["<<side<<",8,1,"<<failures<<"]\n";
    }
    require(std::cin.peek()==EOF,"extra groups");
}
