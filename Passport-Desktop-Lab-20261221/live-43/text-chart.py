    # Render a known monochrome text strip inside this test window only.
    def add_text_target():
        import base64
        mask=base64.b64decode("MASK64",validate=True)
        if len(mask)!=320*24:
            raise ValueError("invalid reference")
        # Two copies per axis, so the 2:1 reduction has no interpolation.
        pixels=bytearray()
        for row in range(24):
            line=b"".join(bytes((v,v,v,255))*2 for v in mask[row*320:(row+1)*320])
            pixels.extend(line*2)
        cg=c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
        cf=c.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
        def call(lib,name,result,args,*values):
            f=getattr(lib,name)
            f.restype,f.argtypes=result,args
            return f(*values)
        data=call(cf,"CFDataCreate",P,[P,c.c_char_p,I],None,bytes(pixels),len(pixels))
        provider=call(cg,"CGDataProviderCreateWithCFData",P,[P],data)
        space=call(cg,"CGColorSpaceCreateDeviceRGB",P,[])
        image=call(cg,"CGImageCreate",P,[I,I,I,I,I,P,c.c_uint,P,P,B,c.c_int],
                   640,48,8,32,640*4,space,5,provider,None,False,0)
        if not image:
            raise RuntimeError("image init")
        chart=tile(256,344,320,24,color(0,0,0))
        msg(chart,"setContents:",None,(P,),image)
        call(cg,"CGImageRelease",None,[P],image)
        call(cg,"CGColorSpaceRelease",None,[P],space)
        call(cg,"CGDataProviderRelease",None,[P],provider)
        call(cf,"CFRelease",None,[P],data)
    add_text_target()
