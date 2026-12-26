# Run from a fresh pwsh process. Only Prepare writes builds. Results stay in Scratch.
param(
  [Parameter(Mandatory)][ValidateSet('Prepare','Protocol','Video','Load','Connected')][string]$Stage,
  [Parameter(Mandatory)][string]$Scratch,
  [string]$Node='node',
  [ValidateRange(64,7200)][int]$Seconds=7200
)
$ErrorActionPreference='Stop'
$dir=(Resolve-Path -LiteralPath $Scratch).Path
if((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Scratch must be a normal directory'}
if($dir -eq $PSScriptRoot){throw 'Supply a dedicated directory'}
$env:TMP=$env:TEMP=$dir
$env:NODE_COMPILE_CACHE=Join-Path $dir 'node-cache'
function Invoke-Measurement([string]$Name,[string]$Output,[string[]]$Options){
    if(Test-Path -LiteralPath "$dir/$Output.json"){throw "Result already exists $Output"}
    $data=& $Node "$PSScriptRoot/$Name.cjs" @Options
    if($LASTEXITCODE){throw "$Name failed"}
    $data | ConvertFrom-Json | ConvertTo-Json -Depth 16 | Set-Content -LiteralPath "$dir/$Output.json" -Encoding utf8
}
Push-Location -LiteralPath $PSScriptRoot
try{
    switch($Stage){
      'Prepare' {
         $permitted=@('freerdp-3.35.0.tar.xz','novnc.tgz')+@((Get-Content -Raw ../offline-27-36/dependencies.json|ConvertFrom-Json)|ForEach-Object {[IO.Path]::GetFileName($_.basename)})
         foreach($file in Get-ChildItem -LiteralPath $dir -Force){
            if($file.PSIsContainer -or $file.Attributes -band [IO.FileAttributes]::ReparsePoint -or $file.Name -notin $permitted){throw 'Use a new directory with only pinned archives'}
         }
         & ./sources.ps1 -Scratch $dir
         & ../offline-27-36/deps.ps1 -Scratch $dir -Node $Node
         & ../offline-27-36/native.ps1 -Scratch $dir
         & ../offline-27-36/package.ps1 -Scratch $dir -Node $Node | Set-Content -LiteralPath "$dir/bundle.json" -Encoding utf8
         & ../offline-27-36/smoke.ps1 -Scratch $dir -Manifest "$dir/bundle.json"
         & ./certificates.ps1 -Scratch $dir
         & ./build.ps1 -Scratch $dir
         & ./diagnostic.ps1 -Scratch $dir -Node $Node
         & ./distribution.ps1 -Scratch $dir -Node $Node | Set-Content -LiteralPath "$dir/distribution.json" -Encoding utf8
         & ../offline-24-26/gate.ps1 -Scratch $dir | Set-Content -LiteralPath "$dir/gate.json" -Encoding utf8
      }
      'Protocol' {
         Invoke-Measurement 'wire' 'wire'
         Invoke-Measurement 'loss' 'loss'
         Invoke-Measurement 'isolate' 'isolation'
         $env:TMP=$env:TEMP=Join-Path $dir 'gdi'
         Invoke-Measurement 'wire' 'gdi'
      }
      'Video' {
         Invoke-Measurement 'video' 'video' @('6','all')
         Invoke-Measurement 'video' 'switches' @('18','rotate')
         Invoke-Measurement 'video' 'sustained' @('60','sustain')
      }
      'Load' {
         & $Node ./endurance.cjs $Seconds $dir
         if($LASTEXITCODE){throw 'Load failed'}
      }
      'Connected' {
         $env:TMP=$env:TEMP=Join-Path $dir 'gdi'
         & $Node ./connected.cjs $Seconds
         if($LASTEXITCODE){throw 'Connected failed'}
      }
    }
}finally{Pop-Location}
