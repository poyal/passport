#pragma once
#include "latest.hpp"

namespace latest {
// Optional local pipe encoding. Each bit addresses one run of four RGBA
// pixels in a complete output. The baseline is the last complete output,
// not the current desktop. Sparse boxes never mutate the baseline.
class Compact {
    std::vector<byte> previous, encoded;
    static bool equal16(const byte* a,const byte* b){
        return std::memcmp(a,b,16)==0;
    }
public:
    // kind 0 ordinary boxes, 1 complete baseline, 2 lossless delta.
    unsigned prepare(Output& out,int w,int h){
        const auto bytes=out.bytes.size();
        if(bytes<1048576||bytes%512||bytes!=std::size_t(w)*h*4||
           out.boxes.size()!=1||out.boxes.front()!=Rect{0,0,w,h})return 0;
        if(previous.size()!=bytes)return 1;
        const auto* a=out.bytes.data();
        const auto* b=previous.data();
        // Avoid packing a dense video image. This sample only decides whether
        // to try the exact comparison, never which pixels to send.
        unsigned same=0;
        for(std::size_t k=0;k<256;k++){
            auto p=(k*(bytes/16)/256)*16;
            same+=equal16(a+p,b+p);
        }
        if(same<64)return 1;
        const auto mask=bytes/128;
        if(encoded.size()!=bytes)encoded.resize(bytes);
        std::size_t cursor=mask;
        for(std::size_t i=0;i<mask;i++){
            byte flags=0;
            for(unsigned j=0;j<8;j++,a+=16,b+=16){
                if(equal16(a,b))continue;
                if(cursor+16>bytes*7/8)return 1;
                flags|=byte(1u<<j);
                std::memcpy(encoded.data()+cursor,a,16);
                cursor+=16;
            }
            encoded[i]=flags;
        }
        size=cursor;
        return 2;
    }
    Bytes data(const Output& out,unsigned kind)const{
        if(kind==2)return {encoded.data(),size};
        return out.bytes;
    }
    void commit(Output& out,unsigned kind){
        if(kind)previous.swap(out.bytes);
    }
private:
    std::size_t size=0;
};
} // namespace latest
