"""Read only the synthetic strip of the window this process just created."""
def read_window_code():
    win = msg(window,"windowNumber",I)
    if not 0 < win < 2**32:
        return -1
    cg = c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    def fn(name, result, args, *values):
        f = getattr(cg, name)
        f.restype, f.argtypes = result, args
        return f(*values)
    # kCGWindowListOptionIncludingWindow, never all windows / on-screen windows.
    # CGRect origin is the upper left of the main display, in desktop points.
    frame = msg(window,"frame",Rect)
    region = Rect(frame.x+256, bounds.h-frame.y-frame.h+384,1024,64)
    img = fn("CGWindowListCreateImage",P,[Rect,c.c_uint32,c.c_uint32,c.c_uint32],region,8,win,1)
    if not img:
        return -1
    buf = (c.c_uint8*(1024*64*4))()
    space,ctx = None,None
    try:
        w = fn("CGImageGetWidth",c.c_size_t,[P],img)
        h = fn("CGImageGetHeight",c.c_size_t,[P],img)
        if (w,h) not in ((1024,64),(2048,128)):
            return -2
        space = fn("CGColorSpaceCreateDeviceRGB",P,[])
        ctx = fn("CGBitmapContextCreate",P,[P,I,I,I,I,P,c.c_uint],buf,1024,64,8,4096,space,1)
        if not ctx:
            return -3
        fn("CGContextDrawImage",None,[P,Rect,P],ctx,Rect(0,0,1024,64),img)
        fn("CGContextFlush",None,[P],ctx)
        bits = 0
        for j in range(32):
            sums = []
            for d in (-5,0,5):
                pos = ((32+d)*1024+16+32*j+d)*4
                sums.append(sum(buf[pos:pos+3]))
            if min(sums)<630 and max(sums)>120:
                return -4
            bits = (bits<<1) | int(min(sums)>=630)
        value = (bits>>16)&255
        if ((bits>>24)!=165 or (bits&255)!=90 or ((bits>>8)&255)!=255-value or value>82):
            return -5
        return value
    finally:
        if ctx:
            fn("CGContextRelease",None,[P],ctx)
        if space:
            fn("CGColorSpaceRelease",None,[P],space)
        fn("CGImageRelease",None,[P],img)
        c.memset(buf,0,c.sizeof(buf))

def sample_strip():
    before = time.monotonic_ns()
    actual = read_window_code()
    return (actual,before,time.monotonic_ns())
