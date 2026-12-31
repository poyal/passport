// Windows-only main-process module. Make a fresh V8-owned copy before
// returning a buffer. Neither a mapping nor its key is sent to the renderer.
#include "slot-88-23.hpp"
#define NAPI_VERSION 8
#include <node_api.h>
#include <new>
#pragma comment(lib, "user32.lib")
namespace {
using picture::Slot;
constexpr napi_type_tag tag={0x232388bc8843452aULL,0x5e226d11e81210b3ULL};
static size_t active=0;
napi_value fail(napi_env e){
    napi_throw_error(e,nullptr,"Invalid lab picture slot");
    return nullptr;
}
void closeSlot(Slot* s){
    if(s->view){s->close();--active;}
}
void release(napi_env,void* data,void*){
    auto s=static_cast<Slot*>(data);
    closeSlot(s);delete s;
}
bool number(napi_env e,napi_value v,uint32_t& result){
    double d=0;
    if(napi_get_value_double(e,v,&d)!=napi_ok||!(d>=0&&d<=4294967295.0)||d!=double(uint32_t(d)))return false;
    result=uint32_t(d);return true;
}
napi_value make(napi_env e,napi_callback_info info){
    size_t n=3,len=0;
    napi_value args[3],o;
    char key[33]{};
    uint32_t cap=0;
    if(napi_get_cb_info(e,info,&n,args,nullptr,nullptr)!=napi_ok||n!=2||
       napi_get_value_string_utf8(e,args[0],nullptr,0,&len)!=napi_ok||len!=32||
       napi_get_value_string_utf8(e,args[0],key,sizeof(key),&len)!=napi_ok||len!=32||
       !number(e,args[1],cap)||napi_create_object(e,&o)!=napi_ok||napi_type_tag_object(e,o,&tag)!=napi_ok)return fail(e);
    auto s=new(std::nothrow) Slot();
    if(!s||!s->open(key,cap,true)||napi_wrap(e,o,s,release,nullptr,nullptr)!=napi_ok){
        delete s;return fail(e);
    }
    ++active;
    return o;
}
napi_value accessSlot(napi_env e,napi_callback_info info){
    size_t n=4;
    napi_value args[4],out;
    void* ptr=nullptr;
    void* action=nullptr;
    bool valid=false;
    if(napi_get_cb_info(e,info,&n,args,nullptr,&action)!=napi_ok||n!=(action?1u:3u)||
       napi_check_object_type_tag(e,args[0],&tag,&valid)!=napi_ok||!valid||
       napi_unwrap(e,args[0],&ptr)!=napi_ok||!ptr)return fail(e);
    auto s=static_cast<Slot*>(ptr);
    if(action){
        closeSlot(s);napi_get_undefined(e,&out);return out;
    }
    uint32_t id=0,bytes=0;void* dest=nullptr;
    if(!number(e,args[1],id)||!number(e,args[2],bytes)||!s->matches(id,bytes)||
       napi_create_arraybuffer(e,bytes,&dest,&out)!=napi_ok||!s->copy(id,dest,bytes))return fail(e);
    return out;
}
napi_value count(napi_env e,napi_callback_info){
    napi_value out;napi_create_uint32(e,uint32_t(active),&out);return out;
}
// Snapshot just the change counter at the user's gesture, before SSH or
// the native folder picker. No clipboard owner, formats or data are read.
napi_value clipboardRevision(napi_env e,napi_callback_info){
    napi_value out;
    if(napi_create_uint32(e,GetClipboardSequenceNumber(),&out)!=napi_ok)return fail(e);
    return out;
}
napi_value init(napi_env e,napi_value exports){
    napi_property_descriptor defs[]={
        {"create",nullptr,make,nullptr,nullptr,nullptr,napi_default,nullptr},
        {"read",nullptr,accessSlot,nullptr,nullptr,nullptr,napi_default,nullptr},
        {"close",nullptr,accessSlot,nullptr,nullptr,nullptr,napi_default,&active},
        {"count",nullptr,count,nullptr,nullptr,nullptr,napi_default,nullptr},
        {"clipboardRevision",nullptr,clipboardRevision,nullptr,nullptr,nullptr,napi_default,nullptr}
    };
    if(napi_define_properties(e,exports,sizeof(defs)/sizeof(defs[0]),defs)!=napi_ok)return fail(e);
    return exports;
}
}
NAPI_MODULE(picture_slot,init)
