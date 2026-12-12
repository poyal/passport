import { execFile } from "node:child_process";
import { promisify } from "node:util";

export function parseMacBattery(output: string) {
  const match = /InternalBattery[^\r\n]*?\s(\d{1,3})%/.exec(output);
  return match && Number(match[1]) <= 100 ? Number(match[1]) : null;
}

export function parseMacPowerSource(output: string) {
  const value = /Now drawing from ['"]?(AC|Battery) Power/.exec(output);
  if (!value) return null;
  if (value[1] === "Battery") return "battery";
  return output.includes("InternalBattery") ? "ac" : "desktop";
}

async function macPowerReport() {
  const { stdout } = await promisify(execFile)(
    "/usr/bin/pmset",
    ["-g", "batt"],
    {
      encoding: "utf8",
      timeout: 4000,
      maxBuffer: 16384,
    },
  );
  return stdout;
}

export async function darwinBatteryPercent() {
  return parseMacBattery(await macPowerReport());
}

export async function darwinPowerSource() {
  return parseMacPowerSource(await macPowerReport());
}
