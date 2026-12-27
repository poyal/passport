// Build synthetic MVS data exclusively from counts. No endpoint or image files.
#pragma once
#include "tiles.hpp"
#include <iostream>
#include <numeric>
namespace synthetic {
using namespace mvs;
constexpr int width=5120,height=2880;
using Buffer=std::vector<byte>;
struct Sample {
    int kind,tiles,parsed,dc,hits,blocks,partial,skip,refined,narrow,bytes;
    Rect area{};
    Buffer body;
};
struct Writer {
    Buffer data;
    unsigned value=0;
    int left=0;
    void put(int n,unsigned v){
        require(n>0&&n<=24&&v<(1u<<n),"writer");
        value=(value<<n)|v;
        left+=n;
        while(left>=8){left-=8;data.push_back(byte(value>>left));}
    }
    void finish(){if(left)put(8-left,0);}
    void run(unsigned tag,int n){
        if(!n)return;
        put(3,tag);put(1,n!=1);
        if(n==1)return;
        if(n<17){put(4,n-2);return;}
        put(4,15);
        n-=17;
        while(n>=128){put(8,128|(n&127));n>>=7;}
        put(8,n);
    }
};
// Distribute an exact quota without storing per-tile decisions.
struct Spread {
    int n,q,phase;
    Spread(int count,int amount,unsigned seed):n(count),q(amount),phase(count?seed%count:0){}
    int next(){
        phase+=q;
        if(phase<n)return 0;
        int a=phase/n;phase-=a*n;return a;
    }
};
class Generator {
    unsigned random;
    const bool mixed;
    // Negative keeps the earlier paired fixture byte-for-byte. In the
    // factorial test only the type of selected runs and AC payloads vary.
    const int copyLevel=-1;
    const bool longCodes=false;
    unsigned acRandom=8812;
    unsigned acDraw(){acRandom=1664525u*acRandom+1013904223u;return acRandom>>16;}
    void writeChroma(Writer& out,int bits){
        // Spend exactly the same bit budget in each refinement. Leave a
        // representable remainder when inserting a 10-bit symbol.
        while(longCodes&&bits>=10){
            int left=bits-10;
            if(left==1||left==2||left==5)break;
            out.put(5,26);out.put(5,acDraw()&31);bits=left;
        }
        while(bits%3){
            require(bits>=4,"chroma budget");
            out.put(2,1);out.put(2,acDraw()&3);bits-=4;
        }
        for(;bits>0;bits-=3)out.put(3,acDraw()&1);
    }
    unsigned draw(){random=1664525u*random+1013904223u;return random>>16;}
    std::vector<std::uint64_t> nonzero=std::vector<std::uint64_t>(640*360);
    static int index(Rect a,int i){
        const int cols=a.w/8;
        return (a.y/8+i/cols)*640+a.x/8+i%cols;
    }
    static Rect area(int n,bool bottom){
        require(n>=1&&n<=640*360,"tiles");
        int x=std::min(n,640);
        while(n%x)--x;
        int y=n/x;
        require(y<=360,"no exact rectangle");
        return {0,bottom?height-y*8:0,x*8,y*8};
    }
    static Buffer header(int coded,int mono,int white){
        Writer tags;
        tags.put(1,0);tags.run(5,coded);tags.run(3,mono);tags.run(0,white);
        tags.put(8,109);tags.finish();
        Buffer b{0,64,64,0,0,byte(6+tags.data.size())};
        b.insert(b.end(),tags.data.begin(),tags.data.end());
        return b;
    }
    bool copyRun(int at,int length,int count,Rect r)const{
        return mixed&&at>=24*(r.w/8)&&count>0&&length>=256;
    }
    void full(Sample& s){
        const bool small=s.kind==1;
        s.area=area(s.tiles,small);
        require((s.tiles<4096)==small&&s.hits<=s.dc&&s.dc<=s.parsed&&s.parsed<=s.tiles&&s.blocks<=s.parsed,"full");
        const int n=s.tiles,k=s.parsed;
        // Small rectangles can be entirely bitmap/solid. The larger ones
        // use DCT repeats so later refinements have valid references.
        int mono=0,lines=0,extra=-1,copies=0;
        const auto repeatPhase=draw();
        if(small){
            require(!s.dc&&!s.blocks,"small path");
            for(int ac=0;ac<=20&&extra<0;ac++)for(int m=0;m<=n-k;m++){
                auto h=header(k,m,n-k-m);
                const int rest=s.bytes-int(h.size())-1-(k*(10+ac*3)+7)/8;
                if(rest<m||rest>m*9)continue;
                mono=m;lines=rest-m;extra=k*ac;s.body=std::move(h);break;
            }
        }else{
            // The trace cannot distinguish DCT repeats from copies. In the
            // second model break up runs with left copies. Reserve the first
            // 24 rows for later refinements. No real coordinates are used.
            Writer tags;tags.put(1,0);
            int run=0,used=0,slot=0;
            Spread repeats(k,n-k,repeatPhase);
            for(int j=0;j<k;j++){
                const int count=repeats.next();
                ++run;
                if(copyRun(used,run,count,s.area)){
                    // White and left-copy runs have identical bit widths and
                    // consume no coefficient data. Only their three tag bits differ.
                    bool left=copyLevel<0||copyLevel==2||(copyLevel==1&&slot%4==0);
                    ++slot;
                    tags.run(5,run);tags.run(left?1:0,count);copies+=count;run=0;
                }else run+=count;
                used+=1+count;
            }
            tags.run(5,run);tags.put(8,109);tags.finish();
            unsigned offset=6+unsigned(tags.data.size());
            s.body={0,64,64,byte(offset>>16),byte(offset>>8),byte(offset)};
            s.body.insert(s.body.end(),tags.data.begin(),tags.data.end());
            const int budget=(s.bytes-int(s.body.size())-1)*8;
            // Each miss carries one zero chroma delta. Hits carry 3 signed units.
            const int fixed=(n-k-copies)+10*k+5*s.dc+s.hits+12*s.blocks;
            extra=(budget-fixed)/3;
        }
        require(extra>=0&&extra<=50*k,"full bit budget");
        Writer out;
        Spread repeat(k,small?0:n-k,repeatPhase),chroma(k,s.dc,draw()),hit(s.dc,s.hits,draw());
        Spread groups(k,s.blocks,draw()),ac(k,extra,draw()),rows(mono,lines,draw());
        int pos=0,ySign=0,blue=0,red=0,run=0;
        for(int j=0;j<k;j++){
            const int changed=chroma.next();
            out.put(3,changed?0:2);
            if(changed){
                if(hit.next())out.put(3,2|(++blue&1));
                else out.put(2,0);
                out.put(3,2|(++red&1));
            }
            out.put(3,2|(++ySign&1));
            std::uint64_t mask=0;
            int units=groups.next()*4,len=units+ac.next();
            for(int p=1;p<=len;p++){
                const unsigned v=draw();
                const bool nz=p<=units||((p-units)%4!=1&&(v&7)>1);
                out.put(3,nz?2|(v&1):0);
                if(nz)mask|=std::uint64_t(1)<<p;
            }
            out.put(4,2);
            const int count=repeat.next();
            const bool copy=copyRun(pos,++run,count,s.area);
            if(copy)run=0;else run+=count;
            for(int m=0;m<=count;m++){
                if(m&&!copy)out.put(1,1);
                nonzero[index(s.area,pos++)]=mask;
            }
        }
        for(int j=0;j<mono;j++){
            const int count=rows.next();
            out.put(8,255u>>count);
            for(int p=0;p<count;p++)out.put(8,draw()&255);
        }
        out.put(8,109);out.finish();
        s.body.insert(s.body.end(),out.data.begin(),out.data.end());
    }
    void partial(Sample& s){
        const int n=s.partial,k=s.refined;
        s.area=area(n,false);
        require(n<=8192&&s.skip%4==0&&n>=k+s.skip&&k>=1&&!s.narrow,"partial");
        const int extra=(s.bytes-6)*8-2*(n-k)-18*k;
        require(extra>=0&&extra<=140*k,"partial bit budget");
        s.body={1,64,64};
        Writer out;
        Spread skips(k,s.skip/4,draw()),rest(k,n-s.skip-k,draw()),size(k,extra,draw());
        int i=0;
        for(int j=0;j<k;j++){
            for(int a=skips.next();a>0;a--){out.put(8,0);i+=4;}
            // Break remaining short runs with type 2 (no live source).
            // The real type mix and coordinates were not recorded.
            for(int a=rest.next();a>0;a--){out.put(2,a%3==0?2:0);i++;}
            const auto mask=nonzero[index(s.area,i++)];
            const int budget=size.next();
            const int chroma=std::max((budget-60+2)/3,(budget+int(draw()%3))/6);
            int bits=budget-3*chroma;
            require(bits>=0&&bits<=63,"refine size");
            // For a nonzero base, step consumes one bit. For zero, it
            // consumes one or two. Vary the signs and split across channels.
            unsigned codes[64];int last=0;
            while(bits>0){
                unsigned r=draw();
                const bool present=(mask>>(last+1))&1;
                if(!present&&bits>=2&&(r&7)<3){codes[last++]=2|(r>>3&1);bits-=2;}
                else{codes[last++]=present?r&1:0;bits--;}
            }
            out.put(2,1);out.put(6,last);
            for(int t=0;t<last;t++)out.put(codes[t]>=2?2:1,codes[t]);
            for(int c=0;c<2;c++){
                out.put(1,0);
                int units=(chroma+1-c)/2;
                if(copyLevel>=0){
                    writeChroma(out,c?0:3*chroma);
                    out.put(4,10);
                    continue;
                }
                // Keep the bit budget constant, varying code lengths and signs.
                if(mixed){
                    while(units>=6){
                        out.put(5,26);out.put(5,draw()&31);
                        out.put(4,11);out.put(4,draw()&15);
                        units-=6;
                    }
                    if(units>=4){
                        out.put(2,1);out.put(2,draw()&3);
                        out.put(4,11);out.put(4,draw()&15);units-=4;
                    }
                    if(units>=2){out.put(3,4);out.put(3,draw()&7);units-=2;}
                }
                for(int t=0;t<units;t++)out.put(3,draw()&1);
                out.put(4,10);
            }
        }
        require(i==n,"coverage");
        out.put(24,0x6d7673);out.finish();
        s.body.insert(s.body.end(),out.data.begin(),out.data.end());
    }
public:
    explicit Generator(unsigned seed):random(seed),mixed(seed%2!=0){}
    Generator(unsigned seed,int level,bool longer):random(seed),mixed(true),copyLevel(level),longCodes(longer){
        require(level>=0&&level<=2,"copy level");
    }
    void generate(Sample& s){
        require(s.bytes>=0&&s.bytes<524288&&s.tiles>=0&&s.tiles<=230400&&s.parsed>=0&&
            s.dc>=0&&s.hits>=0&&s.blocks>=0&&s.partial>=0&&s.partial<=8192&&
            s.skip>=0&&s.skip<=s.partial&&s.refined>=0&&s.refined<=s.partial,"input range");
        if(s.kind==0||s.kind==1)full(s);
        else if(s.kind==2)partial(s);
        else if(s.kind==3){
            s.body.resize(129);
            s.body[0]=2;
            for(int i=1;i<=128;i++)s.body[i]=byte(12+(i%71));
        }else{
            require(s.kind==4&&!s.bytes,"raw");
            s.area={0,0,width,height};s.body.resize(4*width*height);return;
        }
        require(int(s.body.size())==s.bytes,"encoded length");
    }
};
} // namespace synthetic
