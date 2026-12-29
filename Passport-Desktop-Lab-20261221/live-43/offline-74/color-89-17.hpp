// Inside Kernel. A nonnegative plane value is constant, so its sample
// buffer is uninitialized and must never be loaded. Match rgb() exactly.
bool rapid=false;
static void paintMixed(const byte* y,const byte* cb,const byte* cr,int l,int b,int r,Pixels& dst){
    const auto bias=_mm256_set1_epi32(128);
    const auto half=_mm256_set1_epi32(32768);
    for(int i=0;i<64;i+=8){
        auto samples=[&](const byte* p,int fixed){
            if(fixed>=0)return _mm256_set1_epi32(fixed);
            return _mm256_cvtepu8_epi32(_mm_loadl_epi64(reinterpret_cast<const __m128i*>(p+i)));
        };
        auto gray=samples(y,l);
        auto u=_mm256_sub_epi32(samples(cb,b),bias),v=_mm256_sub_epi32(samples(cr,r),bias);
        auto mul=[](__m256i x,int k){return _mm256_mullo_epi32(x,_mm256_set1_epi32(k));};
        auto channel=[&](__m256i c){
            auto a=_mm256_add_epi32(gray,_mm256_srai_epi32(_mm256_add_epi32(c,half),16));
            return _mm256_min_epi32(_mm256_set1_epi32(255),_mm256_max_epi32(a,_mm256_setzero_si256()));
        };
        auto red=channel(mul(v,91881)),blue=channel(mul(u,116130));
        auto green=channel(_mm256_add_epi32(mul(u,-22554),mul(v,-46802)));
        auto rg=_mm256_or_si256(red,_mm256_slli_epi32(green,8));
        auto ba=_mm256_or_si256(_mm256_set1_epi32(-16777216),_mm256_slli_epi32(blue,16));
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(dst.data()+4*i),_mm256_or_si256(rg,ba));
    }
}
