param([Parameter(Mandatory)][string]$Scratch)
$ErrorActionPreference='Stop'
$dir=(Resolve-Path -LiteralPath $Scratch).Path
function Get-LabArchive([string]$url,[string]$name,[string]$sha){
    $target=Join-Path $dir $name
    if(!(Test-Path -LiteralPath $target)){
        & "$env:SystemRoot\System32\curl.exe" --proto '=https' --proto-redir '=https' --max-time 180 --retry 2 -fLsS -o $target $url
        if($LASTEXITCODE){throw "Download failed $name"}
    }
    if($sha -and (Get-FileHash -LiteralPath $target).Hash -ne $sha){throw "Hash mismatch $name"}
}
Get-LabArchive 'https://pub.freerdp.com/releases/freerdp-3.35.0.tar.xz' 'freerdp-3.35.0.tar.xz' '67FCD6A45D752FCCFECDF098089ADA262B448FD3BCEDE7DA9D38219CF3F72313'
& "$env:SystemRoot\System32\tar.exe" -xf "$dir/freerdp-3.35.0.tar.xz" -C $dir
if($LASTEXITCODE){throw 'unpack'}
foreach($f in Get-Content -Raw "$PSScriptRoot/../offline-27-36/dependencies.json" | ConvertFrom-Json){
    Get-LabArchive ('https://conda.anaconda.org/conda-forge/'+$f.basename) ([IO.Path]::GetFileName($f.basename)) $f.hash
}
Get-LabArchive 'https://registry.npmjs.org/@novnc/novnc/-/novnc-1.7.0.tgz' 'novnc.tgz' ''
& "$PSScriptRoot/../offline-19-23/unpack.ps1" -Scratch $dir
