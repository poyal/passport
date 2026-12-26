#Requires -Version 7.4
param([Parameter(Mandatory)][string]$DecoderRoot,[Parameter(Mandatory)][string]$Worker,[string]$Node='node')
. "$PSScriptRoot/../offline-63/inputs.ps1"
. "$PSScriptRoot/../offline-63/pipe-source.ps1"
$code=('using System.IO.MemoryMappedFiles;'+$code).Replace('class Trial63','class Copy68')
$code=$code.Remove($code.IndexOf('static bool FastMvs'),$code.IndexOf('static void Note')-$code.IndexOf('static bool FastMvs'))
$code+=Get-Content -Raw -LiteralPath "$PSScriptRoot/../offline-64/Bridge.cs"
$code+=@'
    static object Pair(string exe,byte[][] data,int w,int h,bool half,int offset,int n){
        using var a=new Bridge(exe,w,h,half);
        using var b=new Bridge(exe,w,h,half);
        var saved=new byte[w*h*(half?1:4)];
        var bulk=new byte[saved.Length];
        var timings=new List<double>[] {new(),new()};
        var extra=new List<double>[] {new(),new()};
        for(int i=0;i<n+4;i++){
            // Cross over worker and run order independently to avoid
            // attributing warm caches or a single process to either mode.
            for(int step=0;step<2;step++){
                int variant=(i+step)%2;
                BulkCopy=variant==1;
                var bridge=variant==i/2%2?a:b;
                var target=BulkCopy?bulk:saved;
                long start=Stopwatch.GetTimestamp();
                var box=bridge.Apply(0,0,w,h,data[offset+i%4],target);
                var ms=Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                if(i<4)continue;
                timings[variant].Add(ms);extra[variant].Add(ms-(box.us+box.displayUs)/1000.0);
            }
            Require(saved.AsSpan().SequenceEqual(bulk),"mapped pixel drift");
        }
        return new{w,h,half,offset,n,timings,extra};
    }
    public static string Check(string exe,string[] encoded){
        var packets=encoded.Select(Convert.FromBase64String).ToArray();
        return JsonSerializer.Serialize(new[]{
            Pair(exe,packets,1280,720,false,0,24),Pair(exe,packets,1280,720,true,4,24),
            Pair(exe,packets,5120,2880,false,8,20),Pair(exe,packets,5120,2880,true,8,20)
        });
    }
}
'@
Add-Type -TypeDefinition $code -CompilerOptions '/optimize+'
$frames=& $Node @opt "$PSScriptRoot/../offline-63/pipe-input.mjs" $src
if($LASTEXITCODE -or $frames.Count -ne 12){throw 'Synthetic input missing'}
[Copy68]::Check((Get-Item -LiteralPath $Worker).FullName,$frames)
