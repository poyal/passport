// Offline replacement methods for DisplayProbe. The fixture injects a monotonic clock.
    static readonly UTF8Encoding ExactUtf8 = new UTF8Encoding(false, true);
    static byte[] Pack(ReadOnlySpan<char> name, ReadOnlySpan<char> password) {
        if(name.IsEmpty || password.IsEmpty || name.Contains('\0') || password.Contains('\0'))
            throw new InvalidDataException("credential_size");
        byte[] blob = null;
        try {
            Require(ExactUtf8.GetByteCount(name)<64 && ExactUtf8.GetByteCount(password)<64,"credential_size");
            blob=RandomNumberGenerator.GetBytes(128);
            blob[ExactUtf8.GetBytes(name,blob.AsSpan(0,63))]=0;
            blob[64+ExactUtf8.GetBytes(password,blob.AsSpan(64,63))]=0;
            return blob;
        } catch(EncoderFallbackException) {
            if(blob!=null) CryptographicOperations.ZeroMemory(blob);
            throw new InvalidDataException("invalid_utf16");
        }
    }
    Func<long> testClock=null;
    void WaitForConsole() {
        for(int i=0;i<8;i++){
            byte[] status=Sized(U16(Read(2)));
            Require(status.Length>=6,"console_reply");
            int code=U32(status,2);
            if(code==0 || code==4)return;
            Require(code==2 || code==3,"console_not_granted");
        }
        throw new InvalidDataException("console_pending");
    }
    int Remaining() {
        long elapsed=testClock==null ? time.ElapsedMilliseconds : testClock();
        Require(elapsed>=0 && elapsed<26000,"deadline");
        return 26000-(int)elapsed;
    }
    byte[] Read(int n) {
        Require(n>=0 && n<=1024*1024,"size");
        Remaining();
        byte[] data=new byte[n];
        for(int i=0;i<n;) {
            int left=Remaining();
            if(wire.CanTimeout) wire.ReadTimeout=Math.Min(left,4700);
            int got=wire.Read(data,i,n-i);
            Remaining();
            if(got==0) throw new EndOfStreamException();
            i+=got;
        }
        return data;
    }
    void ConfirmStream() {
        Require(!verifiedControl && sent==0 && received==0,"already_checked");
        Remaining();
        Send(Hex("0200000200000000ffffff21"));
        // An empty framebuffer update proves no size. Never inherit unverified dimensions.
        for(int i=0;i<4;i++) {
            var header=Data(4);
            int count=U16(header,2);
            Require(header[0]==0 && count<=1,"control_required");
            if(count==0) continue;
            var rect=Data(12);
            Require(U32(rect,8)==-223 && U16(rect)==0 && U16(rect,2)==0,"control_required");
            int w=U16(rect,4), h=U16(rect,6);
            Require(w>=8 && h>=8 && w<=8192 && h<=8192 && (long)w*h<=3840*2160,"geometry");
            Remaining();
            Require(sent==1 && received>0,"desktop_not_ready");
            width=w; height=h;
            verifiedControl=true;
            return;
        }
        throw new InvalidDataException("no_metadata");
    }
