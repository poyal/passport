# Check the same immutable dependency set as the earlier comparison.
$ErrorActionPreference='Stop'
$Node=(Get-Command $Node -CommandType Application | Select-Object -First 1).Source
$root=(Get-Item -LiteralPath $DecoderRoot).FullName
$source=Get-Content -LiteralPath "$PSScriptRoot/../offline-60/compare.ps1" -Raw
$pins=[regex]::Matches($source,"(?m)^\s*'([^']+)'='([A-Za-z0-9+/]{43}=)'")
if($pins.Count -ne 9){throw 'Pinned list incomplete'}
foreach($pin in $pins){
    $file=Get-Item -LiteralPath (Join-Path $root $pin.Groups[1].Value)
    $actual=[Convert]::ToBase64String([Security.Cryptography.SHA256]::HashData([IO.File]::ReadAllBytes($file.FullName)))
    if($file.LinkType -or $actual -cne $pin.Groups[2].Value){throw 'Dependency mismatch'}
}
$src=Join-Path $root 'ard/decoders/mvs.js'
$previous=(Resolve-Path "$PSScriptRoot/../offline-58/mvs-fast.mjs").Path
$opt=@('--permission',"--allow-fs-read=$root","--allow-fs-read=$PSScriptRoot","--allow-fs-read=$previous",
       '--no-addons','--disable-proto=throw','--disallow-code-generation-from-strings')
