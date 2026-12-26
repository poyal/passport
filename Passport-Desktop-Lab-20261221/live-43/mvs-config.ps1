# Pinned, throw-away dependency directory supplied by the operator.
# https://github.com/peetinc/noVNC-ARD/tree/d699293635083c9e0c30c8f9480993865653772a/ard/decoders
if($NativeWorker){
    $worker=Get-Item -LiteralPath $NativeWorker -Force
    if($worker.LinkType -or $worker.Name -cne 'worker.exe' -or !$worker.FullName.StartsWith($PSScriptRoot+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Use a local lab build'}
    [DisplayProbe]::NativeWorker=$worker.FullName
    [DisplayProbe]::MvsTrial=$true
}else{
$DecoderRoot=(Get-Item -LiteralPath $DecoderRoot -Force).FullName
$DecoderNode=(Get-Item -LiteralPath $DecoderNode -Force).FullName
$expected=@{
    'package.json'='icR9t4UficrsctpPIV68Ic8eKUru87RdJYNWLYRqsDU='
    'ard/decoders/mvs-bitstream.js'='t/vKY2whlKpPySqcqce/NftsK+MqAnGNDSMVlFAtxMc='
    'ard/decoders/mvs-huffman.js'='1CsW3VO6ESq1U8M1NfISUCbHEuAsNsCpKP87+NmMJHs='
    'ard/decoders/mvs-idct.js'='tctQvbWUwBmS9AbaIPqtU9X4dRGIyLpe7rMz1qXo9Js='
    'ard/decoders/mvs-rice.js'='CLEflxU2EaIasO1qcBr6EqgSaJexEOXY6nLFPXCJHIU='
    'ard/decoders/mvs-tables.js'='++aINjRNQ/WHJ0F2/XaRUq34CQh3L07BI/19FuE/HLI='
    'ard/decoders/mvs.js'='Gmo5e5stSoHCUcjgdXxFlOhS5x/UVlqqR8M6xPS6k2A='
    'noVNC/core/util/logging.js'='75yo/FoW6hg8QREpnQRrcZ016zIs5FWwzQv1RBpP2Ks='
}
foreach($item in $expected.GetEnumerator()){
    $f=Get-Item -LiteralPath (Join-Path $DecoderRoot $item.Key) -Force
    if($f.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)){throw 'Unexpected decoder link'}
    $sig=[Convert]::ToBase64String([Security.Cryptography.SHA256]::HashData([IO.File]::ReadAllBytes($f.FullName)))
    if($item.Value -cne $sig){throw "Decoder changed $($item.Key)"}
}
[DisplayProbe]::MvsTrial=$true
[DisplayProbe]::DecoderHost=$DecoderNode
[DisplayProbe]::DecoderRoot=$DecoderRoot
[DisplayProbe]::DecoderScript=Join-Path $PSScriptRoot 'mvs-worker.mjs'
}
$bitmap=[Drawing.Bitmap]::new(320,24)
$graphics=[Drawing.Graphics]::FromImage($bitmap)
$font=[Drawing.Font]::new('Malgun Gothic',14,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
try {
    if($font.Name -notin 'Malgun Gothic','맑은 고딕'){throw 'Expected Korean test font'}
    $graphics.Clear([Drawing.Color]::Black)
    $graphics.TextRenderingHint=[Drawing.Text.TextRenderingHint]::SingleBitPerPixelGridFit
    $graphics.DrawString('한글 원격 화면 글씨',$font,[Drawing.Brushes]::White,12,1)
    $graphics.DrawString('0123456789 Il1 []{}',$font,[Drawing.Brushes]::White,164,1)
    $graphics.FillRectangle([Drawing.Brushes]::White,0,0,7,7)
    $graphics.FillRectangle([Drawing.Brushes]::White,313,17,7,7)
    $pattern=[byte[]]::new(320*24)
    $ko=0;$en=0
    for($j=0;$j -lt 24;$j++){
        for($i=0;$i -lt 320;$i++){
            if($bitmap.GetPixel($i,$j).R -ge 128){
                $pattern[$j*320+$i]=255
                if($i -ge 8 -and $i -lt 160){$ko++}
                if($i -ge 160 -and $i -lt 312){$en++}
            }
        }
    }
    if($ko -lt 100 -or $en -lt 100){throw 'Insufficient glyph pixels'}
    [DisplayProbe]::TextPattern=$pattern
    Write-Host "glyphPixels=7296 koreanInk=$ko asciiInk=$en"
}finally{$font.Dispose();$graphics.Dispose();$bitmap.Dispose()}
