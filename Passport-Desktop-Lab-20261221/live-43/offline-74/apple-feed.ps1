# Binary stdout only. A fixture never reaches the login routine.
[CmdletBinding(DefaultParameterSetName='Fixture')]
param(
  [Parameter(Mandatory,ParameterSetName='Mixed')][switch]$Mixed,
  [Parameter(Mandatory,ParameterSetName='Motion')][switch]$Motion,
  [Parameter(ParameterSetName='Motion')][switch]$Regions,
  [Parameter(Mandatory,ParameterSetName='Fixture')][switch]$Fixture,
  [Parameter(ParameterSetName='Fixture')][ValidateSet('Silent','Ignored')][string]$Startup,
  [Parameter(ParameterSetName='Fixture')][ValidateSet('Check','Wait','Resume','Ignore','Fragment')][string]$Midstream,
  [Parameter(ParameterSetName='Fixture')][ValidateRange(1,8200)][int]$Frames=2048,
  [Parameter(Mandatory,ParameterSetName='Live')][ipaddress]$Address,
  [Parameter(Mandatory,ParameterSetName='Live')][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$VerifiedSha256,
  [Parameter(Mandatory,ParameterSetName='Live')][ValidatePattern('^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,62}$')][string]$Account
)
$ErrorActionPreference='Stop'
if(!$IsWindows -or ![Console]::IsOutputRedirected){throw 'Private Windows pipe required'}
& "$PSScriptRoot/../mac-frame.ps1" -Scope Live -CompileOnly
[Console]::SetOut([IO.TextWriter]::Null)
[DisplayProbe]::TabOutput=$true
[DisplayProbe]::TabRetry=$env:PASSPORT_LAB_RETRY -eq '1'
[DisplayProbe]::WholeDisplay=$true
[DisplayProbe]::PushCompare=$true
[DisplayProbe]::MvsTrial=$true
[DisplayProbe]::MatchedPush=$true
[DisplayProbe]::Rgb565=$true
[DisplayProbe]::FastPixels=$true
if($PSCmdlet.ParameterSetName -eq 'Mixed'){
    if(!$Mixed -or $env:PASSPORT_LAB_SOURCE -ne 'apple-mixed' -or $PWD.Path -notmatch '[\\/]build[\\/]toolchains[\\/]tabs68-[a-f0-9]{8}$'){throw 'Isolated mixed fixture required'}
    $dir=Get-Item -LiteralPath $env:TEMP -Force
    if($dir.LinkType -or $dir.Parent.FullName -ne $PWD.Path -or $dir.Name -cnotmatch '^run-[a-zA-Z0-9_-]{6}$'){throw 'Bad trial root'}
    $file=Get-Item -LiteralPath (Join-Path $dir.FullName 'mixed-89.bin') -Force
    $limit=if($env:PASSPORT_LAB_TRACE_REPLAY -eq '1'){
        if($env:PASSPORT_LAB_LONG_REPLAY -eq '1'){64000000}else{38010000}
    }else{12582912}
    if($file.LinkType -or $file.Length -gt $limit){throw 'Bad synthetic input'}
    [DisplayProbe]::Mixed89($file.FullName)
    return
}
if($PSCmdlet.ParameterSetName -eq 'Motion'){
    if(!$Motion -or $PWD.Path -notmatch '[\\/]build[\\/]toolchains[\\/]tabs68-[a-f0-9]{8}$'){throw 'Isolated motion fixture required'}
    $small=$Regions -and $env:PASSPORT_LAB_SMALL -eq '1'
    $file=Get-Item -LiteralPath $(if($small){'./bin/groups/small.bin'}elseif($Regions){'./regions.bin'}else{'./motion-band.bin'}) -Force
    if($file.LinkType -or $file.Length -gt 3145748){throw 'Bad motion fixture'}
    [DisplayProbe]::TabMotion($file.FullName,[bool]$Regions)
    return
}
if($PSCmdlet.ParameterSetName -eq 'Fixture'){
    if(!$Fixture){throw 'Fixture required'}
    if($Midstream){
        if($Startup){throw 'Choose a single interruption'}
        if($Midstream -eq 'Check'){[DisplayProbe]::CheckRenewalBoundaries();return}
        if($Midstream -eq 'Wait'){[DisplayProbe]::CheckChartWait();return}
        [DisplayProbe]::TabFixture($Frames,$false,$false,$Midstream)
        return
    }
    if($Startup -eq 'Ignored'){[DisplayProbe]::CheckStartupFixture()}
    [DisplayProbe]::TabFixture($Frames,[bool]$Startup,($Startup -eq 'Ignored'))
    return
}
if($env:PASSPORT_LAB_SOAK){
    if($PSCmdlet.ParameterSetName -ne 'Live' -or $env:PASSPORT_LAB_SOURCE -cne 'apple-preview' -or
       $env:PASSPORT_LAB_WINDOW_TRIAL -cne '1' -or $env:PASSPORT_LAB_CHART_RENEW -cne '1' -or
       $env:PASSPORT_E2E_WINDOW_MODE -cne 'passive' -or $env:PASSPORT_LAB_SOAK -cnotin @('live15','live120')){
        throw 'Unexpected long connection'
    }
    [DisplayProbe]::TabMinutes=if($env:PASSPORT_LAB_SOAK -ceq 'live15'){15}else{120}
}
if($env:PASSPORT_LAB_INPUT -ceq '1'){
    if($PSCmdlet.ParameterSetName -ne 'Live' -or $env:PASSPORT_LAB_MANUAL -cne '1' -or
       $env:PASSPORT_LAB_SOAK -cne 'live120' -or $env:PASSPORT_LAB_DEDICATED -cne '1' -or
       $env:PASSPORT_LAB_DEFER_SUBSCRIPTION -or ![Console]::IsInputRedirected -or
       $PWD.Path -notmatch '[\\/]build[\\/]toolchains[\\/]tabs68-[a-f0-9]{8}$'){
        throw 'Isolated control tab required'
    }
    [DisplayProbe]::TabControl=$true
}
if($env:PASSPORT_LAB_DEFER_SUBSCRIPTION -ceq '1'){
    if($env:PASSPORT_LAB_MANUAL -cne '1' -or $env:PASSPORT_LAB_SOAK -cne 'live120' -or
       $env:PASSPORT_LAB_DEDICATED -cne '1' -or $PWD.Path -notmatch '[\\/]build[\\/]toolchains[\\/]tabs68-[a-f0-9]{8}$'){
        throw 'Isolated start check required'
    }
    [DisplayProbe]::DeferFirstSubscription=$true
}
if(![DisplayProbe]::Run($Address.ToString(),$VerifiedSha256,$Account,$true)){exit 2}
