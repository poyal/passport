#pragma once
#include "latest.hpp"

namespace latest {
// Local display pipe only. Never transform masks or a non-opaque pixel.
// The compact encoder retains its original RGBA reference.
class OpaqueRgb {
    std::vector<byte> storage;
public:
    bool pack(Bytes& body,std::size_t prefix){
        if(body.size()<1048576||prefix>=body.size()||prefix%4||(body.size()-prefix)%16)return false;
        const auto length=prefix+(body.size()-prefix)/4*3;
        if(storage.size()<length+4)storage.resize(length+4);
        if(prefix)std::memcpy(storage.data(),body.data(),prefix);
        auto dst=storage.data()+prefix;
        for(std::size_t i=prefix;i<body.size();i+=16,dst+=12){
#if defined(__AVX2__)
            const auto p=_mm_loadu_si128(reinterpret_cast<const __m128i*>(body.data()+i));
            if(!_mm_testc_si128(p,_mm_set1_epi32(-16777216)))return false;
            const auto select=_mm_setr_epi8(0,1,2,4,5,6,8,9,10,12,13,14,-1,-1,-1,-1);
            _mm_storeu_si128(reinterpret_cast<__m128i*>(dst),_mm_shuffle_epi8(p,select));
#else
            for(int j=0;j<4;j++){
                if(body[i+4*j+3]!=255)return false;
                std::memcpy(dst+3*j,body.data()+i+4*j,3);
            }
#endif
        }
        body=Bytes{storage.data(),length};
        return true;
    }
};

// Optional local pipe encoding. Each bit addresses one run of four RGBA
// pixels in output order. Kinds 1..4 commit all their pixels. A kind 0
// bypass never changes either reference. No dependency on input IDs.
class Compact {
    std::vector<byte> previous, encoded, cropped;
    Rect lastLarge{};
    int stride=0;
    static bool equal16(const byte* a,const byte* b){
        return std::memcmp(a,b,16)==0;
    }
public:
    // kind 0 ordinary boxes, 1 complete baseline, 2 lossless delta.
    // 3 = raw rectangles with reference update, 4 = rectangle bitmap.
    unsigned prepare(Output& out,int w,int h,bool regions=false,bool stable=false){
        const auto bytes=out.bytes.size();
        const auto full=std::size_t(w)*h*4;
        if(!bytes||full<1048576||full%512)return 0;
        stride=4*w;
        const bool whole=bytes==full&&out.boxes.size()==1&&out.boxes.front()==Rect{0,0,w,h};
        if(whole)lastLarge={};
        if(whole&&previous.size()!=full)return 1;
        if(!whole){
            if(!regions||previous.size()!=full)return 0;
            if(bytes<32768||bytes%512)return 3;
            // Avoid copying a large moving window twice just to learn it
            // does not compress. Frozen references remain identical at both
            // ends. A subsequent delta reconstructs the entire packed region.
            if(stable){
                for(auto r:out.boxes)if(std::size_t(r.w)*r.h*4>bytes/2){
                    const bool moved=lastLarge.w&&!(lastLarge==r);
                    lastLarge=r;
                    if(moved)return 0;
                    break;
                }
            }
        }
        const auto raw=whole?1u:3u;
        const auto* a=out.bytes.data();
        const byte* b=previous.data();
        if(!whole){
            cropped.resize(bytes);
            std::size_t p=0;
            for(const auto& r:out.boxes)for(int j=0;j<r.h;j++){
                std::memcpy(cropped.data()+p,b+(r.y+j)*stride+4*r.x,4*r.w);
                p+=4*r.w;
            }
            b=cropped.data();
        }
        // Avoid packing a dense video image. This sample only decides whether
        // to try the exact comparison, never which pixels to send.
        unsigned same=0;
        for(std::size_t k=0;k<256;k++){
            auto p=(k*(bytes/16)/256)*16;
            same+=equal16(a+p,b+p);
        }
        if(same<64)return raw;
        const auto mask=bytes/128;
        if(encoded.size()<bytes)encoded.resize(bytes);
        std::size_t cursor=mask;
        for(std::size_t i=0;i<mask;i++){
            byte flags=0;
            for(unsigned j=0;j<8;j++,a+=16,b+=16){
                if(equal16(a,b))continue;
                if(cursor+16>bytes*7/8)return raw;
                flags|=byte(1u<<j);
                std::memcpy(encoded.data()+cursor,a,16);
                cursor+=16;
            }
            encoded[i]=flags;
        }
        size=cursor;
        return whole?2u:4u;
    }
    Bytes data(const Output& out,unsigned kind)const{
        if(kind==2||kind==4)return {encoded.data(),size};
        return out.bytes;
    }
    void commit(Output& out,unsigned kind){
        if(kind==1||kind==2)previous.swap(out.bytes);
        if(kind==3||kind==4){
            std::size_t p=0;
            for(const auto& r:out.boxes)for(int j=0;j<r.h;j++){
                std::memcpy(previous.data()+(r.y+j)*stride+4*r.x,out.bytes.data()+p,4*r.w);
                p+=4*r.w;
            }
        }
    }
private:
    std::size_t size=0;
};
} // namespace latest
