import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

export function parseWindowsBattery(output: string) {
  const value = output.trim();
  return /^\d{1,3}$/.test(value) && Number(value) <= 100 ? Number(value) : null;
}

export async function windowsBatteryPercent() {
  const exe = path.win32.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const { stdout } = await promisify(execFile)(
    exe,
    [
      "-NoLogo",
      "-NonInteractive",
      "-NoProfile",
      "-Command",
      `$ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Windows.Forms
    $power=[System.Windows.Forms.SystemInformation]::PowerStatus
    if (([int]$power.BatteryChargeStatus -band 128) -eq 0) {
      [Math]::Round(100 * $power.BatteryLifePercent)
    }`,
    ],
    { windowsHide: true, encoding: "utf8", timeout: 6000, maxBuffer: 16384 },
  );
  return parseWindowsBattery(stdout);
}
