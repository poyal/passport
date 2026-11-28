import path from "node:path";
import type { DesktopPlatform } from "../contracts";

export const darwinDesktop: DesktopPlatform = {
  quitOnLastWindow: false,
  offscreenForHiddenWindows: false,
  initialize(app, mode, _identity) {
    if (mode) app.setActivationPolicy("accessory");
  },
  windowOptions: ({ appPath }) => ({
    icon: path.posix.join(appPath, "build/icon.png"),
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 14 },
  }),
  // macOS presents the initial window natively, including after an update.
  configureWindow() {},
  openNotificationSettings: (shell) =>
    shell.openExternal(
      "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
    ),
};
