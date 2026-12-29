#pragma once
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <bit>
#if defined(__AVX2__) && !defined(MVS_SCALAR)
#include <immintrin.h>
#elif defined(__aarch64__) && !defined(MVS_SCALAR)
#include <arm_neon.h>
#endif
namespace mvs {
using byte = std::uint8_t;
using Tile = std::array<std::int16_t,192>;
using Pixels = std::array<byte,256>;
struct Kernel {
    byte zig[64]{}, luma[64]{}, chroma[64]{};

static inline byte limit(int value) {
    // The reference output repeats every 1024 levels, with saturation
    // between the positive and negative halves.
    return byte(std::clamp(((value + 512) & 1023) - 384, 0, 255));
}
static inline byte clip(int v) { return byte(std::clamp(v,0,255)); }
    static constexpr int basis[4][8]={
        {8192,11363,10703,9633,8192,6437,4433,2260},
        {8192,9633,4433,-2259,-8192,-11362,-10704,-6436},
        {8192,6437,-4433,-11362,-8192,2261,10704,9633},
        {8192,2260,-10703,-6436,8192,9633,-4433,-11363}
    };
#if defined(__AVX2__) && !defined(MVS_SCALAR)
static inline __m256i scale(__m256i v,int factor) {
    return _mm256_mullo_epi32(v,_mm256_set1_epi32(factor));
}
static inline __m256i add(__m256i x,__m256i y) {return _mm256_add_epi32(x,y);}
static inline __m256i sub(__m256i x,__m256i y) {return _mm256_sub_epi32(x,y);}
template<int shift> static inline __m256i rounded(__m256i v) {
    return _mm256_srai_epi32(add(v,_mm256_set1_epi32(1<<(shift-1))),shift);
}
template<int shift> static void transform(const int *in,int *out) {
    __m256i x[8];
    for(int k=0;k<8;k++)x[k]=_mm256_loadu_si256(reinterpret_cast<const __m256i*>(in+8*k));
    // 13-bit basis chosen to match the reference integer rounding convention.
    for(int i=0;i<4;i++){
        const auto &m=basis[i];
        auto e=add(add(scale(x[0],m[0]),scale(x[2],m[2])),add(scale(x[4],m[4]),scale(x[6],m[6])));
        auto o=add(add(scale(x[1],m[1]),scale(x[3],m[3])),add(scale(x[5],m[5]),scale(x[7],m[7])));
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(out+8*i),rounded<shift>(add(e,o)));
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(out+8*(7-i)),rounded<shift>(sub(e,o)));
    }
}
#elif defined(__aarch64__) && !defined(MVS_SCALAR)
template<int shift> static void transform(const int *in,int *out) {
    // Use wrapping 32-bit arithmetic and the same signed rounding as x86.
    for(int col=0;col<8;col+=4){
        int32x4_t x[8];
        for(int k=0;k<8;k++)x[k]=vld1q_s32(in+col+8*k);
        for(int i=0;i<4;i++){
            const auto& m=basis[i];
            auto e=vdupq_n_s32(1<<(shift-1)),o=vdupq_n_s32(0);
            for(int k=0;k<8;k+=2){
                e=vmlaq_n_s32(e,x[k],m[k]);
                o=vmlaq_n_s32(o,x[k+1],m[k+1]);
            }
            vst1q_s32(out+col+8*i,vshrq_n_s32(vaddq_s32(e,o),shift));
            vst1q_s32(out+col+8*(7-i),vshrq_n_s32(vsubq_s32(e,o),shift));
        }
    }
}
#else
template<int shift> static void transform(const int *in,int *out) {
    for(int col=0;col<8;++col)for(int row=0;row<4;++row){
        std::uint32_t even=1u<<(shift-1),odd=0;
        for(int k=0;k<8;++k){
            auto v=std::uint32_t(in[8*k+col])*std::uint32_t(basis[row][k]);
            ((k&1)?odd:even)+=v;
        }
        out[8*row+col]=std::bit_cast<std::int32_t>(even+odd)>>shift;
        out[8*(7-row)+col]=std::bit_cast<std::int32_t>(even-odd)>>shift;
    }
}
#endif
#if defined(MVS_TAB_REPLAY) && defined(__AVX2__) && !defined(MVS_SCALAR)
#include "offline-74/transform-89-15.hpp"
#include "offline-74/color-89-17.hpp"
#endif
int plane(const std::int16_t *c,const byte *quant,byte *samples) {
    // Test all 63 positions. AC at the first or last slot must not be lost.
#if defined(__AVX2__) && !defined(MVS_SCALAR)
    __m256i nz=_mm256_setzero_si256();
    for(int k : {1,17,33,48})nz=_mm256_or_si256(nz,_mm256_loadu_si256(reinterpret_cast<const __m256i*>(c+k)));
    if(_mm256_testz_si256(nz,nz))return limit((int(c[0])*quant[0]+4)>>3);
#ifdef MVS_TAB_REPLAY
    if(fastStages){fastPlane(c,quant,samples);return -1;}
#endif
#elif defined(__aarch64__) && !defined(MVS_SCALAR)
    int16x8_t nz=vld1q_s16(c+1);
    for(int k=8;k<64;k+=8)nz=vorrq_s16(nz,vld1q_s16(c+k));
    if(!vmaxvq_u16(vreinterpretq_u16_s16(nz)))return limit((int(c[0])*quant[0]+4)>>3);
#else
    if(std::all_of(c+1,c+64,[](auto v){return v==0;}))return limit((int(c[0])*quant[0]+4)>>3);
#endif
    alignas(32) int a[64],b[64];
    for(int k=0;k<64;k++)a[zig[k]]=int(c[k])*quant[zig[k]];
    transform<11>(a,b);
    for(int i=0;i<64;i++)a[(i%8)*8+i/8]=b[i];
    transform<18>(a,b);
    for(int i=0;i<64;i++)samples[i]=limit(b[(i%8)*8+i/8]);
    return -1;
}
static inline void rgb(byte *dst,int y,int cb,int cr) {
    cb-=128;cr-=128;
    dst[0]=clip(y+((91881*cr+32768)>>16));
    dst[1]=clip(y+((32768-22554*cb-46802*cr)>>16));
    dst[2]=clip(y+((116130*cb+32768)>>16));dst[3]=255;
}
#if defined(MVS_FAST_LUMA) && defined(__AVX2__) && !defined(MVS_SCALAR)
// For constant chroma the color offsets are invariant over all 64 samples.
// rgb(0) and 255-rgb(255) yield the positive and negative parts exactly.
static inline void paintLuma(const byte *y,int cb,int cr,Pixels &out){
    byte low[4],high[4];rgb(low,0,cb,cr);rgb(high,255,cb,cr);
    int a,b;std::memcpy(&a,low,4);std::memcpy(&b,high,4);
    auto pos=_mm256_set1_epi32(a),neg=_mm256_set1_epi32(~b);
    for(int i=0;i<64;i+=8){
        auto gray=_mm256_cvtepu8_epi32(_mm_loadl_epi64(reinterpret_cast<const __m128i*>(y+i)));
        auto triplet=_mm256_mullo_epi32(gray,_mm256_set1_epi32(0x010101));
        auto rgba=_mm256_subs_epu8(_mm256_adds_epu8(triplet,pos),neg);
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(out.data()+i*4),rgba);
    }
}
#endif
void render(const Tile &tile,Pixels &out){
    byte y[64],cb[64],cr[64];
    int l=plane(tile.data(),luma,y);
    int b=plane(tile.data()+64,chroma,cb);
    int r=plane(tile.data()+128,chroma,cr);
    if(b>=0&&r>=0&&l>=0){
        byte p[4];rgb(p,l,b,r);
        for(int i=0;i<64;i++)std::memcpy(out.data()+4*i,p,4);
    }
#if defined(MVS_FAST_LUMA) && defined(__AVX2__) && !defined(MVS_SCALAR)
    else if(b>=0&&r>=0)paintLuma(y,b,r,out);
#endif
#if defined(MVS_TAB_REPLAY) && defined(__AVX2__) && !defined(MVS_SCALAR)
    else if(rapid)paintMixed(y,cb,cr,l,b,r,out);
#endif
    else for(int i=0;i<64;i++)rgb(out.data()+4*i,l<0?y[i]:l,b<0?cb[i]:b,r<0?cr[i]:r);
}
};
} // namespace mvs
