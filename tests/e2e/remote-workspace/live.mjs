import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import readline from "node:readline";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { beginWindowsPtyAudit } from "../../../scripts/windows-pty-audit.mjs";

// SSH controls only isolated test fixtures. Passport uses the guide and WebRTC.
const [localPath, host, macPath, macNode, address, port, mode, option] =
  process.argv.slice(2);
assert(
  (process.argv.length === 9 ||
    (process.argv.length === 10 &&
      mode === "claude" &&
      option === "--smoke")) &&
    ["hidden", "desktop", "locked", "tui", "claude"].includes(mode) &&
    localPath &&
    /^[\w][\w.-]*$/.test(host) &&
    path.posix.isAbsolute(macPath) &&
    path.posix.isAbsolute(macNode),
  "Usage: node tests/e2e/remote-workspace/live.mjs <local build> <SSH alias> <absolute Mac build> <absolute Mac node> <Mac LAN address> <port> <hidden|desktop|locked|tui|claude [--smoke]>",
);
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
const root = path.resolve(localPath);
const trialStarted = Date.now();
const audit = await beginWindowsPtyAudit(
  process.cwd(),
  process.env.PASSPORT_E2E_EXECUTABLE,
);
const { product } = await import(pathToFileURL(path.join(root, "station.mjs")));
const remoteDir = path.posix.dirname(macPath);
const shell = `cd ${quote(remoteDir)} && export PASSPORT_LAB_ACCOUNT="$HOME" HOME=${quote(remoteDir + "/home")} TMPDIR=${quote(remoteDir + "/temp")} PATH=${quote(path.posix.dirname(macNode))}:/usr/bin:/bin:/usr/sbin:/sbin && exec ${quote(macNode)} ${quote(macPath + "/live-host.mjs")} ${mode}`;
const ssh = spawn(
  "ssh",
  [
    "-T",
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ConnectTimeout=8",
    "-o",
    "UpdateHostKeys=no",
    "-o",
    "ClearAllForwardings=yes",
    "-o",
    "ForwardAgent=no",
    host,
    mode === "claude"
      ? "cd " +
        quote(remoteDir) +
        " && exec /bin/bash " +
        quote(macPath + "/claude-host.sh") +
        " " +
        quote(macNode)
      : shell,
  ],
  { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] },
);
const exit = once(ssh, "close");
const responses = readline
  .createInterface({ input: ssh.stdout })
  [Symbol.asyncIterator]();
async function remote(name, value) {
  ssh.stdin.write(JSON.stringify({ name, value }) + "\n");
  let timer;
  const timedOut = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("Mac trial timed out: " + name)),
      80000,
    );
  });
  try {
    for (;;) {
      const { value: line, done } = await Promise.race([
        responses.next(),
        timedOut,
      ]);
      if (done) throw new Error("Mac trial ended during " + name);
      if (!line.startsWith('{"ok":')) continue;
      const result = JSON.parse(line);
      if (!result.ok) throw new Error(name + ": " + result.error);
      return result.result;
    }
  } catch (error) {
    ssh.stdin.end();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const digest = (text) => createHash("sha256").update(text).digest("hex");

let one, view;
const rows = () => view.locator(".remote-screen .xterm-rows");
const button = (name) => view.getByRole("button", { name, exact: true });
const status = () =>
  view.locator(".remote-view>header [role=status]").textContent();
async function connect(id) {
  const { app, page } = one.station;
  const next = app.waitForEvent("window");
  await page.evaluate(
    (id) => window.remotePassport.request({ kind: "connect", id }),
    id,
  );
  view = await next;
  view.setDefaultTimeout(16000);
  await expect(button("조작하기")).toBeEnabled({ timeout: 25000 });
  assert.match(await status(), /직결/);
  console.log("connected", await status());
}
async function rtc() {
  return view.evaluate(async () => {
    const stats = await window.labConnection.getStats();
    const transport = [...stats.values()].find(
      (r) => r.type === "transport" && r.selectedCandidatePairId,
    );
    const pair = stats.get(transport.selectedCandidatePairId);
    const data = [...stats.values()].find(
      (r) => r.type === "data-channel" && r.state === "open",
    );
    return {
      id: pair.id,
      rx: pair.bytesReceived,
      tx: pair.bytesSent,
      dataRx: data?.bytesReceived,
      dataTx: data?.bytesSent,
    };
  });
}
function delta(a, b) {
  assert.equal(a.id, b.id, "ICE pair changed");
  return Object.fromEntries(
    ["rx", "tx", "dataRx", "dataTx"].map((k) => {
      const diff = b[k] - a[k];
      assert(
        Number.isSafeInteger(diff) && diff >= 0,
        "Invalid RTC counter: " + k,
      );
      return [k, diff];
    }),
  );
}
function netdiff(a, b, side) {
  const prev = a.rows.filter((r) => r.side === side),
    next = b.rows.filter((r) => r.side === side);
  let rx = 0,
    tx = 0,
    drift = 0;
  for (const r of next) {
    const last = prev.find((p) => p.flow === r.flow);
    if (!last || r.rx < last.rx || r.tx < last.tx) drift++;
    rx += r.rx - (last?.rx ?? 0);
    tx += r.tx - (last?.tx ?? 0);
  }
  for (const r of prev) if (!next.some((p) => p.flow === r.flow)) drift++;
  return { rx, tx, total: rx + tx, flows: next.length, drift };
}
async function inspectLock() {
  const lock = await remote("lockState");
  if (mode === "locked") {
    assert(
      lock.locked && lock.ioLocked,
      "Mac must stay locked throughout the test",
    );
    assert(
      !lock.events.some(
        (e) => e.type === "unlock-screen" || e.type === "suspend",
      ),
      "Mac unlocked or suspended during the test",
    );
  }
  if (mode === "desktop")
    assert(
      !lock.locked && !lock.ioLocked,
      "Chrome measurement requires an unlocked visible desktop",
    );
  return lock.locked;
}
async function show(label) {
  await remote("select", label);
  await view
    .locator("aside section button")
    .filter({ hasText: label })
    .first()
    .click();
  await expect(rows()).toContainText(
    label === "SSH" ? "테스트 서버에 연결되었습니다." : label + " · Ready",
  );
  await button("조작하기").click();
  await view.locator(".remote-pane.controlled").waitFor();
  await wait(1000);
}
async function type(text) {
  for (const c of text) {
    await view.keyboard.insertText(c);
    await wait(32);
  }
}
async function work(label) {
  if (label === "Codex") {
    const prompt =
      "도구를 호출하거나 파일을 읽지 말고 답변만 하세요. 원격 근무자를 위한 터미널 사용 팁을 한국어로 12줄 작성하세요. 각 줄에 번호와 서로 다른 팁을 쓰세요. 마지막에는 PASSPORT- 다음에 숫자 7319를 붙인 문자열을 한 줄로 출력하세요.";
    await type(prompt);
    await view.keyboard.press("Enter");
    await expect
      .poll(
        async () => {
          const s = await rows().textContent();
          return s.includes("CODEX_RETURN=0")
            ? "success"
            : s.match(/CODEX_RETURN=\d+/)?.[0] || "running";
        },
        { timeout: 65000 },
      )
      .toBe("success");
    const result = await remote("receipt", label);
    assert(result.ok && result.bytes > 100, "Codex answer check");
    await expect(rows()).toContainText("PASSPORT-7319");
    return {
      prompt: Buffer.byteLength(prompt),
      answer: result.bytes,
      generation: result.generation,
    };
  }
  const text = "이거 한글 편집 Passport test 1234 ",
    typed = text.repeat(3);
  const bulk = Array.from(
    { length: 150 },
    (_, i) =>
      String(i + 1).padStart(3, "0") +
      " - " +
      "서울 가나다 ABC 0123 ".repeat(3),
  ).join("\n");
  const end = "END-" + label + "-7319";
  await type(typed);
  await view.keyboard.press("Enter");
  await view.locator(".xterm-helper-textarea").evaluate((el, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, bulk);
  await wait(500);
  await view.keyboard.press("Enter");
  await type(end);
  await view.keyboard.press("Enter");
  const expected =
    label === "Text"
      ? typed + "\n" + bulk + "\n" + end + "\n"
      : typed +
        "\r\x1b[200~" +
        bulk.replaceAll("\n", "\r") +
        "\x1b[201~\r" +
        end +
        "\r";
  await expect
    .poll(async () => (await remote("receipt", label)).bytes, { timeout: 7000 })
    .toBe(Buffer.byteLength(expected));
  const result = await remote("receipt", label);
  assert.equal(result.hash, digest(expected), "Input differs at target");
  await expect(rows()).toContainText(end);
  return { verified: result.bytes, generation: result.generation };
}
async function measure(label, action) {
  await inspectLock();
  const before = await remote("sample"),
    start = await rtc();
  const result = await action();
  await wait(1250);
  const stop = await rtc(),
    after = await remote("sample");
  const locked = await inspectLock();
  const report = {
    label,
    locked,
    ms: after.now - before.now,
    rtc: delta(start, stop),
    passport: netdiff(before, after, "passport"),
    ...result,
  };
  if (mode === "desktop") {
    report.chrome = netdiff(before, after, "chrome");
    for (const side of ["chrome", "passport"]) {
      const counters = report[side];
      assert(
        counters.flows > 0 && counters.tx > 0 && counters.rx > 0,
        side + " has no bidirectional traffic",
      );
      assert.equal(
        counters.drift,
        0,
        side + " sockets changed during measurement",
      );
    }
    if (!label.startsWith("Idle")) {
      assert(
        report.passport.rx >= report.rtc.tx &&
          report.passport.tx >= report.rtc.rx,
        "Missing Passport traffic in nettop",
      );
      report.savingsPercent =
        100 * (1 - report.passport.total / report.chrome.total);
    }
  }
  const { generation, ...metrics } = report;
  console.log(JSON.stringify(metrics));
  return generation;
}
try {
  const text = await remote("guide", { address, port });
  const id = await remote("join", { name: "Lab Mac", text });
  await expect
    .poll(async () => (await remote("state")).status, { timeout: 9000 })
    .toBe("온라인");
  one = await product();
  const { page } = one.station;
  await page.context().addInitScript(() => {
    const original = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (...args) {
      window.labConnection = this;
      return original.apply(this, args);
    };
  });
  const localId = await one.commands.join({ text, name: "Lab Windows" });
  await expect
    .poll(async () => (await remote("state")).requests.length)
    .toBe(1);
  await remote("approve", localId);
  await expect
    .poll(async () => (await one.commands.state()).devices.length)
    .toBe(2);
  const setup = await remote("setup");
  console.log("SETUP", JSON.stringify(setup));
  if (mode === "desktop") assert(setup.display.visible);
  await connect(id);
  if (mode === "tui" || mode === "claude") {
    const { soak } =
      mode === "claude"
        ? await import("./claude.mjs")
        : await import("./tui.mjs");
    await soak({
      smoke: option === "--smoke",
      fixture: setup.fixture,
      view: () => view,
      rows,
      button,
      rtc,
      delta,
      connect: () => connect(id),
      state: () => remote(mode === "claude" ? "claudeState" : "tuiState"),
      owners: async () =>
        (await remote("state")).connections.map((p) => p.panes),
      digest,
    });
  } else {
    if (mode === "locked") {
      console.log("WAITING_FOR_LOCK");
      await expect
        .poll(
          async () => {
            const state = await remote("lockState");
            return state.locked && state.ioLocked;
          },
          { timeout: 180000, intervals: [1000] },
        )
        .toBe(true);
      const lock = await remote("lockState");
      console.log("LOCK", JSON.stringify(lock));
      await inspectLock();
      await button("조작하기").click();
      await view.locator(".remote-pane.controlled").waitFor();
      await view.keyboard.insertText("잠금시험");
      await expect(rows()).toContainText("잠금시험");
      await view.keyboard.press("Control+u");
      await wait(600);
      await inspectLock();
      console.log(
        "PASS input while locked",
        setup.lock.locked
          ? "started locked"
          : lock.events.some((e) => e.type === "lock-screen")
            ? "observed lock event"
            : "verified locked",
      );
      await view.evaluate(() => window.close());
      await expect.poll(() => view.isClosed()).toBe(true);
      await wait(4000);
      await inspectLock();
      const started = Date.now();
      await connect(id);
      console.log("PASS post-lock reconnect", Date.now() - started, "ms");
    }
    if (mode === "desktop") {
      console.log("WAITING_FOR_CHROME");
      await expect
        .poll(
          () =>
            fs.stat(path.join(root, "chrome-ready")).then(
              (s) => s.isFile() && s.mtimeMs >= trialStarted,
              () => false,
            ),
          { timeout: 360000, intervals: [1000] },
        )
        .toBe(true);
      await inspectLock();
    }
    await measure("Idle", () => wait(3750));
    for (const label of ["Codex", "Text", "SSH"]) {
      await show(label);
      const original = await remote("receipt", label);
      try {
        const generation = await measure(label, () => work(label));
        assert.equal(original.generation, generation);
      } catch (e) {
        const screen = await rows()
          .textContent({ timeout: 2000 })
          .catch(() => "");
        console.log(
          "FAIL",
          label,
          JSON.stringify({
            code: screen.match(/CODEX_RETURN=\d+/)?.[0],
            errorTypes: screen
              .match(
                /(?:unauthorized|login|invalid|unexpected|network|quota|failed|error|sandbox|reconnect|timeout|model not found|sign in|rate limit)/gi,
              )
              ?.slice(0, 10),
            control: await view.locator(".controlled").count(),
            receivedBytes: (await remote("receipt", label)).bytes,
          }),
        );
        console.error(String(e).slice(0, 300));
        process.exitCode = 1;
      }
    }
    if (mode === "desktop") await measure("IdleAfter", () => wait(3750));
  }
  await inspectLock();
  console.log("END", JSON.stringify(await remote("lockState")));
  await view.evaluate(() => window.close());
} finally {
  ssh.stdin.end();
  try {
    await one?.close();
  } finally {
    const [code] = await exit;
    assert.equal(code, 0);
    if (audit) assert((await audit()).passed, "Windows PTY still running");
  }
}
