param([Parameter(Mandatory)][string]$DecoderRoot,[string]$Node='node')
. "$PSScriptRoot/inputs.ps1"
. "$PSScriptRoot/pipe-source.ps1"
$code+=$pipe+(Get-Content -Raw -LiteralPath "$PSScriptRoot/Pipe.cs")+'}'
Add-Type -TypeDefinition $code -CompilerOptions '/optimize+'
$inputFrames=& $Node @opt "$PSScriptRoot/pipe-input.mjs" $src
if($LASTEXITCODE -or $inputFrames.Count -ne 12){throw 'Fixture generation failed'}
[Trial63]::Run($Node,(Resolve-Path "$PSScriptRoot/../mvs-worker.mjs").Path,$root,$inputFrames)
