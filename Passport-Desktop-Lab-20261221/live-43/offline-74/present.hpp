#pragma once
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#endif
#include "../offline-64/decoder.hpp"
#include <chrono>
#include <condition_variable>
#include <mutex>

namespace latest {
using namespace mvs;
using Clock=std::chrono::steady_clock;
using Ms=std::chrono::milliseconds;

// Windows' default timed CV wait can round a 4 ms deadline up to a system
// tick. Keep one unnamed, non-periodic timer per consumer. Never request a
// change to the system clock period. No timer ticks at all on an idle screen.
class PresentationWait {
#if defined(_WIN32) && defined(CREATE_WAITABLE_TIMER_HIGH_RESOLUTION)
    HANDLE timer=CreateWaitableTimerExW(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                                      TIMER_MODIFY_STATE|SYNCHRONIZE);
#endif
public:
    PresentationWait()=default;
    PresentationWait(const PresentationWait&)=delete;
    ~PresentationWait(){
#if defined(_WIN32) && defined(CREATE_WAITABLE_TIMER_HIGH_RESOLUTION)
        if(timer)CloseHandle(timer);
#endif
    }
    void until(std::condition_variable& cv,std::unique_lock<std::mutex>& lock,Clock::time_point due){
#if defined(_WIN32) && defined(CREATE_WAITABLE_TIMER_HIGH_RESOLUTION)
        if(timer){
            LARGE_INTEGER at;
            at.QuadPart=-std::chrono::duration_cast<std::chrono::nanoseconds>(due-Clock::now()).count()/100;
            if(at.QuadPart>=0)return;
            if(SetWaitableTimer(timer,&at,0,nullptr,nullptr,FALSE)){
                // The deadline is immutable until the pending image is taken.
                // The caller rechecks stop/cancel/ready on reacquiring the lock.
                lock.unlock();
                DWORD status=WaitForSingleObject(timer,32);
                lock.lock();
                if(status==WAIT_OBJECT_0||status==WAIT_TIMEOUT)return;
            }
        }
#endif
        cv.wait_until(lock,due);
    }
};

// Average each 2x2 RGBA block exactly once, with integer rounding.
// Independent scalar borders also cover odd source dimensions.
inline void reduce(const byte* a,const byte* b,byte* out,int width){
    int i=0;
#if defined(__AVX2__) && !defined(MVS_SCALAR)
    auto pair=[](const byte* top,const byte* bot){
        const __m256i x=_mm256_cvtepu8_epi16(_mm_loadu_si128(reinterpret_cast<const __m128i*>(top)));
        const __m256i y=_mm256_cvtepu8_epi16(_mm_loadu_si128(reinterpret_cast<const __m128i*>(bot)));
        const __m256i v=_mm256_add_epi16(x,y);
        return _mm256_add_epi16(v,_mm256_srli_si256(v,8));
    };
    for(;2*i+8<=width;i+=4){
        int k=8*i;
        auto sum=_mm256_unpacklo_epi64(pair(a+k,b+k),pair(a+k+16,b+k+16));
        sum=_mm256_permute4x64_epi64(sum,_MM_SHUFFLE(3,1,2,0));
        auto v=_mm256_srli_epi16(_mm256_add_epi16(sum,_mm256_set1_epi16(2)),2);
        auto p=_mm_packus_epi16(_mm256_castsi256_si128(v),_mm256_extracti128_si256(v,1));
        _mm_storeu_si128(reinterpret_cast<__m128i*>(out+i*4),_mm_or_si128(p,_mm_set1_epi32(-16777216)));
    }
#elif defined(__aarch64__) && !defined(MVS_SCALAR)
    for(;2*i+16<=width;i+=8){
        auto x=vld4q_u8(a+8*i),y=vld4q_u8(b+8*i);
        uint8x8x4_t z;
        for(int c=0;c<3;c++){
            auto pair=vpaddlq_u8(x.val[c]);
            z.val[c]=vrshrn_n_u16(vpadalq_u8(pair,y.val[c]),2);
        }
        z.val[3]=vdup_n_u8(255);
        vst4_u8(out+4*i,z);
    }
#endif
    for(;2*i<width;i++){
        int k=8*i,dx=2*i+1<width?4:0;
        for(int c=0;c<3;c++)out[4*i+c]=byte((a[k+c]+a[k+c+dx]+b[k+c]+b[k+c+dx]+2)/4);
        out[4*i+3]=255;
    }
}
} // namespace latest
