param([Parameter(Mandatory)][string]$DecoderRoot,[Parameter(Mandatory)][string]$Worker,
      [string]$Node='node',[ValidateRange(0,14400)][int]$SoakSeconds=0,[switch]$BulkCopy)
. "$PSScriptRoot/../offline-63/inputs.ps1"
. "$PSScriptRoot/../offline-63/pipe-source.ps1"
$ErrorActionPreference='Stop'
$code=('using System.IO.MemoryMappedFiles;using System.Threading;'+$code).Replace('class Trial63','class Native64')
$code+=$pipe+(Get-Content -Raw -LiteralPath "$PSScriptRoot/Bridge.cs")
$code+=(Get-Content -Raw -LiteralPath "$PSScriptRoot/Compare.cs")+'}'
Add-Type -TypeDefinition $code -CompilerOptions '/optimize+'
[Native64]::BulkCopy=$BulkCopy.IsPresent
$frames=& $Node @opt "$PSScriptRoot/../offline-63/pipe-input.mjs" $src
if($LASTEXITCODE -or $frames.Count -ne 12){throw 'Synthetic input missing'}
[Native64]::Run($Node,(Resolve-Path "$PSScriptRoot/../mvs-worker.mjs").Path,$root,$frames,(Get-Item -LiteralPath $Worker).FullName,$SoakSeconds)
