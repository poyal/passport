// Portable tests for the exact Mac trial activation handler with a fake settings object.
#include "session.h"
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include "profile-flags.h"
typedef int BOOL;
typedef struct { uint32_t protocol, features; } rdpSettings;
typedef struct {int (*BeginPaint)(void),(*EndPaint)(void),(*DesktopResize)(void*);} Callbacks;
typedef struct {rdpSettings* settings;Callbacks* update;} Context;
typedef struct {Context* context;} freerdp;
#define FALSE 0
#define TRUE 1
#define PIXEL_FORMAT_BGRA32 1
#define FreeRDP_SelectedProtocol 1
#define FIRST_FRAME_MS 8000
static int verified,requested,failed;
static uint64_t firstDeadline;
static uint64_t nowMs(void){return 1;}
static int resize(void* c){return c!=NULL;}
static int begin(void){return TRUE;}
static int paint(void){return TRUE;}
static int gdi_init(freerdp* f,int fmt){return f&&fmt==PIXEL_FORMAT_BGRA32;}
static uint32_t freerdp_settings_get_uint32(const rdpSettings* s,int id){return id==1?s->protocol:0;}
static int freerdp_settings_get_bool(const rdpSettings* s,unsigned id){return (s->features&id)!=0;}
#include "activation.h"
int main(void){
    rdpSettings config={0};
    Callbacks cb={0};
    Context ctx={&config,&cb};
    freerdp f={&ctx};
    unsigned accepted=0,checks=0;
    const uint32_t modes[]={0,1,2,4,8,16,3,UINT32_MAX};
    for(unsigned m=0;m<sizeof(modes)/sizeof(modes[0]);m++)
    for(verified=0;verified<=1;verified++)
    for(requested=0;requested<=1;requested++)
    for(unsigned mask=0;mask<FEATURE_COMBINATIONS;mask++){
        config.protocol=modes[m];config.features=mask;
        firstDeadline=0;failed=0;
        const int ok=after(&f);
        if(ok){
            accepted++;
#ifdef LOOPBACK_TEST
            if(requested||config.protocol!=1)return 1;
#else
            if(!requested||config.protocol!=2)return 2;
#endif
            if(!verified||config.features!=FreeRDP_SoftwareGdi||failed||firstDeadline!=8001)return 3;
        }else if(failed!=PROFILE_ERROR||firstDeadline)return 4;
        ++checks;
    }
    if(accepted!=1 || labFrameExpired(8000,8001,0) || !labFrameExpired(8001,8001,0) ||
        !labFrameExpired(8002,8001,0) || labFrameExpired(8001,8001,1))return 5;
    printf("{\"cases\":%u,\"accepted\":%u,\"deadline\":true}\n",checks,accepted);
    return 0;
}
