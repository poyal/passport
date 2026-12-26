#include <freerdp/client/disp.h>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <algorithm>
#include <optional>
using Layout = DISPLAY_CONTROL_MONITOR_LAYOUT;
static_assert(sizeof(Layout)==DISPLAY_CONTROL_MONITOR_LAYOUT_SIZE);
struct Size{
    UINT32 w,h;
    bool operator==(Size b)const{return w==b.w&&h==b.h;}
};

// Run only on the connection event loop. Do not resize buffers on a window event.
class Display {
    static constexpr uint64_t limit=3840ull*2160;
    uint64_t capacity=0,changed=0,issued=0;
    std::optional<Size> wanted, pending;
    DispClientContext& channel;
    static UINT caps(DispClientContext* ctx,UINT32 n,UINT32 a,UINT32 b){
        auto self=static_cast<Display*>(ctx->custom);
        self->capacity=std::min(limit,std::min(limit,uint64_t(n)*a)*b);
        return 0;
    }
    bool fits(Size s)const{
        return s.w>=DISPLAY_CONTROL_MIN_MONITOR_WIDTH&&s.h>=DISPLAY_CONTROL_MIN_MONITOR_HEIGHT&&
        s.w<=DISPLAY_CONTROL_MAX_MONITOR_WIDTH&&s.h<=DISPLAY_CONTROL_MAX_MONITOR_HEIGHT&&
        s.w%2==0&&uint64_t(s.w)*s.h<=capacity;
    }
public:
    Size confirmed{1280,720};
    bool fixed=false, verified=false;
    explicit Display(DispClientContext& ctx):channel(ctx){
        ctx.custom=this;ctx.DisplayControlCaps=caps;
    }
    ~Display(){channel.custom=nullptr;channel.DisplayControlCaps=nullptr;}
    Display(const Display&)=delete;
    Display& operator=(const Display&)=delete;
    bool request(Size s,uint64_t now){
        s.w-=s.w%2;
        wanted.reset();
        if(fixed||!fits(s))return false;
        if(pending&&*pending==s)return true;
        if(!pending&&confirmed==s)return true;
        wanted=s;changed=now;return true;
    }
    bool suspend(){
        fixed=true;verified=false;pending.reset();wanted.reset();return false;
    }
    bool tick(uint64_t now){
        if(fixed)return false;
        if(pending){
            if(now>=issued&&now-issued>=2000)return suspend();
            return false;
        }
        if(!wanted||now<changed||now-changed<200)return false;
        const Size s=*wanted;wanted.reset();
        if(!fits(s)||!channel.SendMonitorLayout)return suspend();
        Layout item{};
        item.Flags=DISPLAY_CONTROL_MONITOR_PRIMARY;
        item.Width=s.w;item.Height=s.h;
        // Single synthetic monitor, millimetres and percentages.
        item.PhysicalWidth=530;item.PhysicalHeight=300;
        item.DesktopScaleFactor=100;item.DeviceScaleFactor=100;
        pending=s;issued=now;
        if(channel.SendMonitorLayout(&channel,1,&item)!=0)return suspend();
        return true;
    }
    bool presented(Size s,uint64_t now){
        if(pending && (now<issued||now-issued>=2000))return suspend();
        if(!fixed&&pending&&*pending==s&&fits(s)){
            confirmed=s;pending.reset();verified=true;return true;
        }
        verified=s==confirmed;
        return verified;
    }
    bool inputAllowed()const{return verified&&!pending;}
};
#define CHECK(x) do{ if(!(x)){std::fprintf(stderr,"check failed at line %d\n",__LINE__);return 1;} }while(0)
struct Mock{
    UINT calls=0,result=0;
    Size last{};
    static UINT send(DispClientContext* ctx,UINT32 count,Layout* monitors){
        auto mock=static_cast<Mock*>(ctx->handle);
        if(count!=1||monitors->Flags!=1||monitors->DeviceScaleFactor!=100||
           monitors->DesktopScaleFactor!=100||monitors->Width%2)return 7;
        mock->calls++;mock->last={monitors->Width,monitors->Height};
        return mock->result;
    }
};
// Text I/O for a deterministic local test driver. No socket or RDP connection.
static int replay(DispClientContext& ch,Mock& mock){
    Display d(ch);
    if(ch.DisplayControlCaps(&ch,4,1920,1080)!=0)return 2;
    unsigned op,w,h,t;
    char line[120];
    while(std::fgets(line,sizeof(line),stdin)){
        if(sscanf_s(line,"%u %u %u %u",&op,&t,&w,&h)!=4)return 3;
        bool ok=false;
        switch(op){
            case 1:ok=d.request({w,h},t);break;
            case 2:ok=d.tick(t);break;
            case 3:ok=d.presented({w,h},t);break;
            default:return 4;
        }
        std::printf("%d %u %u %u %d %d\n",ok?1:0,mock.calls,mock.last.w,mock.last.h,d.inputAllowed()?1:0,d.fixed?1:0);
        std::fflush(stdout);
    }
    return 0;
}
int main(int argc,char**){
    DispClientContext ch{}; Mock mock;
    ch.handle=&mock;ch.SendMonitorLayout=Mock::send;
    if(argc==2)return replay(ch,mock);
    {
        Display d(ch);
        CHECK(!d.inputAllowed()&&d.presented({1280,720},0)&&d.inputAllowed());
        CHECK(!d.request({1920,1080},0));
        CHECK(ch.DisplayControlCaps(&ch,1,1920,1080)==0);
        CHECK(!d.request({3840,2160},0));
        CHECK(!d.request({199,200},0)&&!d.request({200,199},0));
        CHECK(ch.DisplayControlCaps(&ch,4,1920,1080)==0);
        for(UINT32 i=0;i<100;i++){CHECK(d.request({1721+i*2,1080},i));CHECK(!d.tick(i));}
        CHECK(d.request({1921,1080},100));
        CHECK(!d.tick(299)&&d.tick(300)&&mock.calls==1&&mock.last.w==1920);
        CHECK(!d.inputAllowed()&&!d.presented({300,300},302));
        CHECK(d.request({3840,2160},350)&&!d.tick(560));
        CHECK(d.presented({1920,1080},561)&&d.inputAllowed()&&d.tick(561));
        CHECK(d.presented({3840,2160},600)&&d.confirmed.w==3840);
        CHECK(ch.DisplayControlCaps(&ch,UINT32_MAX,UINT32_MAX,UINT32_MAX)==0);
        CHECK(!d.request({8192,8192},610)&&!d.request({8194,200},610));
        CHECK(d.request({800,600},700)&&d.tick(900));
        CHECK(!d.tick(2899)&&!d.fixed&&!d.tick(2900)&&d.fixed);
        CHECK(!d.presented({800,600},2901)&&d.confirmed.w==3840&&mock.calls==3);
        CHECK(!d.inputAllowed()&&d.presented({3840,2160},2902)&&d.inputAllowed());
    }
    CHECK(!ch.custom&&!ch.DisplayControlCaps);
    {
        Display d(ch);mock.result=1;
        CHECK(ch.DisplayControlCaps(&ch,1,1920,1080)==0);
        CHECK(d.request({1600,900},0)&&!d.tick(200)&&d.fixed&&d.confirmed.w==1280);
    }
    std::puts(R"({"header":"FreeRDP 3.35.0","transport":"mock","resizeEvents":101,"firstBurstSent":1,"confirmed":2,"timeout":true,"sendFailure":true})");
}
