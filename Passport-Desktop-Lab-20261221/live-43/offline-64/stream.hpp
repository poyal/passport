#pragma once
#include "../MvsPixels.hpp"
#include <span>
#include <stdexcept>

namespace mvs {
inline void require(bool ok,const char* reason){
    if(!ok)throw std::runtime_error(reason);
}
using Bytes=std::span<const byte>;
#ifdef MVS_PATH_COUNTS
// The diagnostic receiver counts operations on the single producer only.
// No sample values, pixel positions or coefficient values are recorded.
struct PathCounts {
    int full=0,parsed=0,dc=0,units=0,blocks=0,partial=0,skipped=0,refined=0,narrow=0;
};
inline thread_local PathCounts paths;
#ifdef MVS_DETAIL_COUNTS
struct DetailCounts {
    std::int64_t copies=0,copyFinishNs=0,inlineFlushes=0,inlineNs=0;
    std::int64_t copyInlineNs=0,copyJoinNs=0,copyInlineFlushes=0;
    std::int64_t deferred=0,copyDrains=0,peak=0;
    std::int64_t symbols=0,hits=0,endings=0,shortBits=0,longBits=0;
};
inline thread_local DetailCounts details;
#endif
#endif
class Bits {
    Bytes remaining;
    std::uint32_t acc=0;
    int n=0;
public:
    explicit Bits(Bytes input):remaining(input){}
    int get(int width=1){
        require(width>=1&&width<=24,"bit width");
        while(n<width){
            require(!remaining.empty(),"truncated bits");
            acc=(acc<<8)|remaining.front();
            remaining=remaining.subspan(1);
            n+=8;
        }
        n-=width;
        return int((acc>>n)&((1u<<width)-1));
    }
    int unary(){
        int length=0;
        while(get())require(++length<=4096,"rice prefix");
        return length;
    }
    int dc(){
        const int k=unary();
        if(k==0&&!get())return 0;
        const int v=k==0?1:k<3?(1<<k)+get(k):8*k-16+get(3);
        return get()?-v:v;
    }
    // Look ahead at most one byte. Never fabricate padding at the end.
    int peekByte(){
        if(n<8){
            if(remaining.empty())return -1;
            acc=(acc<<8)|remaining.front();
            remaining=remaining.subspan(1);n+=8;
        }
        return (acc>>(n-8))&255;
    }
    // Return up to 12 lookahead bits, without supplying synthetic padding.
    int peek12(){
        while(n<12){
            if(remaining.empty())return -1;
            acc=(acc<<8)|remaining.front();
            remaining=remaining.subspan(1);n+=8;
        }
        return (acc>>(n-12))&4095;
    }
    // Four two-bit "unchanged" codes. The caller checks the tile bound.
    bool skipFour(){
        if(peekByte()!=0)return false;
        n-=8;return true;
    }
#ifdef MVS_TAB_REPLAY
    // Eight one-bit steps. A zero predictor uses a second sign bit on change.
    // Index by four zero flags and the next eight stream bits, twice.
    bool steps8(const std::int8_t* ref,std::int16_t* dst){
        while(n<16){
            if(remaining.empty())return false;
            acc=(acc<<8)|remaining.front();
            remaining=remaining.subspan(1);n+=8;
        }
        struct Group{std::uint32_t deltas,width;};
        static const auto table=[](){
            std::array<Group,4096> out{};
            for(unsigned index=0;index<out.size();++index){
                auto& g=out[index];
                for(int j=0;j<4;++j){
                    if(!(index&(128u>>g.width++)))continue;
                    const bool neg=(index&(256u<<j))&&(index&(128u>>g.width++));
                    g.deltas|=(neg?255u:1u)<<(8*j);
                }
            }
            return out;
        }();
        const auto base=_mm_loadl_epi64(reinterpret_cast<const __m128i*>(ref));
        const auto zero=_mm_setzero_si128();
        const unsigned mask=_mm_movemask_epi8(_mm_cmpeq_epi8(base,zero))&255;
        const unsigned word=(acc>>(n-16))&65535;
        const auto& a=table[((mask&15)<<8)|(word>>8)];
        const auto& b=table[((mask>>4)<<8)|((word>>(8-a.width))&255)];
        n-=int(a.width+b.width);
        const auto v=_mm_set_epi32(0,0,int(b.deltas),int(a.deltas));
        const auto sign=_mm_cmpgt_epi8(zero,base);
        const auto delta=_mm_sub_epi8(_mm_xor_si128(v,sign),sign);
        // Wrap at signed byte width before extending, exactly like step().
        _mm_storeu_si128(reinterpret_cast<__m128i*>(dst),_mm_cvtepi8_epi16(_mm_add_epi8(base,delta)));
        return true;
    }
    // Probe a whole residual without consuming a partial match or padding.
    bool zeroRun(int length){
        if(length<1||length>63||length>n+int(std::min<std::size_t>(remaining.size(),8))*8)return false;
        auto probe=*this;
        while(length>24){
            if(probe.get(24))return false;
            length-=24;
        }
        if(probe.get(length))return false;
        *this=probe;
        return true;
    }
#endif
    // Three short signed unit deltas. Other codes stay in the regular reader.
    bool unitDC(const Tile& prior,Tile& c){
        const int p=peek12();
        if(p<0||(p&0xdb0)!=0x490)return false;
        n-=9;
        c[64]=std::int16_t((prior[64]/2-1+2*((p>>9)&1))*2);
        c[128]=std::int16_t((prior[128]/2-1+2*((p>>6)&1))*2);
        c[0]=std::int16_t(prior[0]-1+2*((p>>3)&1));
        return true;
    }
    int shortDC(){
        struct Prefix{int value,size;};
        static constexpr auto table=[]{
            std::array<Prefix,256> a{};
            for(int p=0;p<256;++p){
                // 00, 01s, 10xs, 110xxs, 1110xxxs. Longer forms fall back.
                int width=p<64?2:p<128?3:p<192?4:p<224?6:p<240?8:0;
                if(!width)continue;
                int code=p>>(8-width);
                int v=width==2?0:width==3?1:width==4?2+((code>>1)&1):
                    width==6?4+((code>>1)&3):8+((code>>1)&7);
                a[p]={code&1?-v:v,width};
            }
            return a;
        }();
        const int p=peekByte();
        if(p<0||!table[p].size)return dc();
        n-=table[p].size;
        return table[p].value;
    }
    int ac(bool nearDC){
        const int k=unary();
        int v;
        if(nearDC)v=k<4?2+4*k+get(2):8*k-14+get(3);
        else v=k<2?(2<<k)+get(k+1):8*k-8+get(3);
        return get()?-v:v;
    }
    int run(){
        if(!get())return 1;
        int small=get(4);
        if(small<15)return 2+small;
        int result=17;
        for(int shift=0;shift<=14;shift+=7){
            int b=get(8);
            result+=(shift==14?b:(b&127))<<shift;
            if(b<128)break;
        }
        return result;
    }
    void luma(Tile& out,int threshold,int pos=1){
        while(pos<64){
            const bool nearDC=pos<=5;
            const int scale=threshold<15?(pos<threshold?8:16):(nearDC||pos<threshold?2:8);
            if(get()){
                out[pos++]=std::int16_t(scale*ac(nearDC));
                continue;
            }
            const int code=get(2);
            if(code!=1){
                out[pos++]=std::int16_t(code==0?0:code==2?scale:-scale);
                continue;
            }
            if(!get())break;
            const int length=get(2);
            pos+=length+3;
            if(length==3){
                int more;
                do{more=get(3);pos+=more;}while(more==7&&pos<64);
            }
        }
    }
#ifdef MVS_TAB_REPLAY
    // Decode up to three complete 3-bit AC symbols in a constant scale
    // region. Unconsumed long codes and short tails go to the normal reader.
    void groupLuma(Tile& out,int threshold,int pos=1){
        struct Trio {std::int16_t values[3];byte count;};
        static constexpr auto lut=[]{
            std::array<Trio,512> table{};
            for(int i=0;i<512;++i)for(int j=0;j<3;++j){
                int code=(i>>(6-3*j))&7;
                if(code==1||code>3)break;
                table[i].values[j]=std::int16_t(code==0?0:code==2?2:-2);
                ++table[i].count;
            }
            return table;
        }();
        if(threshold>=15)while(pos<=61&&pos+2<threshold){
            int v=peek12();
            if(v<0)break;
            const auto& t=lut[v>>3];
            if(t.count==0){
                if((v>>8)==2){n-=4;return;}
                break;
            }
            // Zero-filled tail is overwritten by any following symbols.
            std::memcpy(out.data()+pos,t.values,6);
            pos+=t.count;n-=3*t.count;
        }
        luma(out,threshold,pos);
    }
    // Peek only. Commit once the complete short luma band including EOB
    // is present and every symbol belongs to the same scale region.
    bool denseBand(Tile& out,int threshold){
        if(threshold<15||remaining.size()<8)return false;
        std::uint64_t next;
        std::memcpy(&next,remaining.data(),8);
        const auto word=((std::uint64_t(acc)<<32)<<(32-n))|(_byteswap_uint64(next)>>n);
        // Stop at 1xx (long AC) or 001 (run/EOB). Check 17 triplets.
        auto boundaries=(word|((word<<2)&~(word<<1)))&0x9249249249248000ull;
        const int bits=std::countl_zero(boundaries);
        if(bits>48||((word>>(60-bits))&15)!=2)return false;
        const int count=bits/3;
        if(count>=threshold)return false;
        auto unpack=[&](unsigned codes,int left){
            auto lane=_mm256_srlv_epi32(_mm256_set1_epi32(int(codes)),
                _mm256_setr_epi32(21,18,15,12,9,6,3,0));
            auto result=_mm256_sub_epi32(_mm256_and_si256(lane,_mm256_set1_epi32(2)),
                _mm256_slli_epi32(_mm256_and_si256(lane,_mm256_set1_epi32(1)),2));
            return _mm256_and_si256(result,_mm256_cmpgt_epi32(_mm256_set1_epi32(left),
                _mm256_setr_epi32(0,1,2,3,4,5,6,7)));
        };
        auto a=unpack(unsigned(word>>40),count),b=unpack(unsigned(word>>16),count-8);
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(out.data()+1),
            _mm256_permute4x64_epi64(_mm256_packs_epi32(a,b),0xd8));
        const int used=bits+4;
        if(used<=n)n-=used;
        else{
            const int bytes=(used-n+7)/8;
            remaining=remaining.subspan(bytes);
            n+=8*bytes-used;
            acc=unsigned(word>>(64-used-n));
        }
        return true;
    }
    // Eight signed unit/zero AC symbols under a single scale. Stop before
    // long codes, run lengths, EOB, a scale change or the edge of the tile.
    void wideLuma(Tile& out,int threshold){
        int pos=1;
        if(threshold>=15)while(pos<=56&&pos+7<threshold){
            while(n<24&&!remaining.empty()){
                acc=(acc<<8)|remaining.front();
                remaining=remaining.subspan(1);n+=8;
            }
            if(n<24)break;
            const auto v=(acc>>(n-24))&0xffffffu;
            // 000 -> 0, 010 -> +2, 011 -> -2. Any 1xx or 001 is a boundary.
            if((v&0x924924u)||(v&~(v>>1)&0x249249u))break;
            const auto codes=_mm256_srlv_epi32(_mm256_set1_epi32(int(v)),
                _mm256_setr_epi32(21,18,15,12,9,6,3,0));
            const auto values=_mm256_sub_epi32(_mm256_and_si256(codes,_mm256_set1_epi32(2)),
                _mm256_slli_epi32(_mm256_and_si256(codes,_mm256_set1_epi32(1)),2));
            _mm_storeu_si128(reinterpret_cast<__m128i*>(out.data()+pos),
                _mm_packs_epi32(_mm256_castsi256_si128(values),_mm256_extracti128_si256(values,1)));
            n-=24;pos+=8;
        }
        groupLuma(out,threshold,pos);
    }
#endif
    template<bool packed=false> void shortLuma(Tile& out,int threshold){
        for(int pos=1;pos<64;pos++){
            if constexpr(packed){
                // Four consecutive signed unit coefficients at scale 2.
                // Check the threshold and the last tile slot before consuming.
                if(threshold>=15&&pos<=60&&pos+3<threshold){
                    const int v=peek12();
                    if(v>=0&&(v&0xdb6)==0x492){
#ifdef MVS_PATH_COUNTS
                        ++paths.blocks;
#endif
                        n-=12;
                        for(int j=0;j<4;j++)out[pos+j]=std::int16_t(2-4*((v>>(9-j*3))&1));
                        pos+=3;
                        continue;
                    }
                }
            }
            int p=peekByte();
            if(p<0||p>=128||(p>>4)==3){luma(out,threshold,pos);return;}
            if((p>>4)==2){n-=4;return;}
            n-=3;
            int scale=threshold<15?(pos<threshold?8:16):(pos<=5||pos<threshold?2:8);
            out[pos]=std::int16_t(p<64?0:p<96?scale:-scale);
        }
    }
    // ITU-T T.81, table K.5. The long codes enumerate the remaining
    // run/size combinations in ascending order after the explicit prefix.
private:
    static constexpr int counts[]={0,2,1,3,3,2,4,3,5,5,4,4,0,0,1,125};
    static constexpr auto symbols=[]{
        constexpr byte prefix[]={
            1,2,3,0,4,0x11,5,0x12,0x21,0x31,0x41,6,0x13,0x51,0x61,
            7,0x22,0x71,0x14,0x32,0x81,0x91,0xa1,8,0x23,0x42,0xb1,
            0xc1,0x15,0x52,0xd1,0xf0,0x24,0x33,0x62,0x72,0x82};
        std::array<byte,162> values{};
        bool used[256]{};
        int at=0;
        for(byte v:prefix){values[at++]=v;used[v]=true;}
        for(int v=1;v<256;v++)if(!used[v]&&(v&15)>0&&(v&15)<=10)values[at++]=byte(v);
        return values;
    }();
    struct ShortAC {byte width,zeros;std::int16_t value;};
    static constexpr auto lookup=[]{
        std::array<ShortAC,256> out{};
        for(int p=0;p<256;p++){
            int code=0,at=0;
            for(int len=1;len<=8;len++){
                code=2*code+((p>>(8-len))&1);
                if(code<counts[len-1]){
                    int s=symbols[at+code],bits=s&15;
                    if(!s)out[p]={byte(len),0,0}; // end of block
                    else if(bits&&len+bits<=8){
                        int v=(p>>(8-len-bits))&((1<<bits)-1);
                        if(v<(1<<(bits-1)))v-=(1<<bits)-1;
                        out[p]={byte(len+bits),byte(s>>4),std::int16_t(v)};
                    }
                    break;
                }
                code-=counts[len-1];at+=counts[len-1];
            }
        }
        return out;
    }();
public:
    int symbol(){
        int index=0,code=0;
        for(int size:counts){
            code=code*2+get();
            if(code<size)return symbols[index+code];
            code-=size;index+=size;
        }
        throw std::runtime_error("invalid AC code");
    }
#ifdef MVS_TAB_REPLAY
    // A zero DC step and an immediate end-of-block on each chroma plane.
    // Test a copy, leaving the normal reader intact on any other prefix.
    bool sameChroma(){
        auto probe=*this;
        for(int i=0;i<2;++i){
            if(probe.peekByte()<0||probe.get())return false;
            const int p=probe.peekByte();
            if(p<0||!lookup[p].width||lookup[p].value)return false;
            probe.n-=lookup[p].width;
        }
        *this=probe;
        return true;
    }
#endif
    template<bool fast=false> void chroma(std::int16_t* channel,int limit){
        int pos=1;
        while(pos<=limit){
            if constexpr(fast){
                // Consume only a complete symbol plus its magnitude. A short
                // tail or a longer code still starts at the same bit position.
                const int p=peekByte();
#ifdef MVS_DETAIL_COUNTS
                ++details.symbols;
#endif
                if(p>=0&&lookup[p].width){
                    const auto item=lookup[p];
#ifdef MVS_DETAIL_COUNTS
                    ++details.hits;
                    details.shortBits+=item.width;
                    details.endings+=!item.value;
#endif
                    n-=item.width;
                    if(!item.value)break;
                    pos+=item.zeros;
                    channel[std::min(pos,63)]=item.value;
                    pos++;
                    continue;
                }
            }
#ifdef MVS_DETAIL_COUNTS
            const auto before=remaining.size()*8+n;
#endif
            const int s=symbol(),bits=s&15;
#ifdef MVS_DETAIL_COUNTS
            if constexpr(fast){
                details.longBits+=before-(remaining.size()*8+n)+bits;
                details.endings+=!s;
            }
#endif
            if(!bits){
                if(s==240){pos+=16;continue;}
                break;
            }
            pos+=s>>4;
            int v=get(bits);
            if(v<(1<<(bits-1)))v-=(1<<bits)-1;
            channel[std::min(pos,63)]=std::int16_t(v);
            pos++;
        }
    }
};
} // namespace mvs
