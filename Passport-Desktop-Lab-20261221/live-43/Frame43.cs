    static bool ValidDisplay(int w,int h) =>
        w>=8 && h>=8 && w<=8192 && h<=8192 && (long)w*h<=5120L*2880;
    // A successful 1103 exchange is mandatory. The first encrypted response may
    // itself be a Raw tile. SetEncodings does not require a server reply.
    void ReadSecureArea(bool probe,Action<int,int,byte[]> publish,bool keepRaw=false,Action<int,int> info=null) {
        Require(enabled && (probe ? !verifiedControl && sent==0 && received==0 : verifiedControl),"phase");
        Require(ValidDisplay(width,height),"desktop_limit");
        if(probe){
            Send(Hex(info==null?"0200000200000000ffffff21":"0200000300000000ffffff2100000451"));
            // Screen Sharing may still be preparing the desktop, and it need
            // not send metadata. Never wait indefinitely before requesting pixels.
            if(wire is NetworkStream net){
                var grace=Stopwatch.StartNew();
                while(!net.DataAvailable&&grace.ElapsedMilliseconds<180)System.Threading.Thread.Sleep(5);
            }
        }
        int w=probe?8:WholeDisplay?width:Math.Min(2560,width);
        int h=probe?8:WholeDisplay?height:Math.Min(1440,height);
        Require((w<=2560&&h<=1440)||(WholeDisplay&&w==5120&&h==2880),"unexpected_display");
        var request=Hex("03000000000000000000");
        Put16(request,6,w);Put16(request,8,h);
        Send(request);
        remainingRecords=512+width*height*4/2048;
        var pixels=new byte[checked(w*h*4)];
        var filled=new System.Collections.BitArray(w*h);
        int area=0,rects=0;
        bool padded=false;
        try{
            for(int batch=0;batch<512;batch++){
                byte tag=Data(1)[0];
                if(tag==2)continue;
                Require(tag==0,"unexpected_message_"+tag);
                int count=U16(Data(3),1);
                Require(count<=4096-rects,"rectangle_limit");
                for(int j=0;j<count;j++){
                    var r=Data(12);
                    int x=U16(r), y=U16(r,2), rw=U16(r,4), rh=U16(r,6), enc=U32(r,8);
                    if(enc==1105&&info!=null){info(rw,rh);continue;}
                    if(enc==-223){
                        Require(x==0&&y==0&&rw==width&&rh==height,"size_changed");
                        continue;
                    }
                    Require(enc==0,"unexpected_encoding_"+enc);
                    // The observed Mac adds two edge pixels to the whole tiny tile.
                    // Do not accept general overflow or expose those pixels to the viewer.
                    bool edge=probe&&count==1&&area==0&&x==0&&y==0&&rw==10&&rh==10&&width>=10&&height>=10;
                    if(edge)padded=true;
                    Require(rw>0&&rh>0&&(edge||(x+rw<=w&&y+rh<=h)),"bounds_"+rw+"x"+rh);
                    int inside=edge?w*h:rw*rh;
                    Require((long)area+inside<=w*h,"area");
                    rects++;
                    int index=0;
                    while(index<rw*rh){
                        int n=Math.Min(65536,rw*rh-index);
                        var block=Data(n*4);
                        try{
                            for(int k=0;k<n;k++,index++){
                                int row=y+index/rw, col=x+index%rw;
                                if(edge&&(row>=h||col>=w))continue;
                                int q=row*w+col;
                                Require(!filled[q],"overlap");
                                filled[q]=true;
                                pixels[4*q]=block[k*4];
                                pixels[4*q+1]=block[k*4+1];
                                pixels[4*q+2]=block[k*4+2];
                                pixels[4*q+3]=255;
                            }
                        } finally{ Array.Clear(block); }
                    }
                    area+=inside;
                }
                if(area==w*h){
                    Remaining();
                    Require(received>0 && sent>=2,"unverified_response");
                    if(probe){
                        verifiedControl=true;
                        Note("encryptedResponse=verified area=8x8 edge="+padded);
                    }else{
                        Note($"received={w}x{h} rectangles={rects}");
                        if(!keepRaw&&w==5120&&h==2880){
                            byte[] logical=new byte[2560*1440*4];
                            try{
                                for(int j=0;j<1440;j++)for(int i=0;i<2560;i++){
                                    int a=(j*2*w+2*i)*4,b=a+w*4,o=(j*2560+i)*4;
                                    for(int c=0;c<3;c++)
                                        logical[o+c]=(byte)((pixels[a+c]+pixels[a+4+c]+pixels[b+c]+pixels[b+4+c]+2)/4);
                                    logical[o+3]=255;
                                }
                                publish(2560,1440,logical);
                            }finally{Array.Clear(logical);}
                        }else publish(w,h,pixels);
                    }
                    return;
                }
            }
            throw new InvalidDataException("incomplete");
        } finally{Array.Clear(pixels);}
    }
    public static Action<int,int,byte[]> Preview;
    public static bool WholeDisplay;
    void PreviewOnce() {
        ReadSecureArea(true,null);
        if(Preview==null)return;
        ReadSecureArea(false,Preview);
    }
