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

#include "../MvsPixels.hpp"
using namespace mvs;
constexpr int count=8192;
static bool exact(void *dst,size_t n){return std::fread(dst,1,n,stdin)==n;}
int main(){
    Kernel kernel;
    auto& zig=kernel.zig;
    auto& luma=kernel.luma;
    auto& chroma=kernel.chroma;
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
            for(int i=0;i<count;i++)kernel.render(in[i],actual[i]);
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
