    // Windows test transport. No globally named section, network or file.
    public static bool BulkCopy {get;set;}
    sealed class Bridge:IDisposable{
        [DllImport("kernel32.dll",SetLastError=true)]
        static extern bool DuplicateHandle(IntPtr source,SafeHandle section,SafeHandle child,
            out IntPtr destination,uint access,bool inherit,uint flags);
        readonly MemoryMappedFile map;
        readonly MemoryMappedViewAccessor view;
        readonly Process child;
        readonly Stream send,read;
        readonly System.Threading.Timer timer;
        readonly int width,height;
        readonly byte[] header=new byte[24],response=new byte[28];
        uint serial;
        bool failed,disposed;
        public int Pid=>child.Id;
        public int ExitCode{get;private set;}=-1;
        public (long memory,int handles) Usage(){
            child.Refresh();
            return (child.PrivateMemorySize64,child.HandleCount);
        }
        void Set(int i,uint value)=>BinaryPrimitives.WriteUInt32LittleEndian(header.AsSpan(i*4),value);
        uint Get(int i)=>BinaryPrimitives.ReadUInt32LittleEndian(response.AsSpan(i*4));
        void Kill(){try{if(child!=null&&!child.HasExited)child.Kill();}catch(InvalidOperationException){}}
        public Bridge(string exe,int w,int h,bool half){
            width=half?(w+1)/2:w;height=half?(h+1)/2:h;
            int size=checked(width*height*4);
            try{
                map=MemoryMappedFile.CreateNew(null,size);
                view=map.CreateViewAccessor(0,size,MemoryMappedFileAccess.Read);
                var psi=new ProcessStartInfo(exe){UseShellExecute=false,CreateNoWindow=true,
                    RedirectStandardInput=true,RedirectStandardOutput=true,WorkingDirectory=Path.GetDirectoryName(exe)};
                psi.Environment.Clear();
                psi.Environment["SystemRoot"]=Environment.GetEnvironmentVariable("SystemRoot");
                child=Process.Start(psi);
                send=child.StandardInput.BaseStream;read=child.StandardOutput.BaseStream;
                timer=new System.Threading.Timer(_=>Kill(),null,10000,-1);
                Require(DuplicateHandle(new IntPtr(-1),map.SafeMemoryMappedFileHandle,child.SafeHandle,
                    out IntPtr handle,0,false,2),"section duplicate");
                Set(0,0x4d565336);Set(1,(uint)w);Set(2,(uint)h);Set(3,half?1u:0u);
                BinaryPrimitives.WriteInt64LittleEndian(header.AsSpan(16),handle.ToInt64());
                send.Write(header);send.Flush();read.ReadExactly(response);
                Require(Get(0)==0&&Get(3)==w&&Get(4)==h&&Get(5)==size,"worker handshake");
                timer.Change(-1,-1);
                Note("nativePid="+Pid);
            }catch{failed=true;Dispose();throw;}
        }
        public (int x,int y,int w,int h,int us,int displayUs) Apply(int x,int y,int w,int h,byte[] body,byte[] dest,int bgraStride=0){
            bool pixels=bgraStride>0;
            Require(!failed&&!disposed&&dest.Length==width*height*4&&body.Length>0,"native state");
            if(pixels)Require(x>=0&&y>=0&&w>0&&h>0&&x+w<=bgraStride&&checked((y+h)*bgraStride*4)<=body.Length,"native rows");
            else Require(body.Length<=33554432,"native length");
            failed=true;
            timer.Change(10000,-1);
            Set(0,checked(++serial));Set(1,(uint)x);Set(2,(uint)y);Set(3,(uint)w);Set(4,(uint)h);Set(5,(uint)body.Length);
            if(pixels)Set(5,0x80000000u|checked((uint)(4*w*h)));
            send.Write(header);
            if(!pixels)send.Write(body);
            else if(w==bgraStride)send.Write(body,4*y*w,4*h*w);
            else for(int j=y;j<y+h;j++)send.Write(body,4*(j*bgraStride+x),4*w);
            send.Flush();
            read.ReadExactly(response);
            timer.Change(-1,-1);
            Require(Get(0)==serial&&Get(1)<=width&&Get(2)<=height&&Get(3)<=width-Get(1)&&Get(4)<=height-Get(2),"native bounds");
            int a=(int)Get(1),b=(int)Get(2),cw=(int)Get(3),ch=(int)Get(4);
            if(BulkCopy&&cw>0&&ch>0){
                // Bounds are checked above. Keep the mapping alive until the
                // last contiguous copy finishes, including partial rows.
                var section=view.SafeMemoryMappedViewHandle;
                bool held=false;
                try{
                    section.DangerousAddRef(ref held);
                    Require(held&&view.Capacity==dest.Length,"mapping length");
                    IntPtr source=IntPtr.Add(section.DangerousGetHandle(),checked((int)view.PointerOffset));
                    int stride=width*4,offset=b*stride+a*4;
                    if(cw==width)Marshal.Copy(source+offset,dest,offset,ch*stride);
                    else for(int j=0;j<ch;j++,offset+=stride)Marshal.Copy(source+offset,dest,offset,cw*4);
                }finally{if(held)section.DangerousRelease();}
            }else if(cw==width){
                int offset=b*width*4,n=ch*width*4;
                Require(view.ReadArray(offset,dest,offset,n)==n,"copy full");
            }else if(cw>0){
                for(int j=b;j<b+ch;j++){
                    int offset=(j*width+a)*4;
                    Require(view.ReadArray(offset,dest,offset,cw*4)==cw*4,"copy row");
                }
            }
            failed=false;
            return (a,b,cw,ch,(int)Get(5),(int)Get(6));
        }
        public void Dispose(){
            if(disposed)return;
            disposed=true;
            try{
                timer?.Dispose();
                try{send?.Dispose();}catch(IOException){}
                if(child!=null){
                    if(!child.WaitForExit(3000)){Kill();Require(child.WaitForExit(3000),"worker exit");}
                    ExitCode=child.ExitCode;
                    Note($"nativeClosed={Pid} status={ExitCode}");
                    Require(failed||ExitCode==0,"worker failed");
                }
            }finally{
                read?.Dispose();child?.Dispose();view?.Dispose();map?.Dispose();
            }
        }
    }
