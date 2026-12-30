# Recompute the repeat comparison from per-marker observations, offline.
# No host details, prompts, network connections or images are needed.
param([string]$Path = (Join-Path $PSScriptRoot 'repeat.json'))
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$report = Get-Content -Raw -LiteralPath $Path | ConvertFrom-Json
if ($report.sequence -notin 'ABBA','AABB' -or $report.deadlineMs -ne 850 -or !$report.cases.Count) {throw 'Unexpected design'}

function Test-ObservationGroup($rows,$stats) {
    $times = @($rows | Where-Object withinSlot -eq 1 | ForEach-Object { $_.drawn } | Sort-Object)
    $n = $times.Count
    if ($n -ne $stats.onTime -or $rows.Count -ne $stats.sent) { throw 'Incorrect marker count' }
    if (@($rows | Where-Object { $_.a -eq $_.id -and $_.b -eq $_.id }).Count -ne $stats.confirmed) { throw 'Source count' }
    if (($rows | Measure-Object -Property payload -Sum).Sum -ne $stats.bytes) { throw 'Payload mismatch' }
    if (@($times | Where-Object { $_ -le 100 }).Count -ne $stats.under100) { throw '100 ms count' }
    if (!$n) {
        if ($null -ne $stats.msMedian -or $null -ne $stats.p95 -or $null -ne $stats.max) { throw 'No samples' }
        return
    }
    $mid = [int][Math]::Floor($n/2)
    $median = ($times[[int][Math]::Floor(($n-1)/2)] + $times[$mid]) / 2
    $p95 = $times[[int][Math]::Ceiling(.95*$n)-1]
    if ($median -ne $stats.msMedian -or $p95 -ne $stats.p95 -or $times[-1] -ne $stats.max) { throw 'Latency mismatch' }
}

function Test-PipelineTiming($set,$group) {
    function Get-SeriesMedian($values) {
        $ordered=@($values | Sort-Object)
        $n=$ordered.Count
        if (!$n) {return $null}
        return ($ordered[[int][Math]::Floor(($n-1)/2)]+$ordered[[int][Math]::Floor($n/2)])/2
    }
    if ($group.byMotionOrder.Count -ne 4 -or $group.queueSummary.Count -ne 4) {throw 'Pipeline groups'}
    foreach ($i in 1..4) {
        $part=@($set | Where-Object {$_.stage -eq 'motion' -and $_.id%16 -eq 8+$i -and $_.drawn -ge 0})
        $stat=$group.byMotionOrder[$i-1]
        if ($stat.order -ne $i -or $stat.count -ne $part.Count -or
            $stat.onTime -ne @($part | Where-Object withinSlot -eq 1).Count -or
            $stat.msMedian -ne (Get-SeriesMedian @($part|ForEach-Object {$_.drawn})) -or
            $stat.pre -ne (Get-SeriesMedian @($part|ForEach-Object {$_.header})) -or
            $stat.post -ne (Get-SeriesMedian @($part|ForEach-Object {$_.drawn-$_.header}))) {throw 'Motion sequence summary'}
    }
    foreach ($mode in 'all','static','motion','transition') {
        $stat=@($group.queueSummary | Where-Object mode -eq $mode)
        if ($stat.Count -ne 1) {throw 'Queue group'}
        $stat=$stat[0]
        $part=@($set | Where-Object {$_.drawn -ge 0 -and ($mode -eq 'all' -or $_.stage -eq $mode -or ($mode -eq 'static' -and $_.stage -ne 'motion'))})
        $observed=@($part | Where-Object header -ne 'NA')
        $waits=@($observed | Where-Object bufferedAt -gt 0 | ForEach-Object {$_.bufferedUs} | Sort-Object)
        if ($stat.count -ne $part.Count -or $stat.queueN -ne $observed.Count -or $stat.buffered -ne $waits.Count -or
            $stat.median -ne (Get-SeriesMedian @($part | ForEach-Object {$_.drawn}))) {throw 'Queue timing summary'}
        foreach($origin in 0..3) {
            if ($stat.origins[$origin] -ne @($observed | Where-Object bufferedAt -eq $origin).Count) {throw 'Queue source'}
        }
        if ($waits.Count -and ($stat.queue[1] -ne $waits[[int][Math]::Ceiling(.95*$waits.Count)-1]/1000 -or
            $stat.queue[2] -ne $waits[-1]/1000)) {throw 'Queue percentile'}
    }
}

foreach ($test in $report.cases) {
    $push = $test.variant -eq 'apple-push'
    $paced = $test.variant -eq 'mvs-paced'
    $matched = $test.variant -eq 'mvs-matched'
    $pipeline = $test.variant -eq 'mvs-pipeline'
    $mvs = $pipeline -or $matched -or $paced -or $test.variant -eq 'mvs-push'
    if ($pipeline -and (!$test.purePush -or !$test.session.fastPixels -or !$test.session.avx2 -or
        $test.session.bufferLimit -ne 131072 -or $test.metrics.readAheadPeak -lt 1 -or $test.metrics.readAheadPeak -gt 131072 -or
        $test.metrics.cleared -ne 'True' -or $test.metrics.pauses -lt 0)) {throw 'Reader settings'}
    if (($report.sequence -eq 'AABB') -ne ($push -or $mvs)) {throw 'Wrong design for test'}
    if (!$test.sessionOK -or $test.rows.Count -ne 192 -or $test.metrics.inputs -ne 0 -or $test.rounds.Count -ne 4) { throw 'Bad session' }
    for ($n=0; $n -lt 192; $n++) {
        $row = $test.rows[$n]
        $index = [int][Math]::Floor($n/48)
        $id = 16 * [int][Math]::Floor(($n%48)/12) + ($n%12) + 1
        $stage = if ($id -eq 1) {'start'} elseif ($id%16 -eq 1) {'transition'} elseif ($id%16 -le 8) {'still'} else {'motion'}
        if ($row.id -ne $id -or $row.arm -ne [string]$report.sequence[$index] -or $row.round -ne $index+1 -or $row.stage -ne $stage) { throw "Marker order $n" }
        if ($row.withinSlot -notin 0,1 -or $row.covered -notin 0,1 -or $row.payload -lt 0) { throw "Marker data $n" }
        # Timestamps are rounded for reporting. The writer evaluates the deadline before rounding.
        if ($row.withinSlot -and ($row.drawn -lt $row.decoded -or $row.decoded -lt 0 -or $row.exact -lt 1 -or $row.drawn -gt 850)) { throw "Invalid time $n" }
        if (($push -or $mvs) -and $row.withinSlot -and ($row.header -eq 'NA' -or $row.unpacked -eq 'NA' -or $row.header -gt $row.unpacked -or $row.unpacked -gt $row.decoded)) {throw "Invalid push timestamps $n"}
        if ($pipeline) {
            if ($row.header -eq 'NA') {
                if ($row.bufferedAt -ne 'NA' -or $row.bufferedUs -ne 'NA' -or $row.tagUs -ne 'NA') {throw 'Unmatched queue sample'}
            } elseif ($row.bufferedAt -notin 0,1,2,3 -or $row.tagUs -lt 0 -or $row.bufferedUs -lt 0 -or
                (!$row.bufferedAt -and $row.bufferedUs) -or ($row.arm -eq 'A' -and $row.bufferedAt -eq 3)) {
                throw "Queue data $n"
            }
        }
        if ($mvs -and $row.glyph -and ($row.drawn -lt 0 -or $row.lostInk -lt 0 -or $row.lostInk -gt 687 -or
            $row.koreanDiff -lt 0 -or $row.koreanDiff -gt 3648 -or $row.asciiDiff -lt 0 -or $row.asciiDiff -gt 3648 -or
            $row.lumaError -lt 0 -or $row.lumaError -gt 7296*255)) {throw "Bad glyph score $n"}
        if ($test.variant -eq 'coverage-recovery' -and (($row.arm -eq 'A' -and $row.safety) -or ($row.safety -gt 0) -ne ($row.safetyAt -ge 0))) { throw "Wrong recovery arm $n" }
    }
    Test-ObservationGroup $test.rows $test.total
    $missed = @($test.rows | Where-Object withinSlot -eq 0)
    if ($missed.Count -ne $test.checks.notShown -or @($missed | Where-Object covered -eq 0).Count -ne $test.checks.incompleteCoverage) { throw 'Missing markers' }
    foreach ($trial in $test.rounds) {
        $set = @($test.rows | Where-Object round -eq $trial.round)
        # Older recorded results still carry the historical field name and value.
        $autoScreen = if($trial.PSObject.Properties['mainScreen']){
            $trial.mainScreen -eq 1 -and $trial.intervalRequested -eq 0
        }else{$trial.PSObject.Properties['intervalRequested'] -and $trial.intervalRequested -eq 100}
        if ($set.Count -ne 48 -or $set[0].arm -ne $trial.arm -or $trial.fullRequests -gt 32 -or $trial.regionRequests -gt 128) { throw 'Unexpected trial' }
        Test-ObservationGroup $set $trial
        if ($paced) {
            if ($trial.pushRound -ne $trial.round -or $trial.codecRound -ne $trial.round -or $trial.fallback -or
                $trial.fullRequests -or $trial.regionRequests -or $trial.pullRequests -lt 0 -or $trial.pullRetries -lt 0 -or
                $trial.mvsBytes -le 0 -or $trial.mvsFull+$trial.mvsPartial -lt 2) {throw 'Bad MVS pacing counters'}
            if ($trial.arm -eq 'A') {
                if ($trial.active -or $trial.subscriptions -or $trial.pushUpdates -or $trial.intervalRequested -or
                    $trial.pullPictures -lt 2 -or $trial.pullRequests -lt 1 -or
                    $trial.pullRequests -gt $trial.pullPictures+1) {throw 'Unexpected manual mode'}
            } else {
                if (!$trial.active -or !$autoScreen -or $trial.pushUpdates -lt 2 -or
                    ($trial.round -eq 3 -and $trial.subscriptions -lt 1) -or
                    ($trial.round -eq 4 -and ($trial.pullRequests -or $trial.pullRetries -or $trial.pullPictures))) {throw 'Unexpected paced push'}
            }
        } elseif ($mvs) {
            if ($trial.pushRound -ne $trial.round -or $trial.codecRound -ne $trial.round -or !$trial.active -or
                $trial.fallback -or $trial.fullRequests -or $trial.regionRequests) {throw 'Expected automatic updates'}
            if ($pipeline) {
                $mode=[int]($trial.round -gt 2)
                if ($trial.pipelineRound -ne $trial.round -or $trial.fastTiles -ne $mode -or $trial.buffered -ne $mode -or
                    $trial.mvsBytes -le 0 -or $trial.mvsFull+$trial.mvsPartial -lt 2 -or $trial.pushUpdates -lt 2 -or
                    !$autoScreen -or $trial.pullPictures -or $trial.pullRequests -or $trial.pullRetries) {
                    throw 'Wrong pipeline phase'
                }
            } elseif ($trial.arm -eq 'A' -and ($trial.mvsFull -or $trial.mvsPartial -or $trial.mvsBytes)) {throw 'Early switch'}
            if ($matched -and (!$test.purePush -or !$test.session.avx2 -or !$test.session.fastPixels -or
                !$autoScreen -or $trial.pullRequests -or $trial.pullPictures -or $trial.pullRetries -or
                $trial.pushUpdates -lt 2 -or ($trial.arm -eq 'A' -and $trial.zlib -lt 2) -or
                ($trial.arm -eq 'B' -and ($trial.mvsBytes -le 0 -or $trial.mvsFull+$trial.mvsPartial -lt 2)))) {
                throw 'Missing codec or matched pacing'
            }
        }
        if ($push) {
            if ($trial.pushRound -ne $trial.round) {throw 'Missing push counters'}
            if ($trial.arm -eq 'A' -and ($trial.active -or $trial.subscriptions -or $trial.pushUpdates)) {throw 'Early push'}
            if ($trial.arm -eq 'B' -and $test.purePush) {
                $bootstrap = [int]($trial.round -eq 3)
                if (!$trial.active -or $trial.fallback -or $trial.pushUpdates -lt 2 -or $trial.fullRequests -or $trial.regionRequests -or
                    $trial.outgoing -ne ($trial.subscriptions + $bootstrap)) {throw 'Mixed push and polling'}
            }
        }
    }
    foreach ($arm in 'A','B') {
        $set = @($test.rows | Where-Object arm -eq $arm)
        Test-ObservationGroup $set $test.groups.$arm.all
        if ($pipeline) {Test-PipelineTiming $set $test.groups.$arm}
        if ($paced -or $matched -or $pipeline) {
            $armData=$test.groups.$arm
            Test-ObservationGroup @($set | Where-Object stage -ne 'motion') $armData.static
            $shown=@($set | Where-Object drawn -ge 0 | ForEach-Object {$_.drawn} | Sort-Object)
            $count=$shown.Count
            $displayed=$armData.displayed
            if ($count -ne $displayed.count -or $count -ne $armData.all.drawn -or
                $set.Count-$count -ne $displayed.unseen -or $count-$armData.all.onTime -ne $displayed.late) {
                throw 'Missing and late displays were conflated'
            }
            if ($count) {
                $mid=($shown[[int][math]::Floor(($count-1)/2)]+$shown[[int][math]::Floor($count/2)])/2
                if ($mid -ne $displayed.msMedian -or $displayed.max -ne $shown[-1] -or
                    $displayed.p95 -ne $shown[[int][math]::Ceiling(.95*$count)-1]) {throw 'All displayed latency'}
            } elseif ($null -ne $displayed.msMedian -or $null -ne $displayed.p95 -or $null -ne $displayed.max) {
                throw 'No displayed samples'
            }
            $armRounds=@($test.rounds | Where-Object arm -eq $arm)
            foreach ($key in 'pushUpdates','subscriptions','keepalives','outgoing','pullRequests','pullRetries','pullPictures','fullRequests','regionRequests') {
                if (($armRounds | Measure-Object $key -Sum).Sum -ne $armData.messages.$key) {throw "Message total $key"}
            }
        }
        if ($mvs) {
            $scored = @($set | Where-Object glyph -eq 1)
            $score = $test.groups.$arm.quality
            if ($scored.Count -ne $score.n) {throw 'Wrong sample count'}
            if ($scored.Count) {
                foreach ($key in 'asciiDiff','koreanDiff','lostInk') {
                    if (($scored | Measure-Object $key -Sum).Sum -ne $score.$key) {throw "Glyph score $key"}
                }
                $errorMean = ($scored | Measure-Object lumaError -Sum).Sum / (7296*$scored.Count)
                if ([math]::Abs($score.mae-$errorMean) -gt 0.000501) {throw 'Luma mean error'}
            }
            $runs=@($test.rounds|Where-Object arm -eq $arm)
            foreach ($key in 'mvsFull','mvsPartial','quant','mvsBytes','decodeUs','pipeAndDecodeMs','zlib','raw') {
                if (($runs | Measure-Object $key -Sum).Sum -ne $test.groups.$arm.codec.$key) {throw "Decoder count $key"}
            }
        }
        if ($test.variant -eq 'coverage-recovery') {
            $group = $test.recovery.$arm
            $trials = @($test.rounds | Where-Object arm -eq $arm)
            Test-ObservationGroup @($set | Where-Object stage -ne 'motion') $group.static
            if (($trials | Measure-Object fullRequests -Sum).Sum -ne $group.allFullRequests -or
                ($trials | Measure-Object regionRequests -Sum).Sum -ne $group.regional) {throw 'Request counts'}
            $extra = @($set | Where-Object safety -gt 0)
            if (@($extra | Where-Object safety -ne 1).Count -or $extra.Count -ne $group.extra) {throw 'Extra requests'}
            if ($arm -eq 'B') {
                $after = @($extra | Where-Object { $_.drawn -ge 0 -and $_.safetyAt -gt $_.drawn })
                if ($after.Count -ne $group.extraAfterDraw) {throw 'Extra request timing'}
                if (@($extra | Where-Object stage -eq 'motion').Count -ne $group.extraMoving) {throw 'Motion requests'}
            }
        }
        foreach ($mode in 'start','transition','still','motion') {
            $stageRows = @($set | Where-Object stage -eq $mode)
            Test-ObservationGroup $stageRows $test.groups.$arm.$mode
        }
    }
    if ($test.variant -eq 'coverage-recovery') {
        $delta = 100 * ($test.groups.B.all.bytes / $test.groups.A.all.bytes - 1)
        if ([Math]::Round($delta, 1) -ne $test.recovery.trafficDeltaPct) {throw 'Traffic comparison'}
    }
    Write-Output "variant=$($test.variant) onTime=$($test.total.onTime)/192 p95=$($test.total.p95)ms verified"
}
