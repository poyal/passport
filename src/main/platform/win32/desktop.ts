import path from "node:path";
import { powerMonitor } from "electron";
import type { DesktopContext, DesktopPlatform } from "../contracts";

const icon = (context: DesktopContext) =>
  context.packaged
    ? path.win32.join(context.resourcesPath, "icon.ico")
    : path.win32.join(context.appPath, "build/icon.ico");
export const windowsDesktop: DesktopPlatform = {
  quitOnLastWindow: true,
  // Hidden HWNDs never present frames. Chromium 152 otherwise retains paint
  // timing records indefinitely when background throttling is off in tests.
  offscreenForHiddenWindows: true,
  initialize(app, _mode, identity) {
    app.setAppUserModelId(identity.appId);
  },
  windowOptions: (context) => ({
    icon: icon(context),
    show: false,
    titleBarStyle: "default",
  }),
  configureWindow(win, context, mode) {
    win.setAppDetails({
      appId: context.identity.appId,
      appIconPath: icon(context),
      appIconIndex: 0,
      relaunchCommand: context.packaged
        ? `"${context.executable}"`
        : `"${context.executable}" "${context.appPath}"`,
      relaunchDisplayName: context.identity.name,
    });
    if (mode) return;
    win.once("ready-to-show", () => {
      if (context.updateStartedAt === undefined) {
        win.show();
        return;
      }
      win.showInactive();
      const elapsed = Date.now() - context.updateStartedAt;
      if (elapsed >= 0 && powerMonitor.getSystemIdleTime() * 1000 >= elapsed)
        win.focus();
      if (!win.isFocused()) {
        win.once("focus", () => win.flashFrame(false));
        win.flashFrame(true);
      }
    });
  },
  openNotificationSettings: (shell) =>
    shell.openExternal("ms-settings:notifications"),
};
