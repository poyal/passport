// Reconstruct runs from counts alone. The original order, colors, directions,
// and distribution of bit lengths WITHIN each rectangle are unknown.
#pragma once
static int dense(bool vertical,unsigned seed){
    require(seed==8813,"density seed");
    std::vector<Sample> seq(430);
    for(auto& s:seq){
        ++current;
        int n,k,c,m;
        require(bool(std::cin>>n>>k>>c>>m),"density record");
        require(n>=4096&&n<=640*360&&c>0&&c<n&&k>=0&&k<=n-c&&
            m>=0&&m<=std::min(c,n-c)&&((k==0)==(m==0)),"density counts");
        int cols=std::min(n,640);
        while(n%cols)--cols;
        require(n/cols<=360,"density geometry");
        s.area={0,0,cols*8,n/cols*8};
        s.kind=0;s.tiles=n;s.parsed=k;
        Writer tags,bits;
        tags.put(1,0);
        const int groups=std::max(m,1);
        // A repeat also queues a draw. A few inputs have more flushes than
        // fresh transforms. Place a fresh transform before the first repeat.
        Spread transforms(groups,k,groups-1),copies(groups,c,seed+current),
            whites(groups,n-c-std::max(k,m),current);
        int at=0,dc=0;
        for(int j=0;j<groups;j++){
            const int white=whites.next(),fresh=transforms.next(),count=copies.next();
            tags.run(0,white);at+=white;
            if(m){
                tags.run(5,std::max(1,fresh));at+=std::max(1,fresh);
                if(!fresh){require(dc>0,"initial repeat");bits.put(1,1);}
                for(int i=0;i<fresh;i++){
                    bits.put(3,2);bits.put(3,2|((dc/13)&1));
                    if(dc%7==0)bits.put(3,2|(dc&1));
                    bits.put(4,2);++dc;
                }
            }
            const int left=vertical?std::min(count,std::max(0,cols-at)):count;
            tags.run(1,left);tags.run(2,count-left);at+=count;
        }
        require(at==n&&dc==k,"coverage");
        tags.put(8,109);tags.finish();bits.put(8,109);bits.finish();
        const unsigned off=6+unsigned(tags.data.size());
        s.body={0,64,64,byte(off>>16),byte(off>>8),byte(off)};
        s.body.insert(s.body.end(),tags.data.begin(),tags.data.end());
        s.body.insert(s.body.end(),bits.data.begin(),bits.data.end());
#ifdef MVS_PATH_COUNTS
        // For this isolated runner only store the two extra expectations.
        s.hits=c;s.blocks=m;
#endif
    }
    std::cin>>std::ws;require(std::cin.eof(),"extra records");
    std::cout<<"dense="<<int(vertical)<<" threads="<<threads()<<std::endl;
#ifdef MVS_PATH_COUNTS
    for(int mode:{0,8}){
        Arm arm(mode);
        std::int64_t copies=0,drains=0,direct=0,deferred=0,peak=0;
        current=0;
        for(const auto& s:seq){
            ++current;details={};paths={};cost={};
            apply(arm.decoder,s);
            require(paths.full==s.tiles&&paths.parsed==s.parsed&&details.copies==s.hits,"dense counter");
            if(!mode)require(details.copyInlineFlushes==s.blocks,"dense flushes");
            copies+=details.copies;drains+=details.copyDrains;direct+=details.copyInlineFlushes;
            deferred+=details.deferred;peak=std::max(peak,details.peak);
        }
        std::cout<<"counts=["<<mode<<","<<copies<<","<<drains<<","<<direct<<","<<deferred<<","<<peak<<"]"<<std::endl;
    }
#else
    {
        Arm a(0),b(8);
        Buffer x(width*height),y(width*height);
        current=0;
        for(const auto& s:seq){
            ++current;
            require(apply(a.decoder,s)==apply(b.decoder,s),"dense damage");
            compare(a.decoder,b.decoder,s.area);
            if(current%64==0||current==seq.size()){
                state(a.decoder,b.decoder);
                const Rect full{0,0,width,height};
                require(a.decoder.publish(full,x,true)==b.decoder.publish(full,y,true)&&x==y,"dense publish");
            }
        }
        std::cout<<"checked="<<current<<std::endl;
    }
    for(int mode:{0,8,8,0})timing(seq,vertical?8-mode:mode);
#endif
    return 0;
}
