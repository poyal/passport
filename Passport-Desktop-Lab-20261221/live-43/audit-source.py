def audit_offscreen():
    """Render only our own layer tree. No screen capture or UI interaction."""
    cg = c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    def fn(name, result, args, *values):
        f = getattr(cg,name)
        f.restype, f.argtypes = result, args
        return f(*values)
    size = 1536*832*4
    buf = (c.c_uint8*size)()
    space = fn("CGColorSpaceCreateDeviceRGB",P,[])
    ctx = fn("CGBitmapContextCreate",P,[P,I,I,I,I,P,c.c_uint],buf,1536,832,8,6144,space,1)
    if not ctx:
        raise RuntimeError("test surface")
    correct = 0
    try:
        for i in range(1,43):
            start()
            mark(i)
            if 11 <= i <= 22 or i >= 33:
                msg(panel,"setFrame:",None,(Rect,),Rect(round(218+200*math.sin(i*.7)),44,1100,744))
            submit()
            c.memset(buf,0,size)
            msg(layer,"renderInContext:",None,(P,),ctx)
            fn("CGContextFlush",None,[P],ctx)
            bits = 0
            for j in range(32):
                values = []
                for off in [-5,0,5]:
                    p = 4*((416+off)*1536+272+32*j+off)
                    values.append(sum(buf[p:p+3]))
                if min(values)<630 and max(values)>120:
                    bits = 0
                    break
                bits = (bits<<1) | int(min(values)>=630)
            if (bits>>24)==165 and ((bits>>16)&255)==i and ((bits>>8)&255)==255-i and (bits&255)==90:
                correct += 1
        print("offscreenPid",os.getpid(),"correct",correct,"total",42,flush=True)
    finally:
        fn("CGContextRelease",None,[P],ctx)
        fn("CGColorSpaceRelease",None,[P],space)
        c.memset(buf,0,size)
    if correct != 42:
        raise SystemExit(2)
