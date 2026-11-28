import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { test, expect, type ElectronApplication } from "@playwright/test";
import { electron } from "../../scripts/e2e-electron.mjs";
import { closeCleanly } from "../fixtures/electron-exit";

test("updated Windows app activates its first window or flashes its taskbar button @desktop", async ({}, info) => {
  test.skip(process.platform !== "win32", "Requires the Windows desktop shell");
  const data = await fs.mkdtemp(
    path.join(os.tmpdir(), "passport-update-window-"),
  );
  const launch = (env: Record<string, string> = {}) =>
    electron.launch({
      executablePath: process.env.PASSPORT_E2E_EXECUTABLE,
      args: process.env.PASSPORT_E2E_EXECUTABLE ? [] : ["."],
      env: {
        ...process.env,
        PASSPORT_DATA_DIR: data,
        PASSPORT_DISABLE_UPDATE_CHECK: "1",
        ...env,
      },
    });
  let app: ElectronApplication | undefined;
  let observer: ReturnType<typeof spawn> | undefined;
  try {
    app = await launch();
    const first = await app.firstWindow();
    await expect(first.locator(".home-view")).toBeVisible();
    const version = await first.evaluate(
      async () =>
        (await window.passport.call("bootstrap", undefined)).updateState
          .currentVersion,
    );
    // Start the fixture just before the last input known to Windows. This
    // exercises background notification without sending input to another app.
    const beforeLastInput = await app.evaluate(
      ({ powerMonitor }) =>
        Date.now() / 1000 - powerMonitor.getSystemIdleTime() - 2,
    );
    await closeCleanly(app);
    app = undefined;

    const transaction = path.join(data, "updates", randomUUID());
    const token = randomUUID();
    await fs.mkdir(transaction, { recursive: true });
    await fs.writeFile(
      path.join(transaction, "request.json"),
      JSON.stringify({ token, version }),
    );
    const lock = path.join(transaction, "lock");
    await fs.writeFile(lock, String(process.pid));
    await fs.utimes(lock, beforeLastInput, beforeLastInput);

    const probe = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-Sta",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        "tests/fixtures/windows-taskbar.ps1",
        "-Directory",
        data,
      ],
      { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] },
    );
    observer = probe;
    const lines = createInterface({ input: probe.stdout })[
      Symbol.asyncIterator
    ]();
    expect((await lines.next()).value).toBe("ready");
    app = await launch({
      PASSPORT_UPDATE_TRANSACTION: transaction,
      PASSPORT_UPDATE_TOKEN: token,
    });
    const page = await app.firstWindow();
    await expect(page.locator(".home-view")).toBeVisible();
    await expect
      .poll(() =>
        fs.readFile(path.join(transaction, "healthy"), "utf8").catch(() => ""),
      )
      .toBe(token);
    const nativeWindow = await app.browserWindow(page);
    await expect
      .poll(() =>
        nativeWindow.evaluate((win) => win.isVisible() && !win.isMinimized()),
      )
      .toBe(true);
    const handle = await nativeWindow.evaluate((win) =>
      win.getNativeWindowHandle().readBigUInt64LE().toString(),
    );
    const staged = path.join(data, "window-handle.tmp");
    await fs.writeFile(staged, handle);
    await fs.rename(staged, path.join(data, "window-handle"));
    const presentation = (await lines.next()).value;
    expect(["foreground", "taskbar"]).toContain(presentation);
    await info.attach("Windows update presentation", {
      body: presentation,
      contentType: "text/plain",
    });
  } finally {
    observer?.kill();
    try {
      if (app) await closeCleanly(app);
    } finally {
      await fs.rm(data, { recursive: true, force: true });
    }
  }
});
