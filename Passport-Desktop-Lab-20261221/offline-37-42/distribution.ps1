param([Parameter(Mandatory)][string]$Scratch,[string]$Node='node')
$ErrorActionPreference='Stop'
$dir=(Resolve-Path -LiteralPath $Scratch).Path
$data=& $Node "$PSScriptRoot/distribution.cjs" $dir
if($LASTEXITCODE){throw 'Audit failed'}
$result=($data -join '')|ConvertFrom-Json -AsHashtable
$archive=Join-Path $dir 'review.zip'
$dest=Join-Path $dir 'review-extracted'
[IO.Compression.ZipFile]::CreateFromDirectory("$dir/review-package",$archive)
[IO.Compression.ZipFile]::ExtractToDirectory($archive,$dest)
$files=@(Get-ChildItem -LiteralPath $dest -File -Recurse -Force)
if($files.Count -ne $result.review.count){throw 'Missing item'}
foreach($item in $files){
    $name=[IO.Path]::GetRelativePath($dest,$item.FullName).Replace('\','/')
    $expected=$result.review.manifest[$name]
    if(!$expected -or $expected.bytes -ne $item.Length -or $expected.sha256 -ne (Get-FileHash -LiteralPath $item.FullName).Hash){throw 'Package mismatch'}
}
$result.review.compressed=(Get-Item -LiteralPath $archive).Length
$result.review.roundTrip=$true
$result|ConvertTo-Json -Depth 9
