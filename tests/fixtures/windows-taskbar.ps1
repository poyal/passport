param([Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference = 'Stop'

# Subscribe before the updated app starts. Its taskbar can flash before
# Playwright receives the new window handle.
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public sealed class TaskbarObserver : NativeWindow, IDisposable {
    [DllImport("user32.dll")] static extern bool RegisterShellHookWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool DeregisterShellHookWindow(IntPtr window);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int RegisterWindowMessage(string name);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    readonly int shellMessage = RegisterWindowMessage("SHELLHOOK");
    public readonly HashSet<IntPtr> Flashed = new HashSet<IntPtr>();

    public TaskbarObserver() {
        CreateHandle(new CreateParams());
        if (shellMessage == 0 || !RegisterShellHookWindow(Handle))
            throw new InvalidOperationException("Cannot observe Windows taskbar messages");
    }
    protected override void WndProc(ref Message message) {
        const int HSHELL_FLASH = 0x8006;
        if (message.Msg == shellMessage && message.WParam.ToInt64() == HSHELL_FLASH)
            Flashed.Add(message.LParam);
        base.WndProc(ref message);
    }
    public void Dispose() {
        DeregisterShellHookWindow(Handle);
        DestroyHandle();
    }
}
'@
$observer = New-Object TaskbarObserver
try {
    [Console]::WriteLine('ready')
    $handleFile = Join-Path $Directory 'window-handle'
    $deadline = [Diagnostics.Stopwatch]::StartNew()
    while ($deadline.Elapsed.TotalSeconds -lt 25) {
        [Windows.Forms.Application]::DoEvents()
        if ([IO.File]::Exists($handleFile)) {
            $handle = [IntPtr]([long][IO.File]::ReadAllText($handleFile))
            if ($observer.Flashed.Contains($handle)) { Write-Output 'taskbar'; return }
            if ([TaskbarObserver]::GetForegroundWindow() -eq $handle) { Write-Output 'foreground'; return }
        }
        Start-Sleep -Milliseconds 25
    }
    throw 'Updated window neither became foreground nor flashed its taskbar button'
} finally {
    $observer.Dispose()
}
