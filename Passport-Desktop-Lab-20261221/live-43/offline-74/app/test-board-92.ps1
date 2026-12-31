#requires -Version 7.4
# No system clipboard, timers, Win32 calls or desktop required.
$ErrorActionPreference='Stop'
. "$PSScriptRoot/board-write-92.ps1"
function Test-LabWriteCase {
    param([string]$ExpectedStatus,[int]$Count,[int]$Elapsed,
          [int]$Locks=0,[int]$ChangeAt=-1,[int]$Code=0x800401D0,[int]$Initial=15)
    $model=@{calls=0;elapsed=0;revision=$Initial;committed=0}
    $actual=Invoke-LabBoardWrite -Expected 15 -Revision {
        if($model.calls -eq $ChangeAt){$model.revision++}
        $model.revision
    } -Publish {
        $model.calls++
        if($model.calls -le $Locks){
            $inner=[Runtime.InteropServices.ExternalException]::new('simulated',$Code)
            throw [InvalidOperationException]::new('wrapped',$inner)
        }
        $model.committed++
    } -Delay {param($ms) $model.elapsed+=$ms}
    if($actual -cne $ExpectedStatus -or $model.calls -ne $Count -or $model.elapsed -ne $Elapsed -or
       $model.committed -ne [int]($actual -ceq 'saved')){
        throw "unexpected status $actual, calls $($model.calls), elapsed $($model.elapsed)"
    }
    "$actual,$($model.calls),$($model.elapsed),$($model.committed)"
}
$cases=@(
    Test-LabWriteCase 'saved' 1 0
    Test-LabWriteCase 'saved' 2 40 -Locks 1
    Test-LabWriteCase 'saved' 3 120 -Locks 2
    Test-LabWriteCase 'saved' 4 280 -Locks 3
    Test-LabWriteCase 'saved' 5 600 -Locks 4
    Test-LabWriteCase 'busy' 5 600 -Locks 5
    Test-LabWriteCase 'changed' 0 0 -ChangeAt 0
    Test-LabWriteCase 'changed' 1 40 -Locks 3 -ChangeAt 1
    Test-LabWriteCase 'changed' 4 600 -Locks 4 -ChangeAt 4
    Test-LabWriteCase 'failed' 1 0 -Locks 1 -Code 0x80070005
    Test-LabWriteCase 'failed' 1 0 -Locks 1 -Code 0x800401D1
    Test-LabWriteCase 'unavailable' 0 0 -Initial 0
)
"privateBoardPolicy=$($cases.Count)"
"privateBoardTrace=$($cases -join '|')"
