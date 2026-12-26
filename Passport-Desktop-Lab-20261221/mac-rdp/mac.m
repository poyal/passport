#import <Cocoa/Cocoa.h>
#include <unistd.h>
#include "session.h"
static NSWindow *window;
static NSTextField *label, *user;
static NSSecureTextField *secret;
static NSButton *go;
static BOOL running, online;
static int completion = PROFILE_ERROR;
static NSString *targetName;
@interface Surface : NSView
@property(strong) NSImage *picture;
@end
static Surface *surface;
@implementation Surface
- (BOOL)isFlipped
{
    return YES;
}
- (BOOL)acceptsFirstResponder
{
    return YES;
}
- (void)drawRect:(NSRect)rect
{
    [[NSColor colorWithRed:.04 green:.09 blue:.15 alpha:1] setFill];
    NSRectFill(self.bounds);
    if (self.picture)
        [self.picture drawInRect:self.bounds
                        fromRect:NSZeroRect
                       operation:NSCompositingOperationCopy
                        fraction:1
                  respectFlipped:YES
                           hints:nil];
}
- (void)sendPointer:(NSEvent *)e kind:(int)kind flags:(int)f
{
    if (!online || !self.picture)
        return;
    NSPoint pt = [self convertPoint:e.locationInWindow fromView:nil];
    NSSize d = self.picture.size;
    int x = fmin(d.width - 1, fmax(0, pt.x * d.width / self.bounds.size.width));
    int y = fmin(d.height - 1, fmax(0, pt.y * d.height / self.bounds.size.height));
    commandView(kind, f, x, y);
}
- (void)mouseDown:(NSEvent *)e
{
    [self.window makeFirstResponder:self];
    [self sendPointer:e kind:1 flags:1];
}
- (void)mouseUp:(NSEvent *)e
{
    [self sendPointer:e kind:1 flags:0];
}
- (void)rightMouseDown:(NSEvent *)e
{
    [self sendPointer:e kind:1 flags:3];
}
- (void)rightMouseUp:(NSEvent *)e
{
    [self sendPointer:e kind:1 flags:2];
}
- (void)mouseDragged:(NSEvent *)e
{
    [self sendPointer:e kind:0 flags:0];
}
- (void)mouseMoved:(NSEvent *)e
{
    [self sendPointer:e kind:0 flags:0];
}
- (void)keyDown:(NSEvent *)e
{
    if (!online || !self.picture || (e.modifierFlags & NSEventModifierFlagCommand))
        return;
    int code = 0;
    switch (e.keyCode)
    {
    case 36:
    case 76:
        code = 0x1c;
        break;
    case 53:
        code = 1;
        break;
    case 48:
        code = 15;
        break;
    case 51:
        code = 14;
        break;
    case 123:
        code = 0x14b;
        break;
    case 124:
        code = 0x14d;
        break;
    case 125:
        code = 0x150;
        break;
    case 126:
        code = 0x148;
        break;
    }
    if (code)
    {
        commandView(2, 0, code, 0);
        return;
    }
    NSString *s = e.characters;
    for (NSUInteger i = 0; i < s.length; i++)
    {
        unichar c = [s characterAtIndex:i];
        if (c >= 32 && c < 0xf700)
            commandView(3, 0, c, 0);
    }
}
@end
static void update(NSString *s) { label.stringValue = s; }
int loginUI(char **u, char **p)
{
    __block int sent = 0;
    dispatch_sync(dispatch_get_main_queue(), ^{
        if (running && user.stringValue.length > 0 && secret.stringValue.length > 0)
        {
            *u = strdup(user.stringValue.UTF8String);
            *p = strdup(secret.stringValue.UTF8String);
            sent = 1;
            secret.stringValue = @"";
            user.stringValue = @"";
            [secret removeFromSuperview];
            [user removeFromSuperview];
            [go removeFromSuperview];
            update(@"   서버 인증서 확인 완료   ·   Windows 시험 VM 계정 인증 중");
        }
    });
    return sent;
}
void noteUI(int ready)
{
    dispatch_async(dispatch_get_main_queue(), ^{
        online = ready != 0;
        if (online)
            [window makeFirstResponder:surface];
#if defined(LOOPBACK_TEST) && !defined(LAB_PREVIEW)
        if (online)
        {
            puts("cocoa_image_ready");
            commandView(MOVE, 0, 133, 133);
            commandView(BUTTON, 1, 133, 133);
            commandView(BUTTON, 0, 133, 133);
            commandView(SCAN, 0, 0x1e, 0);
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 450 * NSEC_PER_MSEC),
                           dispatch_get_main_queue(), ^{
                               stopView();
                           });
        }
#endif
#ifdef LAB_PREVIEW
        update(online ? @"   Mac 격리 화면   ·   화면 안을 한 번 클릭하고 Return 키를 누르세요.   ·   암호 입력 없음"
                      : @"   보안 연결 완료   ·   첫 화면을 기다리는 중입니다.");
#else
        update(online ? @"   Windows 시험 VM   ·   1136 × 700   ·   화면과 입력 사용 가능"
                      : @"   보안 연결 완료   ·   첫 화면을 기다리는 중입니다.");
#endif
    });
}

int showFrame(const unsigned char *p, int width, int height, int stride)
{
    __block int ok = 0;
    @autoreleasepool
    {
        NSData *bytes = [NSData dataWithBytes:p length:(size_t)stride * height];
        dispatch_sync(dispatch_get_main_queue(), ^{
            if (!running)
                return;
            CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)bytes);
            CGColorSpaceRef color = CGColorSpaceCreateDeviceRGB();
            CGImageRef image =
                provider && color
                    ? CGImageCreate(width, height, 8, 32, stride, color,
                                    kCGBitmapByteOrder32Little | kCGImageAlphaNoneSkipFirst,
                                    provider, NULL, false, kCGRenderingIntentDefault)
                    : NULL;
            if (image)
            {
                if (!surface.picture)
                    for (NSView *v in [surface.subviews copy])
                        [v removeFromSuperview];
                surface.picture = [[NSImage alloc] initWithCGImage:image
                                                              size:NSMakeSize(width, height)];
                [surface setNeedsDisplay:YES];
                [surface displayIfNeeded];
                ok = surface.picture != nil;
                CGImageRelease(image);
            }
            if (color)
                CGColorSpaceRelease(color);
            if (provider)
                CGDataProviderRelease(provider);
        });
    }
    return ok;
}

static NSTextField *caption(NSView *view, NSString *s, NSRect box, CGFloat size)
{
    NSTextField *v = [NSTextField labelWithString:s];
    v.frame = box;
    v.font = [NSFont systemFontOfSize:size weight:NSFontWeightMedium];
    v.textColor = NSColor.whiteColor;
    [view addSubview:v];
    return v;
}
@interface App : NSObject <NSApplicationDelegate, NSWindowDelegate>
@end
@implementation App
- (void)finish
{
    secret.stringValue = @"";
    user.stringValue = @"";
    running = NO;
    online = NO;
    stopView();
    [NSApp terminate:nil];
}
- (BOOL)windowShouldClose:(id)obj
{
    if (running)
    {
        stopView();
        update(@"    연결 닫는 중");
        return NO;
    }
    [self finish];
    return YES;
}
- (void)begin:(id)sender
{
    if (running)
        return;
#ifndef LOOPBACK_TEST
    NSString *idstr = [user.stringValue
        stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if ([idstr.lowercaseString hasPrefix:@"microsoftaccount\\"])
        idstr = [idstr substringFromIndex:17];
    if (![idstr containsString:@"@"] || [idstr containsString:@"\\"] ||
        secret.stringValue.length < 1)
    {
        NSBeep();
        update(@"   Microsoft 계정 이메일과 암호를 모두 입력해 주세요.");
        return;
    }
    [window makeFirstResponder:nil];
    user.stringValue = idstr;
    user.enabled = NO;
    secret.enabled = NO;
    go.enabled = NO;
#endif
    running = YES;
    update(@"   인증서 지문과 컴퓨터 이름 확인 중");
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        @autoreleasepool
        {
            int r = startView();
            dispatch_async(dispatch_get_main_queue(), ^{
                completion = r;
                running = NO;
                online = NO;
                secret.stringValue = @"";
                user.stringValue = @"";
#ifdef LOOPBACK_TEST
                printf("cocoa_exit=%d\n", completion);
                fflush(stdout);
#endif
                if (r)
                {
                    update(r == NO_FRAME ? @"   첫 화면을 받지 못했습니다. 연결을 닫습니다."
                           : r == BAD_CERTIFICATE
                               ? @"   서버 인증서를 확인할 수 없습니다. 연결을 닫습니다."
                           : r == DISPLAY_CHANGED
                               ? @"   화면 크기 변경을 감지해 연결을 닫습니다."
                               : @"   연결을 종료합니다. 자동으로 다시 연결하지 않습니다.");
                    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC),
                                   dispatch_get_main_queue(), ^{
                                       [self finish];
                                   });
                }
                else
                    [self finish];
            });
        }
    });
}
- (void)applicationDidFinishLaunching:(NSNotification *)n
{
    NSRect frame = NSScreen.mainScreen.visibleFrame;
    CGFloat ratio =
        fmin(1.0, fmin((frame.size.width - 60) / LAB_WIDTH, (frame.size.height - 90) / LAB_HEIGHT));
    int w = (int)(LAB_WIDTH * ratio), h = (int)(LAB_HEIGHT * ratio);
    window =
        [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, w, h + 40)
                                    styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                                              NSWindowStyleMaskMiniaturizable
                                      backing:NSBackingStoreBuffered
                                        defer:NO];
    window.title = @"Passport Lab   ·   Mac → Windows 시험 VM     |     FreeRDP 3.35";
    window.delegate = self;
    window.releasedWhenClosed = NO;
    window.restorable = NO;
    window.acceptsMouseMovedEvents = YES;
    window.backgroundColor = [NSColor colorWithRed:.075 green:.18 blue:.27 alpha:1];
    NSView *v = window.contentView;
    surface = [[Surface alloc] initWithFrame:NSMakeRect(0, 0, w, h)];
    [v addSubview:surface];
    label = caption(
        v,
        [NSString stringWithFormat:@"   Passport Lab   /   RDP 시험   ·   %@   ·   공유 꺼짐",
                                   targetName],
        NSMakeRect(8, h + 6, w - 16, 26), 14);
#ifdef LOOPBACK_TEST
#ifdef LAB_PREVIEW
    window.title = @"Passport Lab   ·   Mac 격리 RDP 시험     |     127.0.0.1";
    [window center];
    [window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
#endif
    [self begin:nil];
#else
    CGFloat x = (w - 410) / 2, y = (h - 264) / 2;
    caption(surface, @"Windows 시험 VM에 직접 연결", NSMakeRect(x, y, 435, 38), 25);
    caption(surface, @"Microsoft 계정으로 로그인합니다. 암호는 저장하지 않습니다.",
            NSMakeRect(x, y + 44, 448, 28), 14);
    user = [[NSTextField alloc] initWithFrame:NSMakeRect(x, y + 84, 410, 34)];
    user.placeholderString = @"Microsoft 계정 이메일";
    user.font = [NSFont systemFontOfSize:17];
    user.automaticTextCompletionEnabled = NO;
    secret = [[NSSecureTextField alloc] initWithFrame:NSMakeRect(x, y + 132, 410, 34)];
    secret.placeholderString = @"Microsoft 계정 암호";
    secret.font = [NSFont systemFontOfSize:17];
    [surface addSubview:user];
    [surface addSubview:secret];
    user.nextKeyView = secret;
    go = [NSButton buttonWithTitle:@"연결" target:self action:@selector(begin:)];
    go.bezelStyle = NSBezelStyleRounded;
    go.controlSize = NSControlSizeLarge;
    go.frame = NSMakeRect(x - 4, y + 188, 418, 44);
    go.keyEquivalent = @"\r";
    [surface addSubview:go];
    caption(surface, @"확인된 Windows 시험 VM 인증서에만 연결합니다. 자동 재시도 없음.",
            NSMakeRect(x, y + 244, 442, 24), 13);
    [window center];
    [window makeKeyAndOrderFront:nil];
    [window makeFirstResponder:user];
    [NSApp activateIgnoringOtherApps:YES];
#endif
    printf("WINDOW_READY\n");
    fflush(stdout);
    [NSTimer scheduledTimerWithTimeInterval:1
                                    repeats:YES
                                      block:^(NSTimer *t) {
                                          if (access("stop-view", F_OK) == 0)
                                          {
                                              if (running)
                                                  stopView();
                                              else
                                                  [self finish];
                                          }
                                      }];
}
@end
int main(int argc, char **argv)
{
    @autoreleasepool
    {
        if (argc != 4 || !setTarget(argv[1], argv[2], argv[3]))
            return PROFILE_ERROR;
        targetName = [NSString stringWithUTF8String:argv[2]];
        [NSApplication sharedApplication];
#if defined(LOOPBACK_TEST) && !defined(LAB_PREVIEW)
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
#else
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
#endif
        App *app = [App new];
        NSApp.delegate = app;
        [NSApp run];
    }
    return 0;
}
