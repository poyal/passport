param([Parameter(Mandatory)][string]$Scratch,[string]$Manifest="$PSScriptRoot/bundle.json")
$ErrorActionPreference='Stop'
$dir=Join-Path $Scratch 'installed'
$inventory=Get-Content -Raw -LiteralPath $Manifest |ConvertFrom-Json
foreach($file in $inventory.artifacts){
    if((Get-FileHash -LiteralPath (Join-Path $dir $file.file)).Hash -ne $file.sha256){throw 'Invalid file'}
}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Probe {
  [DllImport("kernel32.dll",EntryPoint="LoadLibraryExW",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern IntPtr Load(string file, IntPtr reserved, uint flags);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool FreeLibrary(IntPtr h);
  [DllImport("kernel32.dll",ExactSpelling=true)] static extern IntPtr GetProcAddress(IntPtr h,string name);
  [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate void Version(out int a,out int b,out int c);
  public static string Run(string path) {
    IntPtr lib=IntPtr.Zero,client=IntPtr.Zero;
    try{
      lib=Load(System.IO.Path.Combine(path,"freerdp3.dll"),IntPtr.Zero,0x900);
      if(lib==IntPtr.Zero)throw new Exception("core "+Marshal.GetLastWin32Error());
      client=Load(System.IO.Path.Combine(path,"freerdp-client3.dll"),IntPtr.Zero,0x900);
      if(client==IntPtr.Zero)throw new Exception("client "+Marshal.GetLastWin32Error());
      var v=Marshal.GetDelegateForFunctionPointer<Version>(GetProcAddress(lib,"freerdp_get_version"));
      v(out int major,out int minor,out int rev);
      return $"{major}.{minor}.{rev}";
    }finally{
      if(client!=IntPtr.Zero)FreeLibrary(client);
      if(lib!=IntPtr.Zero)FreeLibrary(lib);
    }
  }
}
'@
$version=[Probe]::Run((Resolve-Path -LiteralPath $dir).Path)
if($version -ne '3.35.0'){throw 'version'}
$version
