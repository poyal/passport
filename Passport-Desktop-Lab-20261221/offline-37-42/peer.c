// Loopback-only FreeRDP fixture. No desktop, OS credentials, or virtual devices.
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <freerdp/freerdp.h>
#include <freerdp/peer.h>
#include <freerdp/input.h>
#include <freerdp/settings.h>
#include <freerdp/update.h>
#include <freerdp/crypto/certificate.h>
#include <freerdp/crypto/privatekey.h>
#include "session.h"
#include "health.h"

static unsigned down, up, textDown, textUp, press, release, moves, painted, bad;
static int mode;
static ULONGLONG readyTime;
static BOOL rect(rdpContext* c, UINT32 y, UINT32 w, UINT32 h, BYTE id)
{
    BYTE pixels[LAB_WIDTH*12*3];
    if(w>LAB_WIDTH||h>12||y+h>LAB_HEIGHT) return FALSE;
    for(UINT32 j=0;j<h;j++)for(UINT32 x=0;x<w;x++){
        size_t i=3*(j*w+x);
        pixels[i]=id;
        pixels[i+1]=(BYTE)(x+31);
        pixels[i+2]=(BYTE)(y+h-1-j+53);
    }
    BITMAP_DATA data={0};
    data.destTop=y;
    data.destBottom=y+h-1;
    data.destRight=w-1;
    data.width=w;
    data.height=h;
    data.bitsPerPixel=24;
    data.bitmapLength=w*h*3;
    data.bitmapDataStream=pixels;
    BITMAP_UPDATE msg={1,&data,TRUE};
    return c->update->BitmapUpdate(c,&msg);
}
static BOOL activate(freerdp_peer* peer)
{
    rdpContext* c=peer->context;
    if(freerdp_settings_get_uint32(c->settings,FreeRDP_DesktopWidth)!=LAB_WIDTH ||
       freerdp_settings_get_uint32(c->settings,FreeRDP_DesktopHeight)!=LAB_HEIGHT)return FALSE;
    readyTime=GetTickCount64();
    if(mode==1)return TRUE;
    for(UINT32 y=0;y<LAB_HEIGHT;y+=12){
        if((mode==3||mode==4)&&y==240)continue;
        const UINT32 h=(LAB_HEIGHT-y<12)?LAB_HEIGHT-y:12;
        if(!rect(c,y,LAB_WIDTH,h,100))return FALSE;
        painted++;
        if(mode==2)break;
        if(mode==4&&y==120){
            if(!rect(c,y,LAB_WIDTH,h,100))return FALSE;
            painted++;
        }
    }
    if(mode==4){
        if(!rect(c,240,LAB_WIDTH,12,100))return FALSE;
        painted++;
    }
    return TRUE;
}
static BOOL key(rdpInput* in,UINT16 flags,UINT8 code)
{
    (void)in;
    if(code!=0x1E)bad++;
    if(flags & KBD_FLAGS_RELEASE)up++;else down++;
    return TRUE;
}
static BOOL unicode(rdpInput* in,UINT16 flags,UINT16 code)
{
    (void)in;
    if(code!=0xD55C)bad++;
    if(flags & KBD_FLAGS_RELEASE)textUp++;else textDown++;
    return TRUE;
}
static BOOL mouse(rdpInput* in,UINT16 flags,UINT16 x,UINT16 y)
{
    if(x!=220+(release%500) || y!=140)bad++;
    if(flags & PTR_FLAGS_MOVE)moves++;
    if(flags & PTR_FLAGS_BUTTON1){
        if(flags & PTR_FLAGS_DOWN)press++;
        else {
            release++;
            if(press!=release||down!=release||up!=release||textUp!=release||
               textDown!=release||moves!=release)bad++;
            if(release>7201)return FALSE;
            labHealth(release);
            return rect(in->context,0,32,12,(BYTE)(100+release));
        }
    }
    return TRUE;
}
static BOOL allow(freerdp_peer* p){(void)p;return TRUE;}
static BOOL syncEvent(rdpInput* i,UINT32 f){(void)i;(void)f;return TRUE;}

static int serve(SOCKET sock)
{
    int rc=2;
    freerdp_peer* p=freerdp_peer_new((int)sock);
    if(!p)return 3;
    if(!freerdp_peer_context_new(p)){freerdp_peer_free(p);return 4;}
    rdpSettings* s=p->context->settings;
    rdpPrivateKey* keyfile=freerdp_key_new_from_file_enc("lab-key.pem",NULL);
    rdpCertificate* cert=freerdp_certificate_new_from_file("lab.pem");
    if(!keyfile||!cert ||
       !freerdp_settings_set_pointer_len(s,FreeRDP_RdpServerRsaKey,keyfile,1)||
       !freerdp_settings_set_pointer_len(s,FreeRDP_RdpServerCertificate,cert,1))goto end;
    if(!freerdp_settings_set_bool(s,FreeRDP_TlsSecurity,TRUE)||
       !freerdp_settings_set_bool(s,FreeRDP_RdpSecurity,FALSE)||
       !freerdp_settings_set_bool(s,FreeRDP_NlaSecurity,FALSE)||
       !freerdp_settings_set_bool(s,FreeRDP_UnicodeInput,TRUE)||
       !freerdp_settings_set_bool(s,FreeRDP_SupportGraphicsPipeline,FALSE)||
       !freerdp_settings_set_uint32(s,FreeRDP_MultifragMaxRequestSize,0xFFFFFF))goto end;
    if(!p->Initialize(p))goto end;
    p->PostConnect=allow;
    p->Activate=activate;
    rdpInput* in=p->context->input;
    in->KeyboardEvent=key;
    in->UnicodeKeyboardEvent=unicode;
    in->MouseEvent=mouse;
    in->SynchronizeEvent=syncEvent;
    rc=0;
    ULONGLONG deadline=GetTickCount64()+(mode==5?7260000:25000);
    while(GetTickCount64()<deadline){
        HANDLE ev[32];
        DWORD n=p->GetEventHandles(p,ev,32);
        if(!n||n>32){rc=5;break;}
        DWORD w=WaitForMultipleObjects(n,ev,FALSE,250);
        if(w==WAIT_FAILED){rc=6;break;}
        if(w!=WAIT_TIMEOUT&&!p->CheckFileDescriptor(p))break;
    }
    printf("LAB_RESULT %u %u %u %u %u %u %u %u %u %d\n",painted,down,up,textDown,textUp,moves,press,release,bad,readyTime!=0);
    p->Disconnect(p);
end:
    freerdp_peer_context_free(p);
    freerdp_peer_free(p);
    return rc;
}
int main(int argc,char** argv)
{
    WSADATA ws;
    setbuf(stdout,NULL);
    if(argc!=2||WSAStartup(MAKEWORD(2,2),&ws))return 1;
    mode=atoi(argv[1]);
    SOCKET listener=socket(AF_INET,SOCK_STREAM,IPPROTO_TCP);
    struct sockaddr_in addr={0};
    addr.sin_family=AF_INET;addr.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
    int len=sizeof(addr);
    if(listener==INVALID_SOCKET||bind(listener,(struct sockaddr*)&addr,len)||
       listen(listener,1)||getsockname(listener,(struct sockaddr*)&addr,&len))return 7;
    printf("LAB_PORT %u\n",(unsigned)ntohs(addr.sin_port));
    fd_set set;FD_ZERO(&set);FD_SET(listener,&set);
    struct timeval deadline={10,0};
    if(select(0,&set,NULL,NULL,&deadline)!=1)return 8;
    SOCKET conn=accept(listener,(struct sockaddr*)&addr,&len);
    closesocket(listener);
    if(conn==INVALID_SOCKET||conn>INT_MAX||addr.sin_addr.s_addr!=htonl(INADDR_LOOPBACK))return 9;
    int rc=serve(conn);
    WSACleanup();
    return rc;
}
