"""Read only public geometry from the active Mac session, never display IDs."""
import ctypes as c
import json

cg = c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
u32, ptr = c.c_uint32, c.c_void_p

def call(name, result, kinds=(), *args):
    proc = getattr(cg, name)
    proc.restype, proc.argtypes = result, kinds
    return proc(*args)

def inspect():
    ids, count = (u32*32)(), u32()
    status = call("CGGetActiveDisplayList", c.c_int, [u32, c.POINTER(u32), c.POINTER(u32)], 32, ids, c.byref(count))
    if status or count.value != 1:
        return {"state":"ambiguous"}
    mode = call("CGDisplayCopyDisplayMode", ptr, [u32], ids[0])
    if not mode:
        return {"state":"unknown"}
    try:
        w, h, pw, ph = (call("CGDisplayModeGet"+name, c.c_size_t, [ptr], mode)
                        for name in ("Width","Height","PixelWidth","PixelHeight"))
        if not (0<w<=pw<=16384 and 0<h<=ph<=16384 and w*ph==h*pw):
            return {"state":"unknown"}
        return {"state":"measured","logical":[w,h],"pixels":[pw,ph]}
    finally:
        call("CGDisplayModeRelease",None,[ptr],mode)

print(json.dumps(inspect(),separators=(",",":")))
