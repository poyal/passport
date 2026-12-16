import { _electron, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import readline from "node:readline";
import { closeCleanly } from "../../fixtures/electron-exit.ts";
import { assertBackgroundCapable } from "../../../scripts/e2e-electron.mjs";

const payload = path.dirname(fileURLToPath(import.meta.url));
export async function startStation(product = false, presentation = "hidden") {
  const dir = await fs.mkdtemp(path.join(path.dirname(payload), "station-"));
  return launchProfile(dir, product, presentation);
}
async function launchProfile(dir, product, presentation) {
  const home = path.join(dir, "home");
  let app;
  async function close() {
    try {
      if (app) await closeCleanly(app);
    } finally {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  try {
    await fs.mkdir(path.join(home, "Downloads"), { recursive: true });
    const executablePath = product
      ? process.env.PASSPORT_E2E_EXECUTABLE
      : undefined;
    if (executablePath) {
      if (!path.isAbsolute(executablePath) || presentation !== "hidden")
        throw Error(
          "A packaged station requires a hidden, absolute executable",
        );
      await assertBackgroundCapable(executablePath);
    }
    app = await _electron.launch({
      executablePath,
      args: [
        ...(executablePath ? [] : [payload]),
        ...(product && process.platform === "darwin"
          ? ["--use-mock-keychain"]
          : []),
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
      ],
      cwd: payload,
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        PASSPORT_DATA_DIR: path.join(dir, "profile"),
        PASSPORT_E2E_WINDOW_MODE: presentation,
        PASSPORT_DISABLE_UPDATE_CHECK: "1",
      },
    });
    if (executablePath) {
      const verified = await app.evaluate(
        ({ app }, profile) =>
          app.isPackaged && app.getPath("userData") === profile,
        path.join(dir, "profile"),
      );
      if (!verified) throw Error("Expected an isolated packaged application");
    }
    const page = await app.firstWindow();
    await page.waitForSelector(".home-view");
    // Substitute only the OS dialog in this isolated Playwright process.
    // Production code has no test switch or alternate authorization path.
    if (product)
      await app.evaluate(({ app }) => {
        const path = process.getBuiltinModule("node:path");
        const root = app.isPackaged
          ? process.resourcesPath
          : path.join(app.getAppPath(), "resources");
        const file = path.join(
          root,
          "terminal",
          "helper",
          process.platform + "-" + process.arch,
          "passport_auth.node",
        );
        const native = process
          .getBuiltinModule("node:module")
          .createRequire(file)(file);
        if (typeof native.verify !== "function")
          throw Error("Missing native verification");
        globalThis.ownerChecks = [];
        globalThis.ownerResult = "verified";
        native.verify = async (_handle, reason) => {
          globalThis.ownerChecks.push(reason);
          return globalThis.ownerResult;
        };
      });
    const win = process.platform === "win32";
    await page.evaluate(
      async (shell) => {
        const b = await window.passport.call("bootstrap");
        b.document.settings.terminal.shell = shell;
        b.document.settings.terminal.profileIds = [];
        b.document.settings.terminal.inlineAutosuggestions = false;
        await window.passport.call("save", b.document);
      },
      win ? "windows-powershell" : "bash",
    );
    let target;
    async function openFixture({
      nativePaste = false,
      history = false,
      agent = false,
    } = {}) {
      const previous = new Set(
        (
          await page.evaluate(() => window.passport.call("bootstrap"))
        ).sessionStates.map((s) => s.id),
      );
      const folder = await fs.mkdtemp(path.join(dir, "pane-"));
      await page
        .getByRole("button", { name: "새 로컬 터미널", exact: true })
        .click();
      await page.waitForFunction(
        async (ids) =>
          (await window.passport.call("bootstrap")).sessionStates.some(
            (s) => !ids.includes(s.id) && s.status === "connected",
          ),
        [...previous],
      );
      const b = await page.evaluate(() => window.passport.call("bootstrap"));
      const state = b.sessionStates.find(
        (s) => !previous.has(s.id) && s.status === "connected",
      );
      const quote = (s) => "'" + s.replaceAll("'", win ? "''" : "'\\''") + "'";
      let args = [process.execPath, path.join(payload, "fixture.mjs"), folder];
      if (history) args.push("--history");
      if (agent) args.push("--agent");
      if (history === "dense") args.push("--dense");
      if (win && product && nativePaste) {
        // Node's Windows console reader is too slow for the 4 MiB boundary.
        const receiver = path.join(folder, "receiver.exe");
        execFileSync(
          process.env.PASSPORT_RUSTC || "rustc",
          ["tests/fixtures/paste-receiver.rs", "-o", receiver],
          { windowsHide: true, stdio: "pipe" },
        );
        args = [
          receiver,
          path.join(folder, "received"),
          path.join(folder, "identity"),
          randomUUID(),
        ];
      }
      const command = args.map(quote).join(" ");
      async function input(data) {
        await page.evaluate(
          (args) => window.passport.call("session.input", args),
          { id: state.id, sessionInstanceId: state.generation, data },
        );
      }
      // Wait for the shell to accept interactive input before replacing it.
      await expect(page.locator(".xterm-rows").last()).toContainText(
        win ? />\s*$/ : /[$%]\s*$/,
        { timeout: 18000 },
      );
      await input((win ? "& " : "exec ") + command + "\r");
      await expect
        .poll(
          () =>
            fs.readFile(path.join(folder, "identity"), "utf8").catch(() => ""),
          { timeout: 12000 },
        )
        .not.toBe("");
      const identity = JSON.parse(
        await fs.readFile(path.join(folder, "identity"), "utf8"),
      );
      if (!state.generation || !Number.isInteger(identity.pid))
        throw new Error("Missing live PTY identity");
      await input("작성 중");
      if (product) {
        target = {
          folder,
          id: state.id,
          generation: state.generation,
          ...identity,
        };
        await expect
          .poll(async () => (await info()).bytes)
          .toBe(Buffer.byteLength("작성 중"));
        return info();
      }
      await page.waitForFunction(
        (id) => window.trialScreen(id)?.lines[3]?.includes("작성 중"),
        state.id,
      );
      const workspaceName = b.document.workspaces.find(
        (w) => w.root.id === state.id,
      )?.name;
      if (!workspaceName) throw new Error("Cannot identify trial tab");
      target = {
        folder,
        id: state.id,
        generation: state.generation,
        workspaceName,
        ...identity,
      };
      return info();
    }
    async function info() {
      const { folder, ...meta } = target;
      const bytes = await fs.readFile(path.join(folder, "received"));
      if (product) {
        process.kill(meta.pid, 0);
        return {
          ...meta,
          bytes: bytes.length,
          hash: createHash("sha256").update(bytes).digest("hex"),
        };
      }
      const screen = await page.evaluate(
        (id) => window.trialScreen(id),
        target.id,
      );
      if (
        screen?.generation !== meta.generation ||
        screen.lines[0] !== meta.identity
      )
        throw new Error("The original terminal is no longer on screen");
      process.kill(meta.pid, 0);
      const { cols, rows, x, y, lines } = screen;
      return {
        ...meta,
        cols,
        rows,
        x,
        y,
        tick: Number(lines[1]?.split("=")[1]),
        draftPresent: lines[3] === "작성 중",
        bytes: bytes.length,
        hash: createHash("sha256").update(bytes).digest("hex"),
      };
    }
    const commands = {
      start: openFixture,
      // Classify only the two consented test syllables and editing keys.
      // Other keystrokes never leave the local field-test profile.
      async fieldResult(offset) {
        const raw = await fs.readFile(path.join(target.folder, "received"));
        const text = raw.subarray(offset).toString("utf8");
        return {
          bytes: raw.length,
          matched: text === "이거\r",
          entered: text.includes("\r"),
          shape: Array.from(text.slice(0, 30), (c) =>
            c === "이" || c === "거"
              ? c
              : c === "\r"
                ? "<CR>"
                : c === "\x7f"
                  ? "<BS>"
                  : c === "\x1b"
                    ? "<ESC>"
                    : c === "\x20"
                      ? "<space>"
                      : "*",
          ).join(""),
        };
      },
      // Compare only synthetic bytes from the isolated raw-mode fixture.
      async mismatch(text) {
        const actual = await fs.readFile(path.join(target.folder, "received"));
        const expected = Buffer.from(text);
        let i = 0;
        while (i < actual.length && actual[i] === expected[i]) i++;
        const around = (b) =>
          b.subarray(Math.max(0, i - 12), i + 16).toString("hex");
        return {
          index: i,
          actual: around(actual),
          expected: around(expected),
          delta: actual.length - expected.length,
        };
      },
      info,
      async offer(value) {
        return page.evaluate(
          async ({ id, generation, value }) => {
            window.startTrialHost(id, generation);
            return window.trialHost.answer(value);
          },
          { id: target.id, generation: target.generation, value },
        );
      },
      stats: () => page.evaluate(() => window.trialHost.stats()),
      diagnose: () => page.evaluate(() => window.trialHost.diagnose()),
      grant: () =>
        page.getByRole("button", { name: "조작권 부여", exact: true }).click(),
      revoke: () =>
        page.getByRole("button", { name: "조작권 회수", exact: true }).click(),
      async replace() {
        await page.evaluate(
          (id) => window.passport.call("session.close", { id }),
          target.id,
        );
        return openFixture();
      },
    };
    // Only the child spawned for this disposable profile may be stopped.
    async function restartAfterCrash() {
      if (!product || presentation !== "hidden" || !app)
        throw Error("Hidden fixture required");
      const child = app.process();
      const pid = await app.evaluate(
        ({ app }, profile) => {
          if (app.getPath("userData") !== profile)
            throw Error("Unexpected fixture directory");
          return process.pid;
        },
        path.join(dir, "profile"),
      );
      if (!Number.isInteger(pid) || pid <= 1)
        throw Error("Unexpected fixture PID");
      const exited = new Promise((resolve) => child.once("exit", resolve));
      process.kill(pid, "SIGKILL");
      await exited;
      console.log("fixture stopped", pid, "launcher", child.pid);
      app = undefined;
      return launchProfile(dir, product, presentation);
    }
    return { app, page, commands, close, dir, restartAfterCrash };
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[2] === "--host") {
  const station = await startStation();
  const reader = readline.createInterface({ input: process.stdin });
  try {
    for await (const line of reader) {
      try {
        const { name, value } = JSON.parse(line);
        if (!Object.hasOwn(station.commands, name))
          throw new Error("Unknown trial action");
        const result = await station.commands[name](value);
        process.stdout.write(
          JSON.stringify({ ok: true, result: result ?? null }) + "\n",
        );
      } catch (error) {
        process.stdout.write(
          JSON.stringify({ ok: false, error: String(error) }) + "\n",
        );
      }
    }
  } finally {
    await station.close();
  }
}
