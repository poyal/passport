// Offline experiment, fixed-size batches of signed Y, Cb, Cr coefficients.
// No packet parser. The 8x8 transform uses an integer cosine matrix with
// paired output rows. Each AVX2 lane handles a different input column.
#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <vector>
#include <immintrin.h>
#include <io.h>
#include <fcntl.h>

using byte = std::uint8_t;
using Tile = std::array<std::int16_t,192>;
using Pixels = std::array<byte,256>;
constexpr int count = 8192;
static byte zig[64], luma[64], chroma[64];

static inline byte limit(int value) {
    // The reference output repeats every 1024 levels, with saturation
    // between the positive and negative halves.
    return byte(std::clamp(((value + 512) & 1023) - 384, 0, 255));
}
static inline byte clip(int v) { return byte(std::clamp(v,0,255)); }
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
    constexpr int basis[4][8]={
        {8192,11363,10703,9633,8192,6437,4433,2260},
        {8192,9633,4433,-2259,-8192,-11362,-10704,-6436},
        {8192,6437,-4433,-11362,-8192,2261,10704,9633},
        {8192,2260,-10703,-6436,8192,9633,-4433,-11363}
    };
    for(int i=0;i<4;i++){
        const auto &m=basis[i];
        auto e=add(add(scale(x[0],m[0]),scale(x[2],m[2])),add(scale(x[4],m[4]),scale(x[6],m[6])));
        auto o=add(add(scale(x[1],m[1]),scale(x[3],m[3])),add(scale(x[5],m[5]),scale(x[7],m[7])));
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(out+8*i),rounded<shift>(add(e,o)));
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(out+8*(7-i)),rounded<shift>(sub(e,o)));
    }
}
static int plane(const std::int16_t *c,const byte *quant,byte *samples) {
    // Test all 63 positions. AC at the first or last slot must not be lost.
    __m256i nz=_mm256_setzero_si256();
    for(int k : {1,17,33,48})nz=_mm256_or_si256(nz,_mm256_loadu_si256(reinterpret_cast<const __m256i*>(c+k)));
    if(_mm256_testz_si256(nz,nz))return limit((int(c[0])*quant[0]+4)>>3);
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
static void render(const Tile &tile,Pixels &out){
    byte y[64],cb[64],cr[64];
    int l=plane(tile.data(),luma,y);
    int b=plane(tile.data()+64,chroma,cb);
    int r=plane(tile.data()+128,chroma,cr);
    if(b>=0&&r>=0&&l>=0){
        byte p[4];rgb(p,l,b,r);
        for(int i=0;i<64;i++)std::memcpy(out.data()+4*i,p,4);
    }else for(int i=0;i<64;i++)rgb(out.data()+4*i,l<0?y[i]:l,b<0?cb[i]:b,r<0?cr[i]:r);
}
static bool exact(void *dst,size_t n){return std::fread(dst,1,n,stdin)==n;}
int main(){
    _setmode(_fileno(stdin),_O_BINARY);
    if(!exact(zig,64))return 2;
    bool seen[64]={};
    for(byte n:zig){if(n>=64||seen[n])return 3;seen[n]=true;}
    std::vector<Tile> in(count);
    std::vector<Pixels> expected(count),actual(count);
    const char *names[]={"flat","edge","detail","chroma","mixed"};
    for(auto kind:names){
        if(!exact(luma,64)||!exact(chroma,64)||!exact(in.data(),count*sizeof(Tile))||
           !exact(expected.data(),count*sizeof(Pixels)))return 4;
        double ms[21];
        for(int pass=-6;pass<21;pass++){
            const auto t=std::chrono::steady_clock::now();
            for(int i=0;i<count;i++)render(in[i],actual[i]);
            const auto stop=std::chrono::steady_clock::now();
            if(pass>=0)ms[pass]=std::chrono::duration<double,std::milli>(stop-t).count();
            if(expected!=actual){
                for(int i=0;i<count;i++)if(expected[i]!=actual[i]){
                    std::fprintf(stderr,"pixel mismatch in %s tile %d\n",kind,i);break;
                }
                return 5;
            }
        }
        std::printf("{\"kind\":\"%s\",\"count\":%d,\"samples\":[",kind,count);
        for(int i=0;i<21;i++)std::printf("%s%.4f",i?",":"",ms[i]);
        std::printf("]}\n");
    }
    return std::getc(stdin)==EOF?0:6;
}
