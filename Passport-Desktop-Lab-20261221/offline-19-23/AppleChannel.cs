    // Only the pinned Apple 33 path is eligible. The rendering layer never gets the credentials.
    void Negotiate(string pin) {
        Require(Encoding.ASCII.GetString(Read(12))=="RFB 003.889\n","banner");
        wire.Write(Encoding.ASCII.GetBytes("RFB 003.008\n"));
        var modes=Read(Read(1)[0]);
        Require(modes.Contains((byte)33),"type33");
        wire.Write(Hex("210000000A01005253413100000000"));
        var key=Sized(U32(Read(4)));
        Require(key.Length>=7 && (U16(key)==1 || U16(key)==256) && U16(key,2)==0,"key_header");
        int n=U16(key,4);
        Require(n>0 && 6+n<=key.Length,"key_length");
        var der=key.AsSpan(6,n);
        int parsed;
        try {rsa.ImportSubjectPublicKeyInfo(der,out parsed);}
        catch(CryptographicException) {rsa.ImportRSAPublicKey(der,out parsed);}
        Require(parsed==n && rsa.KeySize>=2048 && rsa.KeySize<=8192,"key_format");
        var canonical=rsa.ExportSubjectPublicKeyInfo();
        Require(CryptographicOperations.FixedTimeEquals(SHA256.HashData(canonical),Hex(pin)),"pin");
        Note("pin=match type=33 keyBits="+rsa.KeySize);
    }
    // The probe requests BGRX and outputs a complete RGBA tile. Never expose a partial frame.
    void TinyUpdate() => ReadTile(null);
    void ReadTile(Action<byte[]> sink) {
        Require(verifiedControl && enabled,"control_unverified");
        Remaining();
        Send(Hex("03000000000000080008"));
        byte[] tile=new byte[8*8*4];
        try {
            for(int attempt=0;attempt<8;attempt++) {
                byte tag=Data(1)[0];if(tag==2)continue;
                Require(tag==0,"post_type_"+tag);
                int count=U16(Data(3),1);Require(count<=64,"post_rectangles");
                ulong mask=0;
                for(int i=0;i<count;i++) {
                    var rect=Data(12);
                    int x=U16(rect),y=U16(rect,2),w=U16(rect,4),h=U16(rect,6),enc=U32(rect,8);
                    if(enc==-223){
                        Require(w==width && h==height && x==0 && y==0,"resize");
                        continue;
                    }
                    Require(enc==0 && w>0 && h>0 && x+w<=8 && y+h<=8,"post_encoding_"+enc);
                    var bytes=Data(checked(w*h*4));
                    try {
                        for(int pos=0;pos<w*h;pos++){
                            int at=(y+pos/w)*8+x+pos%w;
                            mask|=1ul<<at;
                            tile[at*4]=bytes[pos*4+2];
                            tile[at*4+1]=bytes[pos*4+1];
                            tile[at*4+2]=bytes[pos*4];
                            tile[at*4+3]=255;
                        }
                    } finally {Array.Clear(bytes);}
                }
                if(mask==0)continue;
                Require(mask==ulong.MaxValue,"partial_tile");
                Remaining();
                sink?.Invoke(tile);
                Note("encryptedResponse=verified area=8x8");
                return;
            }
            throw new InvalidDataException("no_pixels");
        } finally {Array.Clear(tile);}
    }
