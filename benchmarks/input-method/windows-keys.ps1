param([Parameter(Mandatory)][int]$AppProcessId)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public static class PassportInputTest {
    [StructLayout(LayoutKind.Sequential)]
    private struct ThreadInfo {
        public int size, flags;
        public IntPtr active, focus, capture, menu, move, caret;
        public int left, top, right, bottom;
    }
    [StructLayout(LayoutKind.Sequential)] private struct Keyboard {
        public ushort key, scan;
        public uint flags, time;
        public UIntPtr extra;
    }
    [StructLayout(LayoutKind.Sequential)] private struct Mouse {
        public int x, y;
        public uint data, flags, time;
        public UIntPtr extra;
    }
    [StructLayout(LayoutKind.Explicit)] private struct Payload {
        [FieldOffset(0)] public Keyboard keyboard;
        [FieldOffset(0)] public Mouse mouse;
    }
    [StructLayout(LayoutKind.Sequential)] private struct Input {
        public uint type;
        public Payload data;
    }
    [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint count, Input[] input, int size);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint tid, ref ThreadInfo info);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
    [DllImport("imm32.dll")] static extern IntPtr ImmGetDefaultIMEWnd(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
    [DllImport("user32.dll")] static extern uint MapVirtualKeyEx(uint code, uint mode, IntPtr layout);
    private static IntPtr Focus(int root) {
        IntPtr window = GetForegroundWindow();
        uint pid;
        uint thread = GetWindowThreadProcessId(window, out pid);
        if (pid != root) throw new InvalidOperationException("The test app does not own the foreground window");
        var info = new ThreadInfo();
        info.size = Marshal.SizeOf(info);
        if (!GetGUIThreadInfo(thread, ref info) || info.focus == IntPtr.Zero ||
            GetAncestor(info.focus, 2) != window) throw new InvalidOperationException("The test window has no focused input target");
        return info.focus;
    }
    private static long Ime(IntPtr window, int command, long argument) {
        IntPtr result;
        if (SendMessageTimeout(window, 0x0283, (IntPtr)command, (IntPtr)argument, 2, 1000, out result) == IntPtr.Zero)
            throw new InvalidOperationException("The test window's IME did not respond");
        return result.ToInt64();
    }
    private static void Stroke(int root, IntPtr target, ushort scan, uint flags) {
        if (Focus(root) != target) throw new InvalidOperationException("Test focus changed");
        var events = new Input[2];
        for (int i=0; i<2; i++) {
            events[i].type=1;
            events[i].data.keyboard.scan=scan;
            events[i].data.keyboard.flags=flags | (i==1 ? 2u : 0u);
        }
        if (SendInput(2, events, Marshal.SizeOf(typeof(Input))) != 2) throw new Win32Exception();
    }
    public static void Run(int root) {
        IntPtr target = Focus(root);
        uint pid;
        uint thread = GetWindowThreadProcessId(target, out pid);
        IntPtr layout = GetKeyboardLayout(thread);
        if ((layout.ToInt64() & 0xFFFF) != 0x0412) throw new InvalidOperationException("The test window did not start with the installed Korean keyboard layout");
        IntPtr ime = ImmGetDefaultIMEWnd(target);
        if (ime == IntPtr.Zero) throw new InvalidOperationException("Missing input-method window");
        long original = Ime(ime, 1, 0);
        long originalOpen = Ime(ime, 5, 0);
        Console.WriteLine("Korean keyboard, initial conversion mode " + original + ", open " + originalOpen);
        try {
            Ime(ime, 6, 1);
            Ime(ime, 2, original | 1);
            Thread.Sleep(200);
            Console.WriteLine("Selected conversion mode " + Ime(ime, 1, 0) + ", open " + Ime(ime, 5, 0));
            foreach (char key in "GHKRDLSGKSRMFWK \b\b") {
                Stroke(root, target, (ushort)MapVirtualKeyEx(key, 0, layout), 8);
                Thread.Sleep(130);
            }
        } finally {
            Ime(ime, 2, original);
            Ime(ime, 6, originalOpen);
        }
    }
}
'@
[PassportInputTest]::Run($AppProcessId)
