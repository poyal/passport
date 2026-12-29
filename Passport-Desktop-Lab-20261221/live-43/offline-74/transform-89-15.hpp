// Included in Kernel only by the isolated AVX2 tab replay.
bool fastStages=false;
static void transpose8(const int* in,int* out){
    __m256i pairs[8],quads[8];
    for(int i=0;i<8;i+=2){
        auto a=_mm256_load_si256(reinterpret_cast<const __m256i*>(in+8*i));
        auto b=_mm256_load_si256(reinterpret_cast<const __m256i*>(in+8*i+8));
        pairs[i]=_mm256_unpacklo_epi32(a,b);
        pairs[i+1]=_mm256_unpackhi_epi32(a,b);
    }
    for(int i:{0,4}){
        quads[i]=_mm256_unpacklo_epi64(pairs[i],pairs[i+2]);
        quads[i+1]=_mm256_unpackhi_epi64(pairs[i],pairs[i+2]);
        quads[i+2]=_mm256_unpacklo_epi64(pairs[i+1],pairs[i+3]);
        quads[i+3]=_mm256_unpackhi_epi64(pairs[i+1],pairs[i+3]);
    }
    for(int i=0;i<4;i++){
        auto dst=reinterpret_cast<__m256i*>(out+8*i);
        _mm256_store_si256(dst,_mm256_permute2x128_si256(quads[i],quads[i+4],0x20));
        _mm256_store_si256(dst+4,_mm256_permute2x128_si256(quads[i],quads[i+4],0x31));
    }
}
static void packRow(byte* out,__m256i v){
    // Match limit() even when a wrapped coefficient crosses the 10-bit period.
    auto t=sub(_mm256_and_si256(add(v,_mm256_set1_epi32(512)),_mm256_set1_epi32(1023)),_mm256_set1_epi32(384));
    auto q=_mm_packs_epi32(_mm256_castsi256_si128(t),_mm256_extracti128_si256(t,1));
    _mm_storel_epi64(reinterpret_cast<__m128i*>(out),_mm_packus_epi16(q,q));
}
void fastPlane(const std::int16_t* c,const byte* quant,byte* samples){
    const auto tail=_mm256_or_si256(
        _mm256_loadu_si256(reinterpret_cast<const __m256i*>(c+16)),
        _mm256_or_si256(_mm256_loadu_si256(reinterpret_cast<const __m256i*>(c+32)),
                         _mm256_loadu_si256(reinterpret_cast<const __m256i*>(c+48))));
    const bool shortBlock=_mm256_testz_si256(tail,tail)!=0;
    if(shortBlock&&zig[0]==0&&zig[1]==1&&zig[2]==8){
        const auto rest=_mm256_loadu_si256(reinterpret_cast<const __m256i*>(c+3));
        if(_mm256_testz_si256(rest,rest)){
            // Only DC and the first horizontal and vertical frequencies.
            // Vertical rounding is applied before the horizontal pass.
            const auto wave=_mm256_setr_epi32(basis[0][1],basis[1][1],basis[2][1],basis[3][1],
                -basis[3][1],-basis[2][1],-basis[1][1],-basis[0][1]);
            auto vertical=rounded<11>(add(scale(_mm256_set1_epi32(int(c[0])*quant[0]),8192),
                scale(wave,int(c[2])*quant[8])));
            auto ac=rounded<11>(scale(_mm256_set1_epi32(int(c[1])*quant[1]),8192));
            auto horizontal=_mm256_mullo_epi32(wave,ac);
            alignas(32) int rows[8];
            _mm256_store_si256(reinterpret_cast<__m256i*>(rows),scale(vertical,8192));
            for(int i=0;i<8;i++)packRow(samples+8*i,rounded<18>(add(_mm256_set1_epi32(rows[i]),horizontal)));
            return;
        }
    }
    alignas(32) int a[64]{},b[64];
    const int end=shortBlock?16:64;
    for(int i=0;i<end;i++)a[zig[i]]=int(c[i])*quant[zig[i]];
    transform<11>(a,b);
    transpose8(b,a);
    transform<18>(a,b);
    transpose8(b,a);
    for(int i=0;i<8;++i)packRow(samples+8*i,_mm256_load_si256(reinterpret_cast<const __m256i*>(a+8*i)));
}
