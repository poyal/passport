#pragma once
// Decoder state and publication checks, independent of the timing runs.
static void singleCheck(){
#ifdef _WIN32
    _setmode(_fileno(stdin),_O_BINARY);
#endif
    auto word=[](){
        std::uint32_t n=0;
        require(bool(std::cin.read(reinterpret_cast<char*>(&n),4))&&n<=1048576,"test field");
        return int(n);
    };
    int states=0,errors=0;
    for(int test=0;test<2;test++){
        const int w=word(),h=word(),count=word();
        require(w>=512&&w<=1280&&h>=512&&h<=800&&count>1&&count<=64,"test shape");
        Rect area{0,0,w,h};
        TileTeam team(3,512,6);
        Decoder reference(w,h),candidate(w,h,&team,true,true);
        Buffer base,partial;
        for(int step=0;step<count;step++){
            Buffer b(word());
            require(!b.empty()&&bool(std::cin.read(reinterpret_cast<char*>(b.data()),b.size())),"test payload");
            if(step==0)base=b;
            if(step==1)partial=b;
            auto a=reference.decode(area,b);
            auto c=candidate.decode(area,b);
            require(a==c&&std::equal(reference.frame().begin(),reference.frame().end(),candidate.frame().begin()),"pixels or damage");
            require(reference.writes()==candidate.writes()&&reference.lastWrite()==candidate.lastWrite()&&
                reference.lastRead()==candidate.lastRead()&&reference.entries()==candidate.entries(),"cache");
            const auto& refs=reference.descriptors();
            for(std::size_t j=0;j<refs.size();j++){
                const auto& l=refs[j];const auto& r=candidate.descriptors()[j];
                require(l.generation==r.generation&&l.source==r.source&&l.sx==r.sx&&l.sy==r.sy&&
                    l.cb==r.cb&&l.cr==r.cr&&l.valid==r.valid&&l.threshold==r.threshold&&l.y==r.y,"reference");
            }
            states++;
        }
        require(candidate.writes()>65000&&candidate.lastRead()>0,"cache wrap and reuse");
        for(bool refine:{false,true}){
            const auto& full=refine?partial:base;
            for(std::size_t cut:{std::size_t(0),std::size_t(5),full.size()/2,full.size()-1}){
                Decoder d(w,h,&team,true,true);
                if(refine)d.decode(area,base);
                int rejected=0;
                try{d.decode(area,Bytes(full).first(cut));}catch(const std::runtime_error&){rejected++;}
                try{d.frame();}catch(const std::runtime_error&){rejected++;}
                try{d.decode(area,base);}catch(const std::runtime_error&){rejected++;}
                require(rejected==3,"accepted or recovered corrupted update");errors++;
            }
        }
    }
    require(std::cin.peek()==EOF,"trailing test data");
    std::cout<<"states="<<states<<" rejected="<<errors<<"\n";
}
