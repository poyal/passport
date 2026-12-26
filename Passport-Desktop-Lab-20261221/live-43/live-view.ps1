[DisplayProbe]::WholeDisplay=$true
[DisplayProbe]::ShowLive=[Action[DisplayProbe]]{
    param($live)
    $view=[System.Windows.Forms.Form]::new()
    $timer=[System.Windows.Forms.Timer]::new()
    $bitmap=[System.Drawing.Bitmap]::new(2560,1440,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $rect=[System.Drawing.Rectangle]::new(0,0,2560,1440)
    $script:shown=0
    $script:lastGeneration=0
    try{
        $view.Text='Passport Lab · Mac mini · 실시간 보기 전용 · Esc로 닫기'
        $view.KeyPreview=$true
        $view.Add_KeyDown({param($sender,$eventArgs)
            if($eventArgs.KeyCode -eq [System.Windows.Forms.Keys]::Escape){$sender.Close()}
        })
        $view.StartPosition='CenterScreen'
        $available=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
        $scale=[Math]::Min(1.0,[Math]::Min(($available.Width-48)/2560,($available.Height-90)/1440))
        $view.ClientSize=[System.Drawing.Size]::new([int](2560*$scale),[int](1440*$scale))
        $view.BackColor=[System.Drawing.Color]::Black
        # Paint the completed frame in one swap, without erasing the background first.
        $flags=[System.Reflection.BindingFlags]'Instance,NonPublic'
        $setStyle=[System.Windows.Forms.Control].GetMethod('SetStyle',$flags)
        $styles=[System.Windows.Forms.ControlStyles]'UserPaint,AllPaintingInWmPaint,OptimizedDoubleBuffer,Opaque,ResizeRedraw'
        $setStyle.Invoke($view,@($styles,$true))
        $view.Add_Paint({param($sender,$argsPaint)
            $canvas=$argsPaint.Graphics
            $canvas.CompositingMode=[System.Drawing.Drawing2D.CompositingMode]::SourceCopy
            $canvas.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::Bilinear
            $cw=$sender.ClientSize.Width
            $ch=$sender.ClientSize.Height
            $fit=[Math]::Min($cw/2560.0,$ch/1440.0)
            $dw=[int](2560*$fit)
            $dh=[int](1440*$fit)
            if($dw -le 0 -or $dh -le 0){return}
            if($dw -ne $cw -or $dh -ne $ch){$canvas.Clear([System.Drawing.Color]::Black)}
            $target=[System.Drawing.Rectangle]::new([int](($cw-$dw)/2),[int](($ch-$dh)/2),$dw,$dh)
            $canvas.DrawImage($bitmap,$target,$rect,[System.Drawing.GraphicsUnit]::Pixel)
            $live.Drawn()
        })
        $view.TopMost=$true
        $timer.Interval=if([DisplayProbe]::Adaptive){75}else{16}
        $paintLatest=[Action]{
            try{
                if($live.Finished){$timer.Stop();$view.Close();return}
                $generation=$live.Deltas+1
                if($script:lastGeneration -ne $generation){
                    $data=$bitmap.LockBits($rect,[System.Drawing.Imaging.ImageLockMode]::ReadWrite,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
                    try{
                        if($data.Stride -ne 10240){throw 'Stride'}
                        $changed=$live.CopyLatest($data.Scan0)
                    }finally{$bitmap.UnlockBits($data)}
                    if($changed){
                        $script:shown++
                        $view.Invalidate()
                        if([DisplayProbe]::Adaptive){$view.Update()}
                    }
                    $script:lastGeneration=$generation
                }
                $secs=[int][Math]::Ceiling($live.MillisLeft/1000.0)
                $caption=if([DisplayProbe]::Measuring){"Passport Lab · Mac mini · 지연 자동 측정 중 · 최대 $secs 초 · Esc로 중지"}else{"Passport Lab · Mac mini · 보기 전용 · 남은 시간 $secs 초 · 화면 변화 $($live.Deltas)회 · Esc로 닫기"}
                if([DisplayProbe]::Repeats){$caption="Passport Lab · Mac mini · 보기 전용 · $($live.Round)/$([DisplayProbe]::Repeats)회 · 최대 $secs 초 · Esc로 중지"}
                if($view.Text -ne $caption){$view.Text=$caption}
            }catch{$timer.Stop();$view.Close();Write-Host 'viewer=render-failed'}
        }
        $view.Add_Shown({
            Write-Host 'viewer=live'
            if([DisplayProbe]::Adaptive){
                $context=[System.Threading.SynchronizationContext]::Current
                if($context -is [System.Windows.Forms.WindowsFormsSynchronizationContext]){
                    $live.Subscribe($context,$paintLatest)
                }
                $paintLatest.Invoke()
            }
        })
        $timer.Add_Tick({$paintLatest.Invoke()})
        $timer.Start()
        [void]$view.ShowDialog()
        Write-Host "viewer=closed presented=$script:shown"
    }finally{
        if([DisplayProbe]::Adaptive){$live.Subscribe($null,$null)}
        $timer.Dispose();$view.Dispose();$bitmap.Dispose()
    }
}
try{
    if(![DisplayProbe]::Run($Address.ToString(),$VerifiedSha256,$Account,$true)){throw 'Live session stopped'}
}finally{[DisplayProbe]::ShowLive=$null}
