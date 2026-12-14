// MacBook field check. Use only in an isolated --product directory with its
// own home/temp. --show explicitly enables a single interactive viewer.
import { product } from "./station.mjs";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
const real = process.argv.includes("--show");
const imeOnly = real && process.argv.includes("--ime-only");
const useClaude = (real && !imeOnly) || process.argv.includes("--claude-only");
const account = process.env.PASSPORT_AIR_HOME;
delete process.env.PASSPORT_AIR_HOME;
assert.equal(process.platform, "darwin");
assert(!useClaude || (account && account !== process.env.HOME));
const portRequest = createServer();
portRequest.listen(0, "127.0.0.1");
await once(portRequest, "listening");
const { port } = portRequest.address();
await new Promise((resolve) => portRequest.close(resolve));
const labs = [];
const launch = async (show = false) => {
  const lab = await product(show ? "" : "hidden");
  labs.push(lab);
  return lab;
};
const button = (p, name) => p.getByRole("button", { name, exact: true });
const failures = [];
async function check(label, fn) {
  try {
    await fn();
    console.log("PASS", label);
  } catch (e) {
    failures.push(label);
    console.log("FAIL", label, e instanceof Error ? e.name : "Error");
  }
}
try {
  const host = await launch(),
    viewer = await launch(real);
  const h = host.commands,
    w = viewer.commands;
  const text = await h.guide({ address: "127.0.0.1", port });
  const id = await h.join({ text, name: "Air host" });
  await expect.poll(async () => (await h.state()).status).toBe("온라인");
  const other = await w.join({ text, name: "Air viewer" });
  await expect.poll(async () => (await h.state()).requests.length).toBe(1);
  await h.approve(other);
  await expect.poll(async () => (await w.state()).devices.length).toBe(2);
  if (real)
    await viewer.station.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().forEach((w) => w.hide()),
    );
  const initial = await h.start();
  const options = async (battery) =>
    host.station.page.evaluate(
      (battery) =>
        window.remotePassport.request({
          kind: "options",
          receiving: true,
          power: { ac: "always", battery, limit: 20, wake: false },
        }),
      battery,
    );
  await options("connected");
  let view;
  async function open() {
    const event = viewer.station.app.waitForEvent("window");
    await w.open({ id, identity: initial.identity });
    view = await event;
    await w.take();
    if (real)
      await viewer.station.app.evaluate(({ app, BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().endsWith("#remote"),
        );
        win.show();
        app.focus({ steal: true });
        win.focus();
      });
  }
  async function tell(message) {
    console.log(message);
    await view.evaluate((text) => {
      let box = document.getElementById("fieldPrompt");
      if (!box) {
        box = document.createElement("div");
        box.id = "fieldPrompt";
        box.style.cssText =
          "position:fixed;z-index:2147483647;top:68px;left:15%;right:8%;padding:20px;background:#ffe584;color:#151b26;font:600 19px/1.5 system-ui;border-radius:12px;pointer-events:none";
        document.body.appendChild(box);
      }
      box.textContent = text;
    }, message);
  }
  await open();
  console.log("PASS loopback WebRTC");
  const power = async () => (await h.state()).powerState;
  async function observeSource(onBattery, timeout) {
    let previous = "";
    await expect
      .poll(
        async () => {
          const raw = execFileSync("/usr/bin/pmset", ["-g", "batt"], {
            encoding: "utf8",
          });
          const os = raw.includes("Battery Power")
            ? "battery"
            : raw.includes("AC Power")
              ? "ac"
              : "unknown";
          const native = await host.station.app.evaluate(({ powerMonitor }) =>
            powerMonitor.isOnBatteryPower(),
          );
          const current = await power();
          const snapshot = JSON.stringify({
            os,
            native,
            app: current.onBattery,
            percent: current.percent,
            preventing: current.preventing,
          });
          if (snapshot !== previous) console.log("POWER", snapshot);
          previous = snapshot;
          return (
            os === (onBattery ? "battery" : "ac") &&
            current.onBattery === onBattery
          );
        },
        { timeout, intervals: [250, 500, 750] },
      )
      .toBe(true);
  }
  if (real && !imeOnly)
    await check("AC → battery → AC", async () => {
      try {
        await tell(
          "충전기를 분리해 주세요. 배터리 전환이 확인되면 바로 다시 연결 안내가 뜹니다. 15초가 지나도 안내가 바뀌지 않으면 다시 연결하세요.",
        );
        await observeSource(true, 120000);
        await expect
          .poll(async () => (await power()).percent, { timeout: 6000 })
          .not.toBeNull();
        const data = await power();
        console.log("BATTERY", data.percent, "%", data.preventing);
        assert.equal(data.preventing, data.percent > 20);
        await options("off");
        await expect
          .poll(async () => (await power()).preventing, { timeout: 3000 })
          .toBe(false);
        await options("connected");
        await expect
          .poll(async () => (await power()).preventing, { timeout: 3000 })
          .toBe(data.percent > 20);
      } finally {
        await tell("이제 충전기를 다시 연결해 주세요.");
        await observeSource(false, 40000);
        assert((await power()).preventing);
        await delay(1300);
      }
    });
  await w.closeView();
  await open();
  await check(
    real
      ? "physical Korean IME after reconnect"
      : "hidden input after reconnect",
    async () => {
      let offset = (await h.info()).bytes;
      const field = view
        .locator(".remote-screen .xterm-helper-textarea")
        .first();
      await field.focus();
      await expect(field).toBeFocused();
      for (let attempt = 0; attempt < 2; attempt++) {
        await tell(
          (attempt ? "이전 입력에 다른 글자가 포함됐습니다. 다시 한 번 " : "") +
            "한글로 ‘이거’ 두 글자만 입력하고 Enter를 눌러 주세요. 글자 대신 바이트 수가 표시됩니다.",
        );
        if (!real) {
          await view.keyboard.insertText("이거");
          await view.keyboard.press("Enter");
        }
        const result = () => host.station.commands.fieldResult(offset);
        try {
          await expect
            .poll(async () => (await result()).entered, {
              timeout: real ? 180000 : 5000,
            })
            .toBe(true);
        } finally {
          const seen = await result();
          console.log("RECEIVED", seen.bytes - offset, "bytes", seen.shape);
        }
        await delay(350);
        const final = await result();
        console.log("INPUT", final.bytes - offset, "bytes", final.shape);
        if (final.matched) return;
        offset = final.bytes;
      }
      throw Error("Unexpected input");
    },
  );
  if (imeOnly) {
    await tell(
      failures.length
        ? "입력 검사를 마쳤습니다."
        : "‘이거’와 Enter가 정확하게 도착했습니다.",
    );
    await delay(1800);
  } else {
    await tell(
      real
        ? "입력 확인이 끝났습니다. Claude 응답을 확인하는 동안 기다려 주세요."
        : "hidden fixture",
    );
    if (real)
      await view.evaluate(() =>
        document.getElementById("fieldPrompt")?.remove(),
      );
    await check(
      useClaude ? "Claude Code print via live remote PTY" : "hidden mock CLI",
      async () => {
        const dir = host.station.dir;
        if (useClaude) await fs.mkdir(path.join(dir, ".git"));
        const home = useClaude ? account : dir;
        const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
        const phrase = "REPLY_" + randomBytes(4).toString("hex");
        const cli = path.join(home, ".local/bin/claude");
        if (useClaude) await fs.access(cli);
        const script = path.join(dir, "prompt.sh");
        await fs.writeFile(
          script,
          [
            "#!/bin/bash",
            "set -eu",
            "cd " + quote(dir),
            "printf '\\033[2J\\033[HFieldReady\\n'",
            "IFS= read -r prompt",
            useClaude
              ? "export HOME=" +
                quote(home) +
                " CLAUDE_CODE_SKIP_PROMPT_HISTORY=1 DISABLE_AUTOUPDATER=1"
              : "true",
            useClaude ? quote(cli) + " --version >version.txt 2>&1" : "true",
            "set +e",
            useClaude
              ? quote(cli) +
                " -p --tools '' --strict-mcp-config --no-session-persistence --setting-sources '' \"$prompt\" </dev/null >reply.txt 2>error.txt"
              : "echo " + phrase + " >reply.txt",
            "echo $? >status.txt",
            "printf '\\033[2J\\033[HFieldDone\\n'; cat reply.txt; printf '\\n'; read -r _",
          ].join("\n"),
          { mode: 0o700 },
        );
        await button(view, "새 로컬 터미널").click();
        const rows = view.locator(".remote-screen .xterm-rows").first();
        await expect(rows).toContainText(/[$%]\s*$/, { timeout: 18000 });
        await w.take();
        await view.keyboard.insertText("exec /bin/bash " + quote(script));
        await w.submit();
        await expect(rows).toContainText("FieldReady");
        await view.keyboard.insertText(
          "한글 응답 시험입니다. 다음 문자열만 그대로 답하세요. " + phrase,
        );
        await w.submit();
        await expect
          .poll(
            async () =>
              fs.access(path.join(dir, "status.txt")).then(
                () => true,
                () => false,
              ),
            { timeout: 65000 },
          )
          .toBe(true);
        const reply = await fs.readFile(path.join(dir, "reply.txt"), "utf8");
        if (useClaude) {
          const log =
            reply +
            " " +
            (await fs.readFile(path.join(dir, "error.txt"), "utf8"));
          const version = await fs.readFile(
            path.join(dir, "version.txt"),
            "utf8",
          );
          const status = await fs.readFile(
            path.join(dir, "status.txt"),
            "utf8",
          );
          console.log(
            "CLI",
            version.match(/\d+\.\d+\.\d+/)?.[0],
            "exit",
            Number(status),
            reply.trim() === phrase && Number(status) === 0
              ? "exact"
              : /not logged|log in|login|keychain|authenticat/i.test(log)
                ? "login"
                : /unknown option|invalid option/i.test(log)
                  ? "arguments"
                  : /limit|billing/i.test(log)
                    ? "quota"
                    : /network|unable to connect/i.test(log)
                      ? "network"
                      : "mismatch",
          );
          assert.equal(Number(status), 0);
        }
        assert(reply.trim() === phrase);
        await expect(rows).toContainText("FieldDone");
        await expect(rows).toContainText(phrase);
      },
    );
  }
  console.log(
    real || useClaude ? "FIELD" : "DRY",
    failures.length ? "failed: " + failures.join(", ") : "PASS",
  );
  if (failures.length) process.exitCode = 1;
} finally {
  const results = await Promise.allSettled(
    labs.reverse().map((a) => a.close()),
  );
  if (results.some((r) => r.status !== "fulfilled"))
    throw Error("Lab did not exit normally");
  console.log("CLOSED", port);
}
