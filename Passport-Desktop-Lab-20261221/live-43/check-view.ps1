# Local drawing check with a solid synthetic image. No credentials or sockets.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
public class DisplayProbe {
    public void Drawn(){}
    public static bool WholeDisplay;
    public static bool Adaptive;
    public static System.Action<DisplayProbe> ShowLive;
    public static bool Run(string a,string b,string c,bool d){ShowLive(new DisplayProbe());return true;}
}
'@
$Address=[ipaddress]::Loopback
$source=Get-Content -Raw "$PSScriptRoot/live-view.ps1"
if(!$source.Contains('[void]$view.ShowDialog()')){throw 'Viewer code changed'}
$source=$source.Replace('$timer.Start()','').Replace('[void]$view.ShowDialog()',@'
        $canvas=[System.Drawing.Graphics]::FromImage($bitmap)
        try{$canvas.Clear([System.Drawing.Color]::MediumSeaGreen)}finally{$canvas.Dispose()}
        $style=[System.Windows.Forms.Control].GetMethod('GetStyle',$flags)
        if(!$style.Invoke($view,@($styles))){throw 'Buffering is disabled'}
        foreach($w in 640,960,701){
            $view.ClientSize=[System.Drawing.Size]::new($w,540)
            $out=[System.Drawing.Bitmap]::new($view.Width,$view.Height)
            try{
                $view.DrawToBitmap($out,[System.Drawing.Rectangle]::new(0,0,$out.Width,$out.Height))
                if($out.GetPixel([int]($out.Width/2),[int]($out.Height/2)).ToArgb() -ne [System.Drawing.Color]::MediumSeaGreen.ToArgb()){throw 'Wrong center'}
                if($w -lt 900 -and $out.GetPixel([int]($out.Width/2),$out.Height-35).ToArgb() -ne [System.Drawing.Color]::Black.ToArgb()){throw 'Aspect ratio'}
            }finally{$out.Dispose()}
        }
        Write-Host 'offscreen=3 buffering=verified'
'@)
. ([scriptblock]::Create($source))
