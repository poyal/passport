# Query the default D3D11 hardware adapter only. No GUI, capture, stream or codec install.
$ErrorActionPreference = 'Stop'
if (!$IsWindows) {throw 'Windows and PowerShell 7 required'}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Text.Json;
public static class D3DProfiles60 {
    [DllImport("d3d11.dll",ExactSpelling=true)]
    static extern int D3D11CreateDevice(IntPtr adapter, int type, IntPtr software,
        uint flags, IntPtr levels, uint count, uint sdk, out IntPtr device, out int level, out IntPtr context);
    // Windows SDK d3d11.h ID3D11VideoDevice and dxva.h. Slots include IUnknown.
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate uint Count(IntPtr obj);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int Get(IntPtr obj,uint index,out Guid guid);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    delegate int Check(IntPtr obj,ref Guid guid,int format,out int ok);
    static T Method<T>(IntPtr p,int index) where T:Delegate =>
        Marshal.GetDelegateForFunctionPointer<T>(Marshal.ReadIntPtr(Marshal.ReadIntPtr(p),index*IntPtr.Size));
    public static string Run(){
        IntPtr dev=IntPtr.Zero, ctx=IntPtr.Zero, video=IntPtr.Zero;
        try{
            Marshal.ThrowExceptionForHR(D3D11CreateDevice(IntPtr.Zero,1,IntPtr.Zero,0,IntPtr.Zero,0,7,out dev,out int level,out ctx));
            var iid=new Guid("10ec4d5b-975a-4689-b9e4-d0aac30fe333");
            Marshal.ThrowExceptionForHR(Marshal.QueryInterface(dev,in iid,out video));
            var profiles=new HashSet<Guid>();
            uint count=Method<Count>(video,11)(video);
            if(count>2048)throw new Exception("invalid count");
            var get=Method<Get>(video,12);
            var check=Method<Check>(video,13);
            for(uint i=0;i<count;i++){
                Marshal.ThrowExceptionForHR(get(video,i,out Guid profile));
                profiles.Add(profile);
            }
            var result=new List<object>();
            foreach(var (name,key,fmt) in new[]{
                ("Main / NV12","5b11d51b-2f4c-4452-bcc3-09f2a1160cc0",103),
                ("Main10 / P010","107af0e0-ef1a-4d19-aba8-67a163073d13",104),
                ("Main 444 / AYUV","4008018f-f537-4b36-98cf-61af8a2c1a33",100),
                ("Main10 444 / Y410","0dabeffa-4458-4602-bc03-0795659d617c",101),
                ("Main12 444 / Y416","9798634d-fe9d-48e5-b4da-dbec45b3df01",102)
            }){
                Guid id=new Guid(key);
                bool listed=profiles.Contains(id);
                bool? output=null;
                if(listed){
                    Marshal.ThrowExceptionForHR(check(video,ref id,fmt,out int ok));
                    output=ok!=0;
                }
                result.Add(new{name,listed,output});
            }
            return JsonSerializer.Serialize(new{count,hevc=result});
        }finally{
            if(video!=IntPtr.Zero)Marshal.Release(video);
            if(ctx!=IntPtr.Zero)Marshal.Release(ctx);
            if(dev!=IntPtr.Zero)Marshal.Release(dev);
        }
    }
}
'@
[D3DProfiles60]::Run()
