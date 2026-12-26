param([Parameter(Mandatory)][string]$Scratch)
$ErrorActionPreference='Stop'
$work=(Resolve-Path -LiteralPath $Scratch).Path
$root=(Resolve-Path -LiteralPath "$PSScriptRoot/../mac-rdp").Path
$src=Get-Content -Raw -LiteralPath "$root/session.c"
$start=$src.IndexOf('static BOOL after(')
$end=$src.IndexOf('static void ended(')
if($start -lt 0 -or $end -le $start){throw 'Activation handler not found'}
$body=$src.Substring($start,$end-$start)
$flags=[regex]::Matches($body,'FEATURE\(([A-Z]\w+)\)') | ForEach-Object {$_.Groups[1].Value}
$names=Get-Content -Raw -LiteralPath "$work/freerdp-3.35.0/include/freerdp/settings_types_private.h"
$codes=Get-Content -Raw -LiteralPath "$work/freerdp-3.35.0/libfreerdp/core/nego.h"
if($codes -notmatch 'PROTOCOL_SSL 0x00000001' -or $codes -notmatch 'PROTOCOL_HYBRID 0x00000002'){throw 'Negotiation constants differ'}
$n=1
$symbols=foreach($name in $flags){
    if(!$names.Contains("BOOL $name);")){throw "Unsupported flag $name"}
    "#define FreeRDP_$name $($n)u"
    $n*=2
}
if($flags.Count -lt 11){throw 'Incomplete gate'}
$body | Set-Content -LiteralPath "$work/activation.h" -Encoding ascii
($symbols + "#define FEATURE_COMBINATIONS $($n)u")|Set-Content -LiteralPath "$work/profile-flags.h" -Encoding ascii
$display=& "$PSScriptRoot/../offline-19-23/display.ps1" -Scratch $work
$report=[ordered]@{display=($display[-1]|ConvertFrom-Json);features=$flags}
Push-Location -LiteralPath $work
try{
    foreach($variant in @('VM','LOOPBACK_TEST')){
        $build=& cl.exe /nologo /std:c11 /W4 /WX /O2 "/D$variant" "/I$root" "/I$work" "$PSScriptRoot/gate.c" "/Fe:$variant.exe"
        if($LASTEXITCODE){throw ($build -join ' ')}
        $result=& ".\$variant.exe"
        if($LASTEXITCODE){throw "Policy failed $variant $LASTEXITCODE"}
        $report[$variant]=$result|ConvertFrom-Json
    }
}finally{Pop-Location}
$report | ConvertTo-Json -Depth 4
