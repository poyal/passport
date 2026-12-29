// Included inside Latest for the synthetic 2:1 replay. Only captureHalf
// touches producer state. packHalf owns both half-size images until present.
bool slim=false,initialHalf=false;
std::vector<byte> taken,stage;
void captureHalf(Output& out,Bytes fb){
    if(timed)out.trace.copy=Clock::now();
    initialHalf=force;
    dirty.swap(taken);
    std::fill(dirty.begin(),dirty.end(),byte(0));
    const int stride=(w+1)/2;
    auto stripe=[&](int lane,int lanes) noexcept {
        for(int j=lane;j<ny;j+=lanes){
            int i=bounded&&!initialHalf?first[j]:0;
            const int end=bounded&&!initialHalf?right[j]:nx;
            if(bounded){first[j]=nx;right[j]=0;}
            while(i<end){
                if(!initialHalf&&!taken[j*nx+i]){++i;continue;}
                int x=i*cell;
                do{++i;}while(i<end&&(initialHalf||taken[j*nx+i]));
                const int width=std::min(w,i*cell)-x;
                for(int y=j*cell;y<std::min(h,(j+1)*cell);y+=2){
                    const auto* top=fb.data()+4*(w*y+x);
                    reduce(top,y+1<h?top+4*w:top,stage.data()+4*(stride*(y/2)+x/2),width);
                }
            }
        }
    };
    if(initialHalf||touched>=256)team.stripes(stripe);else stripe(0,1);
    force=false;touched=0;
    if(timed)out.trace.copied=Clock::now();
}
void packHalf(Output& out){
    const int stride=(w+1)/2,height=(h+1)/2,side=cell/2;
    auto changed=[&](int i,int j){
        if(initialHalf)return true;
        if(!taken[j*nx+i])return false;
        const int x=i*side,y=j*side,count=4*std::min(side,stride-x);
        for(int k=y;k<std::min(height,y+side);++k){
            int at=4*(k*stride+x);
            if(std::memcmp(stage.data()+at,shadow.data()+at,count))return true;
        }
        return false;
    };
    auto& boxes=out.boxes;
    boxes.clear();
    bool full=initialHalf;
    for(int j=0;j<ny&&!full;++j){
        int left=-1;
        for(int i=0;i<=nx;++i){
            if(i<nx&&changed(i,j)){if(left<0)left=i;continue;}
            if(left<0)continue;
            const int x=left*side,y=j*side;
            Rect r{x,y,std::min(stride,i*side)-x,std::min(height-y,side)};
            if(!boxes.empty()&&boxes.back().x==x&&boxes.back().w==r.w&&
               boxes.back().y+boxes.back().h==y)boxes.back().h+=r.h;
            else if(boxes.size()<512)boxes.push_back(r);
            else{full=true;break;}
            left=-1;
        }
    }
    if(full)boxes.assign(1,{0,0,stride,height});
    std::size_t size=0,pos=0;
    for(auto r:boxes)size+=4*r.w*r.h;
    out.bytes.resize(size);
    for(auto r:boxes){
        const int step=r.w==stride?r.h:1,len=4*r.w*step;
        for(int y=r.y;y<r.y+r.h;y+=step){
            int at=4*(y*stride+r.x);
            std::memcpy(out.bytes.data()+pos,stage.data()+at,len);
            std::memcpy(shadow.data()+at,stage.data()+at,len);
            pos+=len;
        }
    }
}
