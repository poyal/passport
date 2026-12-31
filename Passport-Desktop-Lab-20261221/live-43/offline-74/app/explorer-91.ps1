#requires -Version 7.4
# Opt-in integration test. Use the namespace of a new Explorer window, not
# simulated keystrokes, screen coordinates, or a foreground user selection.
param([Parameter(Mandatory)][ValidateSet('state','copy','paste','clear','seed','inText','outText','inFiles','outFiles')]$Operation,
      [Parameter(Mandatory)][ValidatePattern('^control-[A-Za-z0-9_-]{6}$')][string]$Sample,
      [uint32]$Sequence=0,
      [ValidateSet('Mac','PC')][string]$Side='Mac')
$ErrorActionPreference='Stop'
$stage='mode'
try {
    if(!$IsWindows -or $PWD.Path -cnotmatch '[\\/]build[\\/]toolchains[\\/]tabs68-([a-f0-9]{8})$' -or
       $env:PASSPORT_LAB_SHELL_PROBE -cnotmatch '^[0-9a-f]{32}$' -or $env:PASSPORT_LAB_CONTROL_PROBE -or
       [Threading.Thread]::CurrentThread.GetApartmentState() -ne 'STA' -or ![Console]::IsOutputRedirected){
        throw 'mode'
    }
    $root=Join-Path $PWD $Sample
    $source=Join-Path $root 'explorer'
    $destination=Join-Path $root 'pasted'
    $received=Join-Path $root 'received'
    foreach($dir in @($PWD.Path,$root,$source,$destination,$received)){
        $check=Get-Item -Force -LiteralPath $dir
        if(!$check.PSIsContainer -or $check.LinkType -or ($check.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'folder'}
    }
    foreach($path in @((Join-Path $PWD '.manual-owner'),(Join-Path $root '.owner'))){
        $marker=Get-Item -Force -LiteralPath $path
        if($marker.LinkType -or $marker.Length -ne 32 -or [IO.File]::ReadAllText($path) -cnotmatch '^[0-9a-f]{32}$'){throw 'scope'}
    }
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TrialBoard {
    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] public static extern int CountClipboardFormats();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr handle);
}
'@
    function Assert-TrialRevision {
        $desktop=[TrialBoard]::OpenInputDesktop(0,$false,1)
        if($desktop -eq [intptr]::Zero){throw 'inactive'}
        $null=[TrialBoard]::CloseDesktop($desktop)
        if(!$Sequence -or $Sequence -ne [TrialBoard]::GetClipboardSequenceNumber()){throw 'changed'}
    }
    function Get-TrialPaths([string]$dir,[string]$prefix) {
        $number=if($prefix -ceq 'PC'){1}else{2}
        foreach($suffix in @(" 한글 ($number).txt"," zero.bin"," 여러 바이트.bin")){
            $p=Join-Path $dir ($prefix+$suffix)
            $entry=Get-Item -Force -LiteralPath $p
            if($entry.PSIsContainer -or $entry.LinkType -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)){
                throw 'entry'
            }
            $p
        }
    }
    function Assert-TrialFiles([string]$dir,[string]$prefix) {
        $expected=@(Get-TrialPaths $dir $prefix)
        $paths=@([Windows.Forms.Clipboard]::GetFileDropList())
        if($paths.Count -ne 3 -or @($expected|Where-Object {$_ -cnotin $paths}).Count){throw 'mismatch'}
    }
    $stage=$Operation
    $ownedWindow=$false
    $closed=$false
    if($Operation -ceq 'state'){
        if($Sequence){Assert-TrialRevision}
    }elseif($Operation -ceq 'clear'){
        Assert-TrialRevision
        [Windows.Forms.Clipboard]::Clear()
    }elseif($Operation -ceq 'seed'){
        Assert-TrialRevision
        [Windows.Forms.Clipboard]::SetText("Windows → Mac 한글 English 🌏`n둘째 줄`t0123")
    }elseif($Operation -cin @('inText','outText')){
        $test=if($Operation -ceq 'inText'){"Windows → Mac 한글 English 🌏`n둘째 줄`t0123"}else{"Mac → Windows 복사 Passport 🚀`n입력 확인`t789"}
        if(![Windows.Forms.Clipboard]::ContainsText() -or [Windows.Forms.Clipboard]::GetText() -cne $test){throw 'text'}
    }elseif($Operation -ceq 'inFiles'){Assert-TrialFiles $source 'PC'}
    elseif($Operation -ceq 'outFiles'){Assert-TrialFiles $received $Side}
    else{
        Assert-TrialRevision
        $copy=($Operation -ceq 'copy')
        $folder=if($copy){$source}else{$destination}
        if($copy){
            $null=Get-TrialPaths $source 'PC'
            if(@(Get-ChildItem -LiteralPath $folder -Force).Count -ne 3){throw 'source'}
        }else{
            Assert-TrialFiles $received $Side
            if(@(Get-ChildItem -LiteralPath $folder -Force).Count){throw 'destination'}
        }
        $stage='newView'
        $shell=New-Object -ComObject Shell.Application
        $existing=@($shell.Windows()|ForEach-Object {$_.HWND})
        $shell.Explore($folder)
        $view=$null
        for($i=0;$i -lt 70;$i++){
            Start-Sleep -Milliseconds 80
            $fresh=@($shell.Windows()|Where-Object {$_.HWND -notin $existing -and $_.Document.Folder.Self.Path -ceq $folder})
            if($fresh.Count -eq 1){$view=$fresh[0];break}
        }
        if(!$view){throw 'new shell window'}
        $hwnd=$view.HWND
        $ownedWindow=$true
        try {
            $stage='scope'
            $dir=$view.Document.Folder
            if(!$hwnd -or $dir.Self.Path -cne $folder -or [IO.Path]::GetFileName($view.FullName) -ine 'explorer.exe'){
                throw 'view'
            }
            $stage='revision'
            Assert-TrialRevision
            if($copy){
                $stage='copyVerb'
                $items=$dir.Items()
                if($items.Count -ne 3){throw 'items'}
                $items.InvokeVerbEx('copy')
                for($i=0;$i -lt 60 -and [TrialBoard]::GetClipboardSequenceNumber() -eq $Sequence;$i++){
                    Start-Sleep -Milliseconds 80
                }
                if([TrialBoard]::GetClipboardSequenceNumber() -eq $Sequence){throw 'unchanged'}
                $stage='copyData'
                Assert-TrialFiles $source 'PC'
            }else{
                $stage='pasteVerb'
                $dir.Self.InvokeVerb('paste')
                for($i=0;$i -lt 90 -and @(Get-ChildItem -LiteralPath $folder -File).Count -lt 3;$i++){
                    Start-Sleep -Milliseconds 80
                }
                $stage='pasteData'
                $null=Get-TrialPaths $folder $Side
                foreach($name in Get-ChildItem -LiteralPath $folder -File){
                    $origin=Join-Path $received $name.Name
                    if((Get-FileHash -LiteralPath $origin -Algorithm SHA256).Hash -cne
                       (Get-FileHash -LiteralPath $name.FullName -Algorithm SHA256).Hash){throw 'bytes'}
                }
            }
        } finally {
            if($view.Document.Folder.Self.Path -ceq $folder -and @($shell.Windows()|Where-Object HWND -eq $hwnd).Count -eq 1){
                $view.Quit()
            }
            for($i=0;$i -lt 45;$i++){
                Start-Sleep -Milliseconds 80
                if(!@($shell.Windows()|Where-Object HWND -eq $hwnd).Count){$closed=$true;break}
            }
        }
        $stage='closed'
        if(!$closed){throw 'view'}
    }
    $result=@{ok=$true;operation=$Operation;sequence=[TrialBoard]::GetClipboardSequenceNumber()
              empty=([TrialBoard]::CountClipboardFormats() -eq 0);window=$ownedWindow;closed=$closed}
    [Console]::Write(($result|ConvertTo-Json -Compress))
} catch {
    [Console]::Write((@{ok=$false;stage=$stage;line=$_.InvocationInfo.ScriptLineNumber}|ConvertTo-Json -Compress))
    exit 2
}
