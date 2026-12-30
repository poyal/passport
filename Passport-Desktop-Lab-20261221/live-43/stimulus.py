"""AppKit test chart. Only the paired test reads its own generated strip."""
import ctypes as c
import functools
import math
import os
import platform
import random
import select
import signal
import sys
import time

if platform.machine() != "arm64" or os.stat("/dev/console").st_uid != os.getuid():
    raise SystemExit("no active arm64 console")
chart_cycles = 1
if chart_cycles not in (1, 15, 120):
    raise SystemExit("unexpected chart duration")
signal.alarm(54 if chart_cycles == 1 else 60*chart_cycles+15)
compare = False
idle_trial = False
paired = False
appkit = c.CDLL("/System/Library/Frameworks/AppKit.framework/AppKit")
quartz = c.CDLL("/System/Library/Frameworks/QuartzCore.framework/QuartzCore")
objc = c.CDLL("/usr/lib/libobjc.A.dylib")
P, F, I, B = c.c_void_p, c.c_double, c.c_long, c.c_bool
objc.objc_getClass.argtypes = [c.c_char_p]
objc.objc_getClass.restype = P
objc.sel_registerName.argtypes = [c.c_char_p]
objc.sel_registerName.restype = P

class Rect(c.Structure):
    _fields_ = [("x", F), ("y", F), ("w", F), ("h", F)]

@functools.lru_cache(None)
def cls(name):
    ref = objc.objc_getClass(name.encode())
    if not ref:
        raise RuntimeError("missing class")
    return ref

@functools.lru_cache(None)
def method(name, out, args):
    selector = objc.sel_registerName(name.encode())
    return selector, c.CFUNCTYPE(out, P, P, *args)(("objc_msgSend", objc))

def msg(obj, name, out=P, types=(), *values):
    sel, call = method(name, out, types)
    return call(obj, sel, *values)

def string(s):
    return msg(cls("NSString"), "stringWithUTF8String:", P, (c.c_char_p,), s.encode())

def color(r, g, b):
    obj = msg(cls("NSColor"), "colorWithSRGBRed:green:blue:alpha:", P, (F,F,F,F), r,g,b,1)
    return msg(obj, "CGColor")

def start():
    msg(tx, "begin", None)
    msg(tx, "setDisableActions:", None, (B,), True)

def submit():
    msg(tx, "commit", None)
    msg(tx, "flush", None)

def tile(x, y, w, h, col):
    t = msg(cls("CALayer"), "layer")
    msg(t, "setFrame:", None, (Rect,), Rect(x,y,w,h))
    msg(t, "setBackgroundColor:", None, (P,), col)
    msg(layer, "addSublayer:", None, (P,), t)
    return t

def pump(dt):
    until = msg(cls("NSDate"), "dateWithTimeIntervalSinceNow:", P, (F,), dt)
    msg(loop, "runUntilDate:", None, (P,), until)

def textured_panel():
    # A reproducible, synthetic surface behind the code. No desktop pixels.
    cg = c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    cf = c.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    def fn(lib, name, result, args, *values):
        f = getattr(lib, name)
        f.restype, f.argtypes = result, args
        return f(*values)
    width, height = 1100, 744
    seed = random.Random(43).randbytes(width*height)
    palette = [bytes((22+i//5,65+i//4,79+i//3,255)) for i in range(256)]
    pixels = b"".join(map(palette.__getitem__, seed))
    data = fn(cf,"CFDataCreate",P,[P,c.c_char_p,I],None,pixels,len(pixels))
    provider = fn(cg,"CGDataProviderCreateWithCFData",P,[P],data)
    space = fn(cg,"CGColorSpaceCreateDeviceRGB",P,[])
    image = fn(cg,"CGImageCreate",P,[I,I,I,I,I,P,c.c_uint,P,P,B,c.c_int],
               width,height,8,32,4*width,space,5,provider,None,False,0)
    if not image:
        raise RuntimeError("image creation")
    panel = tile(218,44,width,height,color(.11,.19,.22))
    msg(panel,"setContents:",None,(P,),image)
    fn(cg,"CGImageRelease",None,[P],image)
    fn(cg,"CGColorSpaceRelease",None,[P],space)
    fn(cg,"CGDataProviderRelease",None,[P],provider)
    fn(cf,"CFRelease",None,[P],data)
    return panel

def mark(i):
    bits = (0xa5 << 24) | (i << 16) | ((255-i) << 8) | 0x5a
    for j, bar in enumerate(bars):
        msg(bar, "setBackgroundColor:", None, (P,), palette[(bits >> (31-j)) & 1])

def handshake(command):
    while True:
        if chart_cycles > 1 and not select.select([sys.stdin], [], [], .05)[0]:
            pump(.02)
            continue
        request = sys.stdin.readline().strip()
        stamp = time.monotonic_ns()
        if request == command:
            return
        if request != "ping":
            raise SystemExit()
        print("pong", stamp, flush=True)

# INSERT_AUDIT_FOR_OFFSCREEN_ONLY
# INSERT_OWN_WINDOW_SAMPLER

pool = msg(cls("NSAutoreleasePool"), "new")
app = msg(cls("NSApplication"), "sharedApplication")
msg(app, "setActivationPolicy:", B, (I,), 1)
msg(app, "finishLaunching", None)
loop = msg(cls("NSRunLoop"), "currentRunLoop")
bounds = msg(msg(cls("NSScreen"), "mainScreen"), "frame", Rect)
if (bounds.w, bounds.h) != (2560,1440):
    raise SystemExit("unexpected desktop")
tx = cls("CATransaction")
window = msg(msg(cls("NSWindow"), "alloc"), "initWithContentRect:styleMask:backing:defer:", P,
             (Rect,I,I,B), Rect(bounds.x+512,bounds.y+304,1536,832),0,2,False)
if not window:
    raise SystemExit("no window")
msg(window, "setReleasedWhenClosed:", None, (B,), False)
msg(window, "setLevel:", None, (I,), 3)
msg(window, "setRestorable:", None, (B,), False)
try:
    view = msg(window, "contentView")
    msg(view, "setWantsLayer:", None, (B,), True)
    layer = msg(view, "layer")
    start()
    tile(0,0,1536,832,color(.045,.12,.16))
    blocks = []
    for i in range(46):
        y = 16 + (i%23)*14 + (478 if i>=23 else 0)
        col = color(.09+i%6*.022,.34+i%8*.045,.54+i%7*.044)
        blocks.append(tile(100,y,450+(i*71)%371,10,col))
    if compare and not idle_trial:
        panel = textured_panel()
    palette = (color(.02,.03,.04),color(.96,.98,.99))
    bars = [tile(256+i*32,384,32,64,palette[0]) for i in range(32)]
    mark(0)
    label = msg(cls("NSTextField"), "labelWithString:", P, (P,), string("Passport Lab     /     화면 지연 측정 중     /     자동 종료"))
    msg(label, "setTextColor:", None, (P,), msg(cls("NSColor"), "whiteColor"))
    msg(label, "setFrame:", None, (Rect,), Rect(256,452,1024,24))
    msg(view, "addSubview:", None, (P,), label)
    submit()
    if "--audit" in sys.argv:
        if "audit_offscreen" not in globals():
            raise SystemExit("Use check-mac.ps1 -Pattern")
        audit_offscreen()
        raise SystemExit()
    msg(window,"orderFrontRegardless",None)
    msg(window,"display",None)
    pump(.15)
    if "--strip-check" in sys.argv:
        seen = []
        for idx in (1,2,17,34,60):
            start()
            mark(idx)
            submit()
            pump(.16)
            seen.append(sample_strip()[0])
        print("stripPid",os.getpid(),"correct",sum(a==b for a,b in zip(seen,(1,2,17,34,60))),"faults",[a for a in seen if a<0])
        raise SystemExit()
    print("ready",os.getpid(),flush=True)
    def run_chart():
        handshake("start")
        base = time.monotonic()
        number = 0
        phases = [(10,.85,False),(12,1.,True),(60,.20,True)]
        if compare:
            phases = [(10,.85,False),(12,.85,True),(10,.85,False),(10,.85,True)]
        if idle_trial:
            phases = [(42,.85,False)]
        if paired:
            phases = [(8,.85,False),(4,.85,True)]*4
        for count, period, moving in phases:
            for k in range(count):
                number += 1
                if paired and number%16==13:
                    number+=4
                start()
                mark(number)
                t0 = time.monotonic_ns()
                submit()
                if idle_trial and number>=33:
                    msg(window,"display",None)
                print("stamp", number, t0, time.monotonic_ns(),flush=True)
                end = time.monotonic()+period
                samples = []
                while time.monotonic()<end:
                    if select.select([sys.stdin],[],[],0)[0]:
                        raise SystemExit()
                    if paired and len(samples)<2 and time.monotonic_ns()-t0>=(160000000,610000000)[len(samples)]:
                        samples.append(sample_strip())
                    if moving:
                        phase = (time.monotonic()-base)*2.8
                        start()
                        if compare:
                            msg(panel,"setFrame:",None,(Rect,),Rect(round(218+200*math.sin(phase)),44,1100,744))
                        for j,t in enumerate(blocks):
                            x = 325+270*math.sin(phase+j*.47)
                            y = 16+(j%23)*14+(478 if j>=23 else 0)
                            msg(t,"setFrame:",None,(Rect,),Rect(x,y,450+(j*71)%371,10))
                        submit()
                    pump(min(.035,max(.001,end-time.monotonic())))
                if paired:
                    if len(samples)!=2:
                        raise RuntimeError("incomplete source samples")
                    print("seen",number,*samples[0],*samples[1],flush=True)
        pump(.85)
        print("end",flush=True)

    for iteration in range(chart_cycles):
        # Drain temporary AppKit objects once per round, keeping a single
        # window alive. Closing the control pipe still stops the chart.
        if chart_cycles == 1:
            run_chart()
        else:
            cycle_pool = msg(cls("NSAutoreleasePool"), "new")
            try:
                if iteration:
                    handshake("next")
                    start()
                    mark(0)
                    submit()
                    pump(.25)
                    print("reset",iteration,sample_strip()[0],flush=True)
                run_chart()
            finally:
                msg(cycle_pool, "drain", None)
    handshake("close")
finally:
    msg(window,"orderOut:",None,(P,),None)
    msg(window,"close",None)
    msg(window,"release",None)
    msg(pool,"drain",None)
