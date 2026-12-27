# Local in-memory producer only. A known stall must be counted once even if
# pressure is sampled repeatedly while the reader has not yet freed space.
$ErrorActionPreference='Stop'
& "$PSScriptRoot/../mac-frame.ps1" -Scope Live -CompileOnly
foreach($limit in @(131072,524288)){
    $data=[byte[]]::new($limit+1024)
    [Random]::new(88).NextBytes($data)
    $src=[System.IO.MemoryStream]::new($data,$false)
    $ring=[DisplayProbe+ReadAhead]::new($src,$limit,$true)
    try{
        $timer=[Diagnostics.Stopwatch]::StartNew()
        while($ring.Pressure().Item1 -eq 0){
            if($timer.ElapsedMilliseconds -gt 5000){throw 'No producer wait'}
            [Threading.Thread]::Sleep(1)
        }
        $before=$ring.Pressure()
        [Threading.Thread]::Sleep(80)
        $during=$ring.Pressure()
        if($during.Item1 -ne 1 -or $during.Item5 -ne $limit -or $during.Item2-$before.Item2 -lt 75000){throw 'Full-ring duration'}
        $out=[byte[]]::new($data.Length)
        $ring.ReadExactly($out,0,$out.Length)
        if($ring.ReadByte() -ne -1){throw 'Unexpected trailing bytes'}
        $after=$ring.Pressure()
        if($after.Item1 -ne 1 -or $after.Item2 -lt $during.Item2 -or $after.Item4 -ne $after.Item2 -or $after.Item5 -ne 0){throw 'Wait accounting'}
        if(![Linq.Enumerable]::SequenceEqual[byte]($data,$out)){throw 'Changed data'}
        "capacity=$limit pauses=$($after.Item1) blockedUs=$($after.Item2) resumeUs=$($after.Item3)"
    }finally{
        $ring.Dispose()
        if(!$ring.Stopped -or !$ring.Cleared){throw 'Reader not cleared'}
    }
}
$ring=[DisplayProbe+ReadAhead]::new([IO.MemoryStream]::new([byte[]]::new(1024),$false),131072,$true)
try{
    $ring.ReadExactly([byte[]]::new(1024),0,1024)
    if($ring.Pressure().Item2 -ne 0 -or $ring.Pauses -ne 0){throw 'False pressure'}
}finally{$ring.Dispose()}
'noPause=ok'
