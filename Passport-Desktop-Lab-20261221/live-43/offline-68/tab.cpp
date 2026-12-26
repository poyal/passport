// A synthetic source for hidden Electron tests. No paths, credentials,
// network, remote input or commands other than "next frame".
#include "../offline-64/decoder.hpp"
#include <cstdio>
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#endif

int main() {
#ifdef _WIN32
    _setmode(_fileno(stdin),_O_BINARY);
    _setmode(_fileno(stdout),_O_BINARY);
#endif
    using namespace mvs;
    Decoder decoder(16,8);
    constexpr byte first[]={0,15,25,0,0,9,0x58,0x36,0x80,1,0xca,0x56,0xd0};
    constexpr byte delta[]={1,14,19,0x40,0xa9,0x43,0x6b,0xb3,0x98};
    constexpr byte undo[]={1,14,19,0x40,0x52,0x86,0xd7,0x67,0x30};
    std::array<byte,16*8*4> frame{};
    unsigned n=0;
    for(int cmd;(cmd=std::getchar())!=EOF;){
        if(cmd!=1)return 2;
        auto body=n==0?Bytes(first):(n%2?Bytes(delta):Bytes(undo));
        auto rect=decoder.decode({0,0,16,8},body);
        decoder.publish(rect,frame,false);
        if(std::fwrite(frame.data(),1,frame.size(),stdout)!=frame.size()||std::fflush(stdout))return 3;
        ++n;
    }
}
