# Recheck the saved measurements without a network, login or codec dependencies.
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$d=Get-Content -LiteralPath "$PSScriptRoot/results.json" -Raw | ConvertFrom-Json
if($d.scope -ne 'offline-only' -or $d.codec.checks -ne 136 -or $d.codec.results.Count -ne 6){throw 'Unexpected measurements'}
foreach($row in $d.codec.results){
    if($row.base.p50 -le 0 -or $row.fast.p50 -le 0 -or $row.fast.p95 -lt $row.fast.p50 -or $row.base.p95 -lt $row.base.p50){throw 'Decoder timing'}
}
$p=$d.pipeline
if($p.runs.Count -ne 6 -or $p.sweep.Count -ne 15 -or $p.shutdownCases -ne 102){throw 'Pipeline totals'}
foreach($trial in @($p.runs)+@($p.sweep)+@($p.stalled,$p.jitter,$d.zlibSoak.run)){
    if(!$trial.stopped -or $trial.peak -gt $trial.capacity -or $trial.finalFrame+1 -ne $trial.count -or
        $trial.shown+$trial.coalesced -ne $trial.count -or $trial.p95 -lt $trial.p50){throw 'Pipeline or queue mismatch'}
}
if($p.stalled.coalesced -lt 1 -or $p.jitter.stalls -lt 2){throw 'Overload fixture not exercised'}
foreach($name in 'original','matched'){
    $file=if($name -eq 'original'){'mvs.json'}else{'matched.json'}
    $src=(Get-Content -Raw -LiteralPath "$PSScriptRoot/../$file"|ConvertFrom-Json).cases[0]
    $runs=$d.repair.$name
    if($runs.Count -ne 40){throw 'Recovery cases'}
    foreach($run in $runs){
        if($run.baseline -ne $src.groups.A.all.onTime -or $run.arrived -ne $run.baseline+$run.recovered -or
            $run.missed+$run.arrived -ne 96 -or $run.requests-$run.acks -notin 0,1 -or
            ($run.refuse -and ($run.requests -ne 1 -or $run.recovered)) -or ($run.adaptive -and !$run.wide)){throw 'Recovery invariant'}
    }
    $model=$d.networkModel.replayed.$name
    foreach($i in 0,1){
        $g=if($i){$src.groups.B.all}else{$src.groups.A.all}
        if($g.onTime -ne $model[$i].onTime -or $g.bytes -ne $model[$i].traffic){throw 'Replay does not preserve original totals'}
    }
    foreach($row in $model){if($row.static+$row.motion -ne $row.onTime -or $row.onTime+$row.unseen -gt 96){throw 'Replay count'}}
}
$n=$d.networkModel
if($n.links.Count -ne 21 -or $n.virtual.Count -ne 7){throw 'Network scenarios'}
foreach($row in @($n.links)+@($n.virtual)){
    if($row.aborted+$row.delivered -ne $row.count -or $row.maxQueued -gt 5 -or $row.good -gt $row.delivered -or
       $row.recovered -gt $row.resets){throw 'Virtual accounting'}
}
if(@($n.virtual|Where-Object {$_.count*$n.slot -lt 28800000}).Count){throw 'Virtual duration'}
$m=$d.mvsSoak
if($d.zlibSoak.run.elapsedMs -lt 300000 -or $m.testedMs -lt 600000 -or $m.updates%3 -or
   $m.verifiedPixels -ne 128*$m.updates -or $m.exitCode -or !$m.joined -or $m.samples.Count -lt 10){throw 'Duration or pixel validation'}
$prev=-1
foreach($s in $m.samples){if($s.decoded -le $prev -or $s.decoded -gt $m.updates){throw 'Counter'};$prev=$s.decoded}
$html=Get-Content -LiteralPath "$PSScriptRoot/index.html" -Raw
if($html -match 'undefined|NaN|\[object Object\]' -or !$html.Contains("$($m.updates)건")){throw 'Invalid rendered numbers'}
foreach($tag in 'section','table','div','header','main','tr','td','p'){
    if([regex]::Matches($html,"<$tag( |>)").Count -ne [regex]::Matches($html,"</$tag>").Count){throw "Unbalanced $tag"}
}
foreach($item in [regex]::Matches($html,'href="([^"]+)"')){
    if(!(Test-Path -LiteralPath (Join-Path $PSScriptRoot $item.Groups[1].Value) -PathType Leaf)){throw 'Broken link'}
}
Write-Output "validated codec=$($d.codec.checks) shutdown=$($p.shutdownCases) repair=80 network=21 virtual=7 zlib=$($d.zlibSoak.run.count) mvs=$($m.updates)"
