#requires -Version 7.4
# Developer-only check in a newly built test app. Never enumerate other
# windows, read a user name/password control or generate keyboard input.
param([Parameter(Mandatory)][long]$Owner,[Parameter(Mandatory)][int]$AppId,
      [Parameter(Mandatory)][int]$LauncherId)
$ErrorActionPreference='Stop'
$root=(Get-Item -LiteralPath '.').FullName
if(!$IsWindows -or $Owner -le 0 -or $AppId -le 0 -or $root -notmatch '[\\/]build[\\/]toolchains[\\/]tabs68-[a-f0-9]{8}$' -or
    $PSScriptRoot -cne "$root\stream" -or !(Test-Path -LiteralPath "$root\.manual-owner" -PathType Leaf)){
    throw 'Expected dedicated preview'
}
$app=Get-CimInstance Win32_Process -Filter "ProcessId=$AppId"
$exe=(Get-Item -LiteralPath '../../../node_modules/electron/dist/electron.exe').FullName
$parent=(Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId
if(!$app -or $app.Name -ne 'electron.exe' -or $app.ExecutablePath -ne $exe){throw 'Unexpected Electron binary'}
if($LauncherId -eq $AppId){
    if($app.ParentProcessId -ne $parent){throw 'Unexpected test parent'}
}else{
    # Playwright uses a command shell between its Node runner and Electron on Windows.
    $shell=Get-CimInstance Win32_Process -Filter "ProcessId=$LauncherId"
    if(!$shell -or $shell.ExecutablePath -ne "$env:SystemRoot\System32\cmd.exe" -or
       $shell.ParentProcessId -ne $parent -or $app.ParentProcessId -ne $LauncherId){
        throw 'Unexpected test launcher'
    }
}
if(!$app.CommandLine -or !$app.CommandLine.Replace('/','\').Contains($root,[StringComparison]::OrdinalIgnoreCase)){
    throw 'Expected isolated Electron command line'
}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LabOwnedPopup {
    [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr owner);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window,uint command);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint process);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr window,uint msg,IntPtr w,IntPtr l);
    public static uint ProcessId(IntPtr window){
        uint id; return GetWindowThreadProcessId(window,out id)==0?0:id;
    }
    public static bool CancelOwned(IntPtr owner,uint app,IntPtr dialog,uint helper){
        return dialog!=IntPtr.Zero && dialog!=owner && ProcessId(owner)==app && ProcessId(dialog)==helper
            && GetWindow(dialog,4)==owner && IsWindowVisible(dialog) && IsWindowEnabled(dialog)
            && PostMessageW(dialog,0x10,IntPtr.Zero,IntPtr.Zero);
    }
}
'@
$main=[IntPtr]$Owner
if([LabOwnedPopup]::ProcessId($main) -ne $AppId){throw 'Window owner mismatch'}
$popup=[IntPtr]::Zero
for($i=0;$i -lt 50;$i++){
    $popup=[LabOwnedPopup]::GetLastActivePopup($main)
    if($popup -ne $main -and $popup -ne [IntPtr]::Zero -and
       [LabOwnedPopup]::GetWindow($popup,4) -eq $main -and [LabOwnedPopup]::IsWindowVisible($popup)){break}
    Start-Sleep -Milliseconds 100
}
if($popup -eq $main -or $popup -eq [IntPtr]::Zero){throw 'No owned login dialog'}
$id=[LabOwnedPopup]::ProcessId($popup)
$child=Get-CimInstance Win32_Process -Filter "ProcessId=$id AND Name='pwsh.exe'"
if(!$child -or $child.ParentProcessId -ne $AppId -or $child.CommandLine -notmatch '[\\/]offline-74[\\/]apple-feed\.ps1'){
    throw 'Unexpected login helper'
}
$focused=[LabOwnedPopup]::GetForegroundWindow() -eq $popup
$modal=![LabOwnedPopup]::IsWindowEnabled($main)
if(![LabOwnedPopup]::CancelOwned($main,$AppId,$popup,$id)){throw 'No verified dialog to cancel'}
for($i=0;$i -lt 50 -and ![LabOwnedPopup]::IsWindowEnabled($main);$i++){Start-Sleep -Milliseconds 100}
"promptCheck=$([int]$focused),$([int]$modal),$([int][LabOwnedPopup]::IsWindowEnabled($main))"
