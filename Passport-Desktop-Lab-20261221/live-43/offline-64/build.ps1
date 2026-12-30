param([Parameter(Mandatory)][string]$OutputDirectory,[switch]$CheckOnly,[switch]$TabOnly,[switch]$StreamOnly,[switch]$TileTeam,[switch]$FastLuma,[switch]$Sweep,[switch]$ProfileStages,[switch]$PathCounts,[switch]$Replay,[switch]$DetailCounts,[switch]$Continuous,[switch]$CopyRuns,[switch]$TabReplay,[switch]$RefineCheck,[switch]$PhaseReplay,[switch]$WindowTrial)
if($WindowTrial -and (!$TabReplay -or $PhaseReplay -or $RefineCheck)){throw 'Window comparison requires isolated tab receiver'}
if($PhaseReplay -and (!$TabReplay -or $RefineCheck)){throw 'Phase profiling requires the tab replay alone'}
if($RefineCheck -and !$TabReplay){throw 'Use the isolated tab replay configuration'}
if($TabReplay -and (!$StreamOnly -or !$TileTeam -or !$FastLuma -or $Replay -or $Sweep -or $PathCounts -or $CheckOnly -or $TabOnly)){throw 'Use only with the isolated fast stream receiver'}
if($CopyRuns -and !$Continuous){throw 'Copy runs require continuous replay'}
if($Continuous -and (!$Replay -or $PathCounts)){throw 'Continuous replay requires plain replay mode'}
if($DetailCounts -and (!$PathCounts -or $Replay -or $Sweep -or $CheckOnly -or $TabOnly)){throw 'Detail counts require the isolated path receiver'}
$ErrorActionPreference='Stop'
if($TileTeam -and !$StreamOnly -and !$CheckOnly){throw 'Tile team requires the stream receiver or differential check'}
if($FastLuma -and (!$StreamOnly -or !$TileTeam)){throw 'Use the isolated parallel stream build'}
if(![System.Runtime.Intrinsics.X86.Avx2]::IsSupported){throw 'Use x64 AVX2 to compare both trial builds'}
$vswhere=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$vs=& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if(!$vs){throw 'MSVC x64 is required'}
$tools=(Get-ChildItem -Directory "$vs/VC/Tools/MSVC" | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName
$kits=Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10'
$sdk=(Get-ChildItem -Directory "$kits/Include" | Where-Object {Test-Path "$($_.FullName)/ucrt/stdio.h"} | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).Name
$dest=Get-Item -LiteralPath $OutputDirectory
if(!$dest.PSIsContainer -or $dest.LinkType -or @(Get-ChildItem -LiteralPath $dest.FullName -Force).Count){throw 'Supply an empty trial directory'}
$oldTmp=$env:TMP
Push-Location -LiteralPath $dest.FullName
try{
    $env:TMP=$dest.FullName
    $targets=@('check','scalar')
    if(!$CheckOnly){$targets+='worker'}
    if($TabOnly){$targets=@('tab')}
    if($StreamOnly){$targets=@('receiver','probe')}
    if($TabReplay){$targets+='partial-89-13'}
    if($PhaseReplay){$targets=@('phase-89-15')}
    if($RefineCheck){$targets=@('test-partial-89-13')}
    if($Sweep){
        if(!$StreamOnly -or !$TileTeam -or !$FastLuma){throw 'Sweep requires the fast stream team'}
        $targets=@('sweep')
    }
    if($Replay){
        if(!$StreamOnly -or !$TileTeam -or !$FastLuma -or $Sweep -or $ProfileStages -or $CheckOnly -or $TabOnly){throw 'Replay requires the fast stream team alone'}
        $targets=if($Continuous){@('continuous-89-11')}else{@('replay-88-10')}
        if($CopyRuns){$targets=@('continuous-89-12')}
    }
    foreach($target in $targets){
        $file=if($target -eq 'worker'){'worker'}else{'check'}
        if($target -eq 'tab'){$file='../offline-68/tab'}
        if($StreamOnly){$file="../offline-74/$target"}
        $arch=if($target -eq 'scalar'){'/DMVS_SCALAR'}else{'/arch:AVX2'}
        if($TileTeam){$arch=@($arch,'/DMVS_TILE_TEAM')}
        if($FastLuma){$arch+='/DMVS_FAST_LUMA'}
        if($TabReplay -and $target -ne 'probe'){$arch+='/DMVS_TAB_REPLAY'}
        if($TabReplay -and $target -eq 'receiver'){$arch+='/DMVS_RUN_REPLAY'}
        if($WindowTrial -and $target -eq 'receiver'){$arch+='/DMVS_WINDOW_TRIAL'}
        if($PathCounts){
            if(!$StreamOnly -or !$FastLuma -or $Sweep){throw 'Use the isolated fast receiver for path counts'}
            if($target -eq 'receiver' -or $Replay){$arch+='/DMVS_PATH_COUNTS'}
            if($DetailCounts -and $target -eq 'receiver'){$arch+='/DMVS_DETAIL_COUNTS'}
        }
        if($ProfileStages){
            if(!$Sweep){throw 'Stage sampling is a sweep-only option'}
            $arch+='/DMVS_TRIAL_PROFILE'
        }
        & "$tools/bin/Hostx64/x64/cl.exe" /nologo /O2 /EHsc /W4 /std:c++20 $arch /MT /X "/I$tools/include" "/I$kits/Include/$sdk/ucrt" "/I$kits/Include/$sdk/shared" "/I$kits/Include/$sdk/um" "$PSScriptRoot/$file.cpp" "/Fo$target.obj" "/Fe:$target.exe" /link "/LIBPATH:$tools/lib/x64" "/LIBPATH:$kits/Lib/$sdk/ucrt/x64" "/LIBPATH:$kits/Lib/$sdk/um/x64" /INCREMENTAL:NO
        if($LASTEXITCODE){throw 'MSVC failed'}
    }
}finally{$env:TMP=$oldTmp;Pop-Location}
