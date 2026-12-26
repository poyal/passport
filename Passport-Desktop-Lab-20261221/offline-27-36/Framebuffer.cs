    // Limit records per complete response. The absolute receive sequence is continuous.
    byte[] pending=Array.Empty<byte>();
    int at,remainingRecords=256;
    byte[] Data(int n) {
        Require(n>=0 && n<=1024*1024,"message_size");
        var result=new byte[n];
        try{
            for(int offset=0;offset<n;){
                if(at==pending.Length){
                    Require(remainingRecords-->0 && received<uint.MaxValue,"record_limit");
                    Array.Clear(pending);
                    var cipher=Read(U16(Read(2)));
                    pending=Decode(cipher);
                    at=0;
                }
                var part=Math.Min(n-offset,pending.Length-at);
                pending.AsSpan(at,part).CopyTo(result.AsSpan(offset));
                pending.AsSpan(at,part).Clear();
                at+=part;offset+=part;
            }
            return result;
        }catch{Array.Clear(result);throw;}
    }
    sealed record Region(int X,int Y,int Width,int Height,byte[] Bytes);
    bool complete;
    void Update(Action<List<Region>,bool> emit,bool force=false){
        Require(verifiedControl&&enabled,"control_unverified");
        Remaining();
        bool full=force||!complete;
        var request=Hex("03000000000000000000");
        request[1]=(byte)(full?0:1);
        Put16(request,6,width);Put16(request,8,height);
        remainingRecords=96+((width*height*4+32767)/32768);
        var batch=new List<Region>();
        try{
            Send(request);
            var head=Data(4);
            Require(head[0]==0,"forbidden_message");
            int count=U16(head,2);
            Require(count<=128,"rect_count");
            int area=0;
            for(int i=0;i<count;i++){
                var r=Data(12);
                int x=U16(r),y=U16(r,2),w=U16(r,4),h=U16(r,6);
                Require(U32(r,8)==0 && w>0 && h>0 && x+w<=width && y+h<=height,"bounds");
                foreach(var a in batch)Require(x>=a.X+a.Width||a.X>=x+w||y>=a.Y+a.Height||a.Y>=y+h,"overlap");
                area+=w*h;
                Require(area<=width*height,"area");
                var region=new Region(x,y,w,h,new byte[w*h*4]);
                batch.Add(region);
                for(int offset=0;offset<region.Bytes.Length;){
                    var block=Data(Math.Min(256*1024,region.Bytes.Length-offset));
                    try{
                        for(int j=0;j<block.Length;j+=4){
                            region.Bytes[offset++]=block[j+2];
                            region.Bytes[offset++]=block[j+1];
                            region.Bytes[offset++]=block[j];
                            region.Bytes[offset++]=255;
                        }
                    }finally{Array.Clear(block);}
                }
            }
            Require(!full||area==width*height,"partial");
            Remaining();
            if(count>0)emit(batch,full);
            complete=true;
        } catch {complete=false;throw;}
        finally {foreach(var a in batch)Array.Clear(a.Bytes);}
    }
