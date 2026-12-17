import type { PlatformServices } from "./contracts";
import { createDarwinTerminal } from "./darwin/terminal";
import { createWindowsTerminal } from "./win32/terminal";
import { createDarwinClipboard } from "./darwin/clipboard";
import { createWindowsClipboard } from "./win32/clipboard";
import { darwinDesktop } from "./darwin/desktop";
import { windowsDesktop } from "./win32/desktop";
import { createDarwinActivityEndpoint } from "./darwin/activity-endpoint";
import { createWindowsActivityEndpoint } from "./win32/activity-endpoint";
import { createDarwinDownload } from "./darwin/download";
import { createWindowsDownload } from "./win32/download";
import { darwinUpdate } from "./darwin/update";
import { windowsUpdate } from "./win32/update";
import { darwinBatteryPercent, darwinPowerSource } from "./darwin/power";
import { windowsBatteryPercent } from "./win32/power";
import { waitForWindowsDeviceStorage } from "./win32/device-storage";
import { authenticateMacOwner } from "./darwin/owner-auth";
import { authenticateWindowsOwner } from "./win32/owner-auth";
import { loadWindowBinding } from "./shared/owner-auth";
import { hiddenInputReader } from "./darwin/hidden-input";

// Factories only capture dependencies. Reading shells, opening OS services and
// creating sockets must wait for an explicit call by the owning service.
const services: Record<string, PlatformServices> = {
  darwin: {
    id: "darwin",
    hiddenInputReader,
    passwordInput: (handle, active) =>
      loadWindowBinding("darwin").passwordInput(handle, active),
    authenticateOwner: authenticateMacOwner,
    batteryPercent: darwinBatteryPercent,
    powerSource: darwinPowerSource,
    terminal: createDarwinTerminal(),
    clipboard: createDarwinClipboard(),
    desktop: darwinDesktop,
    update: darwinUpdate,
    createActivityEndpoint: createDarwinActivityEndpoint,
    createControlEndpoint: createDarwinActivityEndpoint,
    protectDownload: createDarwinDownload(),
  },
  win32: {
    id: "win32",
    // ConPTY does not report a child application's console input mode.
    passwordInput: (handle, active) =>
      loadWindowBinding("win32").passwordInput(handle, active),
    authenticateOwner: authenticateWindowsOwner,
    waitForDeviceStorage: waitForWindowsDeviceStorage,
    batteryPercent: windowsBatteryPercent,
    terminal: createWindowsTerminal(),
    clipboard: createWindowsClipboard(),
    desktop: windowsDesktop,
    update: windowsUpdate,
    createActivityEndpoint: createWindowsActivityEndpoint,
    createControlEndpoint: createWindowsActivityEndpoint,
    protectDownload: createWindowsDownload(),
  },
};
export function selectPlatform(id: string): PlatformServices {
  if (!Object.hasOwn(services, id))
    throw new Error(`지원하지 않는 운영체제입니다: ${id}`);
  return services[id];
}
export const platform = selectPlatform(process.platform);
// Existing codec and named-pasteboard test entry points remain compatible.
export {
  readMacClipboardFiles,
  macFileClipboardScript,
} from "./darwin/clipboard";
export { decodeDropFiles } from "./win32/clipboard";
