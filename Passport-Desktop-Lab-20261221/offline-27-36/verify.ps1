# Windows, fresh process and dedicated scratch directory containing verified archives.
param([Parameter(Mandatory)][string]$Scratch,[string]$Node='node',[int]$Seconds=900)
$ErrorActionPreference='Stop'
$work=(Resolve-Path -LiteralPath $Scratch).Path
$env:TEMP=$env:TMP=$work
$env:NODE_COMPILE_CACHE=Join-Path $work 'node-cache'
Push-Location -LiteralPath $PSScriptRoot
try{
    if((Get-FileHash -LiteralPath "$work/freerdp-3.35.0.tar.xz").Hash -ne '67FCD6A45D752FCCFECDF098089ADA262B448FD3BCEDE7DA9D38219CF3F72313'){throw 'FreeRDP archive'}
    foreach($dir in 'native','installed','deps','bundle','package','freerdp-3.35.0'){
        if(Test-Path -LiteralPath "$work/$dir"){throw 'Use a clean scratch directory'}
    }
    & "$env:SystemRoot\System32\tar.exe" -xf "$work/freerdp-3.35.0.tar.xz" -C $work
    if($LASTEXITCODE){throw 'FreeRDP extraction'}
    & ../offline-19-23/unpack.ps1 -Scratch $work
    & ./deps.ps1 -Scratch $work -Node $Node
    & ./native.ps1 -Scratch $work|Out-Host
    $pkg=& ./package.ps1 -Scratch $work -Node $Node
    $pkg|Set-Content -LiteralPath "$work/bundle.json" -Encoding utf8
    $version=& ./smoke.ps1 -Scratch $work -Manifest "$work/bundle.json"
    function Invoke-LocalTrial([string]$name,[string[]]$options){
        $json=& $Node "$PSScriptRoot/$name.cjs" @options
        if($LASTEXITCODE){throw "$name failed"}
        ($json -join [Environment]::NewLine)|ConvertFrom-Json
    }
    $summary=[ordered]@{version=$version;bundle=($pkg|ConvertFrom-Json)}
    foreach($case in 'controls','privacy','network','parallel'){$summary[$case]=Invoke-LocalTrial $case}
    $summary['screen']=Invoke-LocalTrial 'screen' @((Get-Command pwsh).Source)
    $summary['installed']=Invoke-LocalTrial 'screen' @((Get-Command pwsh).Source,'--bundled')
    $summary['soak']=Invoke-LocalTrial 'soak' @([string]$Seconds)
    $summary|ConvertTo-Json -Depth 16
} finally{Pop-Location}
