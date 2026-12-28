#pragma once
#include "latest.hpp"

namespace latest {
// Optional local transport after the compact encoder. Independent per
// output. A collision can only cost compression, never change a pixel.
// Little endian: byte count, table count, literal prefix (size % 32),
// u16 indices, exact 16-byte words. Keep any short delta mask prefix
// literal so that all pixel blocks retain their original alignment.
class BlockTable {
    std::vector<byte> data;
    std::vector<std::uint16_t> slots;
    static U32 bucket(const byte* p) {
        std::uint64_t a,b;
        std::memcpy(&a,p,8);
        std::memcpy(&b,p+8,8);
        return U32(((a^std::rotl(b,23))*0x9e3779b97f4a7c15ULL)>>48);
    }
public:
    bool encode(Bytes& body){
        const auto size=body.size();
        if(size<1048576||size>5120u*2880u*4u||size%4)return false;
        const auto prefix=size%32,count=(size-prefix)/16,offset=8+prefix+count*2;
        const auto limit=std::min<std::size_t>(32768,count/4);
        if(data.size()<offset+16*limit)data.resize(offset+16*limit);
        slots.assign(65536,0);
        if(prefix)std::memcpy(data.data()+8,body.data(),prefix);
        byte* table=data.data()+offset;
        U32 used=0;
        for(std::size_t i=0;i<count;i++){
            const byte* p=body.data()+prefix+i*16;
            auto& slot=slots[bucket(p)];
            if(!slot||std::memcmp(p,table+(slot-1)*16,16)){
                if(used>=limit)return false;
                std::memcpy(table+16*used,p,16);
                slot=std::uint16_t(++used);
            }
            const auto index=std::uint16_t(slot-1);
            std::memcpy(data.data()+8+prefix+i*2,&index,2);
            // Avoid scanning a large photographic frame for little gain.
            if(i==4095&&used>3072)return false;
        }
        const U32 bytes=U32(size);
        std::memcpy(data.data(),&bytes,4);
        std::memcpy(data.data()+4,&used,4);
        body=Bytes(data.data(),offset+16*used);
        return true;
    }
};
} // namespace latest
