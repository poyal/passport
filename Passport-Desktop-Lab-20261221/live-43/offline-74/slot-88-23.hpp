#pragma once
// A single producer, one granted output at a time. The 128-bit key is
// supplied on the existing private stdin, never a URL or command argument.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <cstdint>
#include <cstring>
namespace picture {
constexpr uint32_t maximum=5120u*2880*4;
struct Header { volatile LONG serial; volatile LONG length; };
static_assert(sizeof(Header)==8);
struct Slot {
    HANDLE handle=nullptr;
    Header* view=nullptr;
    uint32_t capacity=0;
    Slot()=default;
    Slot(const Slot&)=delete;
    Slot& operator=(const Slot&)=delete;
    ~Slot(){ close(); }
    void close(){
        if(view)UnmapViewOfFile(view);
        if(handle)CloseHandle(handle);
        view=nullptr;handle=nullptr;capacity=0;
    }
    bool open(const char* key,uint32_t cap,bool create){
        if(handle||!cap||cap>maximum)return false;
        char name[]="Local\\PassportTrial-00000000000000000000000000000000";
        for(unsigned i=0;i<32;i++){
            char ch=key[i];
            if(!(ch>='0'&&ch<='9')&&!(ch>='a'&&ch<='f'))return false;
            name[sizeof(name)-33+i]=ch;
        }
        auto size=DWORD(cap+sizeof(Header));
        if(create){
            handle=CreateFileMappingA(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,0,size,name);
            if(!handle)return false;
            if(GetLastError()==ERROR_ALREADY_EXISTS){close();return false;}
        }else handle=OpenFileMappingA(FILE_MAP_WRITE,FALSE,name);
        if(!handle)return false;
        view=static_cast<Header*>(MapViewOfFile(handle,create?FILE_MAP_READ:FILE_MAP_WRITE,0,0,size));
        if(!view){close();return false;}
        capacity=cap;
        return true;
    }
    bool publish(uint32_t id,const void* data,size_t bytes){
        if(!view||!id||bytes>capacity)return false;
        InterlockedExchange(&view->serial,0);
        if(bytes)std::memcpy(view+1,data,bytes);
        view->length=LONG(bytes);
        InterlockedExchange(&view->serial,LONG(id));
        return true;
    }
    bool matches(uint32_t id,uint32_t bytes)const{
        if(!view||!id||bytes>capacity||uint32_t(view->serial)!=id)return false;
        MemoryBarrier();
        return uint32_t(view->length)==bytes;
    }
    bool copy(uint32_t id,void* dest,uint32_t bytes)const{
        if(!matches(id,bytes))return false;
        if(bytes)std::memcpy(dest,view+1,bytes);
        MemoryBarrier();
        return matches(id,bytes);
    }
};
}
