# Return one byte array to the local chart launcher. No input or screen reads.
$ErrorActionPreference='Stop'
if(!$IsWindows){throw 'Windows chart font required'}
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
    Write-Verbose "glyphPixels=7296 koreanInk=$ko asciiInk=$en"
    return ,$pattern
}finally{$font.Dispose();$graphics.Dispose();$bitmap.Dispose()}
