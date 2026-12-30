function Add-LiveSource([string]$source) {
    $replacements=@{
        'wire.Write(Hex("0A0000000200'='wire.Write(Hex((TabControl?"0A000001":"0A000000")+"0200'
        'elapsed<26000'='elapsed<(liveActive?duration:26000)'
        'return 26000-(int)elapsed;'='return (liveActive?duration:26000)-(int)elapsed;'
        'wire.ReadTimeout=Math.Min(left,4700);'='wire.ReadTimeout=liveActive?Math.Max(1,left):Math.Min(left,enabled?12000:4700);'
        'int got=wire.Read(data,i,n-i);'='int got=ReadLiveBytes(data,i,n-i);'
    }
    foreach($key in $replacements.Keys) {
        if(!$source.Contains($key)){throw "Unexpected source section $key"}
        $source=$source.Replace($key,$replacements[$key])
    }
    $live=(Get-Content -Raw "$PSScriptRoot/Live43.cs")+[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/LiveCodec.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/Timing43.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/Adaptive45.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/Paired46.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/Cycles.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/ApplePush.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/QueueProbe.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/offline-61/ReceiverStages.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/offline-58/ReadAhead.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/offline-58/StripRefresh.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/offline-58/MvsSoak.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/MvsPace.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/MvsLive.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/PixelRows.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/offline-68/NativeLive.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/offline-74/TabFeed.cs")
    if($env:PASSPORT_LAB_SOURCE -eq 'apple-mixed'){
        $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/offline-74/Mixed89.cs")
    }
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/offline-74/ChartRenewal.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/offline-74/Control90.cs")
    $live+=[Environment]::NewLine+(Get-Content -Raw "$PSScriptRoot/offline-64/Bridge.cs")
    $source="using System.IO.MemoryMappedFiles;"+[Environment]::NewLine+$source
    $source="using System.Runtime.Intrinsics;using Avx2=System.Runtime.Intrinsics.X86.Avx2;using Sse2=System.Runtime.Intrinsics.X86.Sse2;"+[Environment]::NewLine+$source
    $source.Insert($source.IndexOf('    public void Dispose()'),$live+[Environment]::NewLine)
}
