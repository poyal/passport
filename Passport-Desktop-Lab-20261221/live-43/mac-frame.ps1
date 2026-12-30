# One local, interactive, pinned login. No stored password, screenshot file, clipboard or remote input.
param([ipaddress]$Address,[string]$VerifiedSha256,[string]$Account,[ValidateSet('Tile','Region','SingleDisplay','Live')][string]$Scope='Tile',[switch]$CompileOnly,[switch]$Measure,[switch]$Compare,[switch]$IdleTrial,[switch]$Repair,[switch]$Settle,[switch]$Wide,[switch]$ConsolePrompt,[switch]$Adaptive,[switch]$Track,[switch]$Rgb565,[switch]$Paired,[switch]$Focused,[switch]$Transition,[ValidateSet(0,1,4,8)][int]$Repeat=0,[switch]$Recovery,[switch]$PushCompare,[switch]$MvsCompare,[switch]$MvsPaced,[switch]$MatchedPush,[switch]$ComparePipeline,[switch]$FourWay,[switch]$MeasureQueue,[switch]$MeasureStages,[switch]$FastPixels,[switch]$FastMvs,[switch]$ReadAhead,[switch]$RepairBands,[string]$NativeWorker,[switch]$BulkCopy,[switch]$SparseMvs,[string]$DecoderRoot,[string]$DecoderNode,[switch]$DecoderCheck,[ValidateRange(0,3600)][int]$SoakSeconds=0)
if($Repeat -eq 1 -and (!$NativeWorker -or !$MvsPaced -or !$BulkCopy -or !$MvsCompare -or (!$MeasureStages -and !$DecoderCheck))){
    throw 'Single chart requires the native push viewer, bulk copy and stage timing'
}
if($SparseMvs -and (!$MvsPaced -or $NativeWorker -or $FastMvs -or !$FastPixels)){throw 'Sparse comparison requires paced MVS and fast pixel conversion only'}
if($BulkCopy -and !$NativeWorker){throw 'Bulk transfer requires the native engine'}
if($NativeWorker -and (($ComparePipeline.IsPresent -eq $MvsPaced.IsPresent) -or !$ReadAhead -or !$FastPixels -or !$MeasureQueue -or $FourWay -or $FastMvs -or $DecoderRoot -or $DecoderNode)){throw 'Native trial requires one pipeline or paced comparison without JS options'}
if($FourWay -and (!$ComparePipeline -or (!$DecoderCheck -and !$MeasureStages))){throw 'Four-way comparison requires -ComparePipeline and stage measurements'}
if($MeasureStages -and ($Scope -ne 'Live' -or !$MeasureQueue -or $DecoderCheck)){throw 'Use -MeasureStages with -Scope Live -MeasureQueue during a push comparison'}
if($ComparePipeline -and (!$MatchedPush -or !$ReadAhead -or (!$FastMvs -and !$NativeWorker) -or !$MeasureQueue -or $RepairBands -or $SoakSeconds)){throw 'Pipeline comparison needs matched push, reader, selected decoder and queue observation alone'}
if($RepairBands -and !$MatchedPush){throw 'Strip recovery is limited to the Zlib phase of -MatchedPush'}
if($SoakSeconds -and (!$DecoderCheck -or !$ReadAhead -or !$FastMvs -or $SoakSeconds -lt 5)){throw 'Use soak with offline decoder check, read-ahead and fast MVS'}
if(($FastMvs -or $ReadAhead) -and !$MvsCompare){throw 'Decoder and reader experiments require -MvsCompare'}
if($MeasureQueue -and !$PushCompare -and !$MvsCompare){throw 'Queue observation requires a push comparison'}
if($MatchedPush -and (!$MvsCompare -or $MvsPaced -or !$FastPixels)){throw 'Matched push needs -MvsCompare -FastPixels without -MvsPaced'}
if($FastPixels -and $Scope -ne 'Live'){throw 'Fast pixel conversion needs Live scope'}
if($MvsPaced -and !$MvsCompare){throw 'Paced comparison requires -MvsCompare'}
if($MvsCompare){
    if($PushCompare){throw 'Choose one comparison'}
    $PushCompare=$true
}
if($DecoderCheck -and !$MvsCompare){throw 'Decoder check requires -MvsCompare'}
if($PushCompare){
    if($Repeat -notin 1,4 -or $Recovery){throw 'Use four cycles or a single native chart'}
    $Recovery=$true
}
if($Recovery -and !$Repeat){throw 'Recovery comparison requires -Repeat'}
if($Repeat){$Transition=$true}
if($Transition){$Focused=$true}
if($Focused){$Paired=$true}
if($Paired){$Compare=$true;$Track=$true;$Rgb565=$true}
if($Track){$Adaptive=$true}
if($Rgb565 -and !$Adaptive){throw 'RGB565 needs the adaptive viewer'}
if($Adaptive -and ($Scope -ne 'Live' -or $Repair -or $Settle -or $Wide -or $IdleTrial)){throw 'Choose one live update mode'}
if($Adaptive){$Repair=$true}
if($Wide -and $Settle){throw 'Choose one refresh variant'}
if($Wide){$Repair=$true}
if($Settle){$Repair=$true}
if($Repair -and ($IdleTrial -or $Scope -ne 'Live')){throw 'Choose either adaptive refresh or the diagnostic comparison'}
if($IdleTrial){$Compare=$true}
if($Compare){$Measure=$true}
if($Measure -and $Scope -ne 'Live'){throw 'Timing requires Live scope'}
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$src=& "$PSScriptRoot/../offline-19-23/guarded.ps1"
$a=$src.IndexOf('    byte[] pending=')
$b=$src.IndexOf('    static readonly UTF8Encoding ExactUtf8',$a)
if($a -lt 0 -or $b -le $a){throw 'Missing frame handler'}
$src=$src.Remove($a,$b-$a).Insert($a,(Get-Content -Raw "$PSScriptRoot/../offline-27-36/Framebuffer.cs"))
$src="using System.Collections.Generic;"+[Environment]::NewLine+$src
$insert=Get-Content -Raw "$PSScriptRoot/Frame43.cs"
$src=$src.Insert($src.IndexOf('    public void Dispose()'),$insert+[Environment]::NewLine)
if(!$src.Contains('p.Secure();p.ConfirmStream();p.TinyUpdate();')){throw 'Missing entry'}
if($Scope -eq 'Live'){
    . "$PSScriptRoot/live-source.ps1"
    $src=Add-LiveSource $src
    if($CompileOnly){
        if($env:PASSPORT_LAB_WINDOW_TRIAL -eq '1' -and $env:PASSPORT_LAB_SOURCE -eq 'apple-preview'){
            # Make the Windows prompt modal to the visible trial app only.
            $owner=[long]$env:PASSPORT_LAB_PROMPT_OWNER
            if($owner -lt 1 -or $owner -gt [uint32]::MaxValue -or !$src.Contains('new Prompt{size=Marshal.SizeOf<Prompt>()')){throw 'Missing trial prompt owner'}
            $src=$src.Replace('new Prompt{size=Marshal.SizeOf<Prompt>()',"new Prompt{parent=new IntPtr(${owner}L),size=Marshal.SizeOf<Prompt>()")
        }
        # The tab helper reserves stdout for pixels. Emit fixed event names
        # only. Never forward a raw helper line, account or exception.
        $note='static void Note(string line) { Console.WriteLine(line); Console.Out.Flush(); }'
        if(!$src.Contains($note)){throw 'Missing lab progress entry'}
        $src=$src.Replace($note,@'
static void Note(string line) {
    if(!TabOutput){Console.WriteLine(line);Console.Out.Flush();return;}
    string stage=line switch {
        "prompt=local"=>"prompt",
        "credentialSubmission=1"=>"submitted",
        "login=accepted"=>"accepted",
        "console=shared"=>"shared",
        "stop=cancelled"=>"cancelled",
        _ when line.StartsWith("stop=login_rejected_",StringComparison.Ordinal)=>"rejected",
        _ when line.StartsWith("stop=",StringComparison.Ordinal)=>"stopped",
        _=>null
    };
    if(stage!=null)Console.Error.WriteLine("sessionStage "+stage);
}
'@)
    }
    $src=$src.Replace('p.Secure();p.ConfirmStream();p.TinyUpdate();','p.Secure();p.StreamLive();')
}else{
    $src=$src.Replace('p.Secure();p.ConfirmStream();p.TinyUpdate();','p.Secure();p.PreviewOnce();')
}
$message=switch($Scope){
    'Tile'{'8×8 암호화 수신만 검사합니다'}
    'Region'{'왼쪽 위 2560×1440 한 영역만 표시합니다'}
    'SingleDisplay'{'모니터 1대의 전체 화면을 2560×1440 한 장으로 표시합니다'}
    'Live'{
        if($Measure){'Mac mini에 자동 종료 시험 창을 띄워 화면 전송 지연을 측정합니다'}
        elseif($CompileOnly -and $env:PASSPORT_LAB_INPUT -ceq '1'){'Mac mini 제어 · 키보드와 마우스 · 복사 및 파일 전송'}
        elseif($CompileOnly -and $env:PASSPORT_LAB_SOAK -ceq 'live120'){'보기 전용 · 모니터 1대 · 최대 2시간'}
        elseif($CompileOnly -and $env:PASSPORT_LAB_SOAK -ceq 'live15'){'보기 전용 · 모니터 1대 · 최대 15분'}
        else{'모니터 한 대의 전체 화면을 60초 동안 보기 전용으로 표시합니다'}
    }
}
$src=$src.Replace('화면 암호화 확인',$message)
if($ConsolePrompt){
    if($Scope -ne 'Live' -or !$Measure){throw 'Console input is for the local timing test only'}
    $begin=$src.IndexOf('    static byte[] Credentials(')
    $end=$src.IndexOf('    void Authenticate(',$begin)
    if($begin -lt 0 -or $end -le $begin){throw 'Credential entry missing'}
    $src=$src.Remove($begin,$end-$begin).Insert($begin,@'
    static byte[] Credentials(string host,string user){
        Require(!Console.IsInputRedirected && user.Length>=1 && user.Length<64,"local_terminal");
        Span<char> input=stackalloc char[128];
        int size=0;
        try{
            Note("console=ready_noecho");
            var deadline=Stopwatch.StartNew();
            for(;;){
                Require(deadline.ElapsedMilliseconds<60000,"prompt_expired");
                if(!Console.KeyAvailable){System.Threading.Thread.Sleep(20);continue;}
                var key=Console.ReadKey(true);
                if(key.Key==ConsoleKey.Escape)throw new InvalidDataException("cancelled");
                if(key.Key==ConsoleKey.Enter)break;
                if(key.Key==ConsoleKey.Backspace){if(size>0)input[--size]='\0';continue;}
                Require(!char.IsControl(key.KeyChar)&&size<input.Length,"credential_size");
                input[size++]=key.KeyChar;
            }
            Require(size>0,"credential_size");
            return Pack(user.AsSpan(),input.Slice(0,size));
        }finally{input.Clear();}
    }
'@)
}
Add-Type -TypeDefinition $src -CompilerOptions '/optimize+'
if($CompileOnly){return}
if($MeasureStages){[DisplayProbe]::MeasureStages=$true}
if($Scope -eq 'Live'){[DisplayProbe]::FastPixels=$FastPixels.IsPresent}
if($MvsCompare){
    . "$PSScriptRoot/mvs-config.ps1"
    [DisplayProbe]::BulkCopy=$BulkCopy.IsPresent
    [DisplayProbe]::SparseMvs=$SparseMvs.IsPresent
    [DisplayProbe]::FastMvs=$FastMvs.IsPresent
    [DisplayProbe]::BufferedReader=$ReadAhead.IsPresent
    [DisplayProbe]::RepairBands=$RepairBands.IsPresent
    [DisplayProbe]::PaceTrial=$MvsPaced.IsPresent
    [DisplayProbe]::MatchedPush=$MatchedPush.IsPresent
    [DisplayProbe]::ComparePipeline=$ComparePipeline.IsPresent
    [DisplayProbe]::FourWay=$FourWay.IsPresent
    [DisplayProbe]::MeasureQueue=$MeasureQueue.IsPresent
    if($MatchedPush){Write-Host "matchedPush=1 avx2=$([System.Runtime.Intrinsics.X86.Avx2]::IsSupported)"}
    if($DecoderCheck){
        if($NativeWorker -or $SparseMvs){[DisplayProbe]::CheckNative()}
        elseif($SoakSeconds){[DisplayProbe]::CheckLongMvs($SoakSeconds)}else{[DisplayProbe]::CheckDecoder()}
        return
    }
}
if(!$Address -or $VerifiedSha256 -notmatch '^[a-fA-F0-9]{64}$' -or !$Account){throw 'Verified target required'}
if($Scope -eq 'Live'){
    [DisplayProbe]::Repair=$Repair.IsPresent
    [DisplayProbe]::Adaptive=$Adaptive.IsPresent
    [DisplayProbe]::Track=$Track.IsPresent
    [DisplayProbe]::Rgb565=$Rgb565.IsPresent
    [DisplayProbe]::Settle=$Settle.IsPresent
    [DisplayProbe]::Wide=$Wide.IsPresent
    if($Measure){
        if($Adaptive){
            $display=& "$PSScriptRoot/check-mac.ps1"
            Write-Host "macLogical=$($display.Width)x$($display.Height) backing=$($display.PixelWidth)x$($display.PixelHeight) scale=$($display.Scale)"
            if($display.Width -ne 2560 -or $display.Height -ne 1440 -or $display.Scale -ne 2){throw 'Test marker layout does not match this display'}
        }
        [DisplayProbe]::Stimulus=Get-Content -LiteralPath "$PSScriptRoot/stimulus.py" -Raw -Encoding utf8
        if($Paired){
            [DisplayProbe]::Paired=$true
            [DisplayProbe]::Focused=$Focused.IsPresent
            [DisplayProbe]::Transition=$Transition.IsPresent
            [DisplayProbe]::Repeats=$Repeat
            [DisplayProbe]::Recovery=$Recovery.IsPresent
            [DisplayProbe]::PushCompare=$PushCompare.IsPresent
            [DisplayProbe]::MeasureQueue=$MeasureQueue.IsPresent
            $sampler=Get-Content -LiteralPath "$PSScriptRoot/window-sample.py" -Raw -Encoding utf8
            [DisplayProbe]::Stimulus=[DisplayProbe]::Stimulus.Replace('paired = False','paired = True').Replace('# INSERT_OWN_WINDOW_SAMPLER',$sampler)
        }
        if($Compare){
            [DisplayProbe]::Compare=$true
            [DisplayProbe]::Stimulus=[DisplayProbe]::Stimulus.Replace('compare = False','compare = True')
            if($IdleTrial){
                [DisplayProbe]::IdleTrial=$true
                [DisplayProbe]::Stimulus=[DisplayProbe]::Stimulus.Replace('idle_trial = False','idle_trial = True')
            }
        }
        [DisplayProbe]::SshClient=Join-Path $env:SystemRoot 'System32/OpenSSH/ssh.exe'
        if($MvsCompare){
            $chart=Get-Content -Raw -LiteralPath "$PSScriptRoot/text-chart.py" -Encoding utf8
            $chart=$chart.Replace('MASK64',[Convert]::ToBase64String([DisplayProbe]::TextPattern))
            $step='    mark(0)'
            if(![DisplayProbe]::Stimulus.Contains($step)){throw 'Missing chart location'}
            [DisplayProbe]::Stimulus=[DisplayProbe]::Stimulus.Replace($step,$chart+[Environment]::NewLine+$step)
        }
    }
    . "$PSScriptRoot/live-view.ps1"
    return
}
$script:bitmap=$null
[DisplayProbe]::WholeDisplay=$Scope -eq 'SingleDisplay'
if($Scope -eq 'Tile'){
   [void][DisplayProbe]::Run($Address.ToString(),$VerifiedSha256,$Account,$true)
   return
}
[DisplayProbe]::Preview=[Action[int,int,byte[]]]{
   param($w,$h,$rgba)
   if($w -gt 2560 -or $h -gt 1440){throw 'Unexpected logical size'}
   Write-Host "localImage=${w}x${h}"
   $script:bitmap=[System.Drawing.Bitmap]::new($w,$h,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
   $rect=[System.Drawing.Rectangle]::new(0,0,$w,$h)
   $data=$script:bitmap.LockBits($rect,[System.Drawing.Imaging.ImageLockMode]::WriteOnly,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
   try{
     if($data.Stride -ne 4*$w){throw 'Stride'}
     [System.Runtime.InteropServices.Marshal]::Copy($rgba,0,$data.Scan0,$rgba.Length)
   }finally{$script:bitmap.UnlockBits($data)}
}
try{
    if(![DisplayProbe]::Run($Address.ToString(),$VerifiedSha256,$Account,$true)){return}
    if(!$script:bitmap){throw 'No image'}
    $view=[System.Windows.Forms.Form]::new()
    $timer=[System.Windows.Forms.Timer]::new()
    try{
       $view.Text='Passport Lab · Mac mini · 화면 한 장 · Esc로 닫기 · 3분 후 자동 종료'
       $view.KeyPreview=$true
       $view.Add_KeyDown({param($sender,$eventArgs)
           if($eventArgs.KeyCode -eq [System.Windows.Forms.Keys]::Escape){$sender.Close()}
       })
       $view.StartPosition='CenterScreen'
       $available=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
       $scale=[Math]::Min(1.0,[Math]::Min(($available.Width-48)/$script:bitmap.Width,($available.Height-90)/$script:bitmap.Height))
       $view.ClientSize=[System.Drawing.Size]::new([int]($script:bitmap.Width*$scale),[int]($script:bitmap.Height*$scale))
       $view.BackColor=[System.Drawing.Color]::Black
       $view.BackgroundImageLayout='Zoom'
       $view.BackgroundImage=$script:bitmap
       $view.TopMost=$true
       $view.Add_Shown({Write-Host 'viewer=shown'})
       $timer.Interval=180000
       $timer.Add_Tick({$view.Close()})
       $timer.Start()
       [void]$view.ShowDialog()
       Write-Host 'viewer=closed'
    }finally{$timer.Dispose();$view.Dispose()}
}finally{
   [DisplayProbe]::Preview=$null
   if($script:bitmap){$script:bitmap.Dispose()}
}

