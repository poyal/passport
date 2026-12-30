// Synthetic only. Match both the payload length and refined tile count.
// Geometry, predictors, residue density, positions and signs are synthetic.
static Sample variedRefinement(int n,int take,unsigned seed,const Decoder& d){
    require(n>=25&&n<=60000&&take>0&&take<=10000,"measured partial");
    const int budget=8*(n-6);
    // Each tile uses two tag bits. A refinement needs 16..77 extra bits.
    const int lo=std::max(take,(budget-77*take+1)/2),hi=(budget-16*take)/2;
    require(lo<=hi,"impossible quota");
    int cols=200,rows=0;
    for(;cols>=4;cols-=4){
        rows=std::min(hi/cols,std::max((lo+cols-1)/cols,8000/cols));
        if(cols*rows>=lo&&rows<=240)break;
    }
    require(cols>=4&&rows>0,"refinement layout");
    const int tiles=cols*rows,density=15+int(seed%31);
    Spread changes(tiles,take,seed),length(take,budget-2*tiles,seed+1);
    auto number=[&](){seed=1664525u*seed+1013904223u;return seed>>16;};
    Writer bits;
    for(int i=0;i<tiles;++i){
        if(!changes.next()){bits.put(2,number()%8?2:0);continue;}
        const auto& ref=d.descriptors()[(i/cols)*640+i%cols];
        require(ref.valid&&ref.threshold==64,"predictor");
        const int b=length.next(),units=number()%4?0:std::min(2,(b-16)/3);
        require(b>=16&&b<=77,"refinement cost");
        const int count=b-16-3*units;
        int last=0,used=0;
        std::uint64_t code=0;
        while(used<count){
            const bool zero=!ref.y[++last];
            const bool change=int(number()%100)<density&&(!zero||used+1<count);
            code=(code<<1)|unsigned(change);++used;
            if(zero&&change){code=(code<<1)|(number()&1);++used;}
        }
        bits.put(2,1);bits.put(6,last);
        while(used){
            const int k=std::min(24,used);used-=k;
            bits.put(k,unsigned(code>>used)&((1u<<k)-1));
        }
        for(int j=0;j<2;++j){
            bits.put(1,0);
            if(j<units)bits.put(3,number()&1);
            bits.put(4,10);
        }
    }
    bits.put(24,0x6d7673);bits.finish();
    Sample s{};s.area={0,0,cols*8,rows*8};s.body={1,14,19};
    s.body.insert(s.body.end(),bits.data.begin(),bits.data.end());
    require(int(s.body.size())==n,"size");
    return s;
}
