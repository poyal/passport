import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import readline from "node:readline";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { beginWindowsPtyAudit } from "../../../scripts/windows-pty-audit.mjs";

// Both endpoints use the output of build.mjs. Only the trial controller and
// offer/answer use SSH. Each station reads its own PTY recording independently.
const [localPath, host, macPath, macNode] = process.argv.slice(2);
assert(
  localPath &&
    /^[\w][\w.-]*$/.test(host) &&
    path.posix.isAbsolute(macPath) &&
    path.posix.isAbsolute(macNode),
  "Usage: node tests/e2e/remote-workspace/run.mjs <local build> <SSH alias> <absolute Mac build> <absolute Mac node>",
);
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
const root = path.resolve(localPath);
const audit = await beginWindowsPtyAudit(process.cwd());
const { startStation } = await import(
  pathToFileURL(path.join(root, "station.mjs"))
);
const remoteDir = path.posix.dirname(macPath);
const shell = `cd ${quote(remoteDir)} && export HOME=${quote(remoteDir + "/home")} TMPDIR=${quote(remoteDir + "/temp")} PATH=${quote(path.posix.dirname(macNode))}:/usr/bin:/bin:/usr/sbin:/sbin && exec ${quote(macNode)} ${quote(macPath + "/station.mjs")} --host`;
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
    shell,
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
      45000,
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
let station, viewer, result;
let expected = "작성 중";
const digest = (text) => createHash("sha256").update(text).digest("hex");
const links = [],
  latencies = [];
async function matchesRecording() {
  await expect
    .poll(async () => (await remote("info")).hash, { timeout: 8000 })
    .toBe(digest(expected));
}
async function connect(mac) {
  const wait = station.app.waitForEvent("window");
  const created = station.app.evaluate(
    async ({ BrowserWindow }, file) => {
      const win = new BrowserWindow({
        title: "원격 · Mac mini",
        width: 1000,
        height: 650,
        show: false,
        focusable: false,
        skipTaskbar: true,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      });
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      await win.loadFile(file);
    },
    path.join(root, "viewer.html"),
  );
  [viewer] = await Promise.all([wait, created]);
  await viewer.waitForFunction(() => !!window.trialViewer);
  assert.equal(
    await viewer.evaluate(() => typeof window.passport),
    "undefined",
  );
  const offer = await viewer.evaluate(() => window.trialViewer.link.offer());
  const answer = await remote("offer", offer);
  await viewer.evaluate((desc) => window.trialViewer.link.accept(desc), answer);
  try {
    await viewer.waitForFunction(
      () => window.trialViewer.link.ready(),
      undefined,
      { timeout: 15000 },
    );
  } catch (error) {
    console.error(
      "Direct connection diagnostics",
      JSON.stringify({
        windows: await viewer.evaluate(() =>
          window.trialViewer.link.diagnose(),
        ),
        mac: await remote("diagnose"),
        offered: offer.sdp
          .split("\n")
          .filter((s) => s.startsWith("a=candidate")).length,
        answered: answer.sdp
          .split("\n")
          .filter((s) => s.startsWith("a=candidate")).length,
      }),
    );
    throw error;
  }
  assert(
    await viewer.evaluate(() =>
      window.trialViewer.link.send({ type: "attach" }),
    ),
  );
  await viewer.waitForFunction(() => window.trialViewer.screen);
  assert.equal(await viewer.evaluate(() => window.trialViewer.lease), null);
  const snapshot = await viewer.evaluate(() => {
    const v = window.trialViewer;
    const t = v.term;
    return [
      v.line(0),
      v.line(3),
      t.cols,
      t.rows,
      t.buffer.active.cursorX,
      t.buffer.active.cursorY,
    ];
  });
  assert.deepEqual(snapshot, [
    mac.identity,
    "작성 중",
    mac.cols,
    mac.rows,
    mac.x,
    mac.y,
  ]);
  await waitBytes();
  // Exercise the host's read-only boundary even if a viewer ignores its UI.
  assert(
    await viewer.evaluate(() =>
      window.trialViewer.link.send({
        type: "input",
        lease: null,
        data: "DENIED",
      }),
    ),
  );
}
async function grant() {
  await remote("grant");
  await viewer.waitForFunction(() => !!window.trialViewer.lease);
}
async function counts() {
  const viewerStats = await viewer.evaluate(() =>
    window.trialViewer.link.stats(),
  );
  const macStats = await remote("stats");
  for (const side of [viewerStats, macStats]) {
    assert(
      ["host", "prflx"].includes(side.local) &&
        ["host", "prflx"].includes(side.remote),
    );
    assert(side.sent > 0 && side.received > 0);
  }
  links.push({ windows: viewerStats, mac: macStats });
}
async function waitBytes() {
  await viewer.waitForFunction(
    (n) => window.trialViewer.line(2) === "bytes=" + n,
    Buffer.byteLength(expected),
  );
}
async function closeView() {
  await station.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(
      (w) => w.getTitle() === "원격 · Mac mini",
    );
    if (!win) throw new Error("Viewer missing");
    win.close();
  });
  await expect.poll(() => viewer.isClosed()).toBe(true);
  const last = await remote("info");
  await expect
    .poll(async () => (await remote("info")).tick)
    .toBeGreaterThan(last.tick);
}
try {
  station = await startStation();
  const local = await station.commands.start();
  const mac = await remote("start");
  assert(mac.draftPresent);
  await connect(mac);
  await grant();
  await viewer.locator(".xterm-helper-textarea").focus();
  const cdp = await viewer.context().newCDPSession(viewer);
  for (const [composition, text] of [
    ["ㅇ", "이"],
    ["ㄱ", "거"],
  ]) {
    await cdp.send("Input.imeSetComposition", {
      text: composition,
      selectionStart: 1,
      selectionEnd: 1,
    });
    await cdp.send("Input.insertText", { text });
  }
  expected += "이거";
  await waitBytes();
  await viewer.evaluate(() => {
    const t = window.trialViewer.term;
    t.select(0, t.buffer.active.viewportY + 3, 7);
    const data = new DataTransfer();
    t.textarea.dispatchEvent(
      new ClipboardEvent("copy", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
    if (data.getData("text/plain") !== "작성 중")
      throw new Error("Copied terminal text changed");
    t.clearSelection();
    t.textarea.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expected += "\x1b[200~작성 중\x1b[201~";
  const mixed = "Passport 한글 ABC 작업 ".repeat(15).slice(0, 228);
  assert.equal(mixed.length, 228);
  for (const character of mixed) await viewer.keyboard.insertText(character);
  expected += mixed;
  await viewer.keyboard.press("ArrowLeft");
  await viewer.keyboard.press("Backspace");
  await viewer.keyboard.insertText("수정");
  expected += "\x1b[D\x7f수정";
  const pasted = Array.from(
    { length: 150 },
    (_, i) => `${i + 1}줄 · ${"한글과 English ".repeat(5)}`,
  ).join("\n");
  await viewer.locator(".xterm-helper-textarea").evaluate((el, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, pasted);
  expected += "\x1b[200~" + pasted.replaceAll("\n", "\r") + "\x1b[201~";
  await matchesRecording(); // No implicit Enter, including after a multiline paste.
  await viewer.keyboard.press("Enter");
  await viewer.keyboard.press("Control+c");
  expected += "\r\x03";
  await waitBytes();
  await matchesRecording();
  console.log(
    "PASS opening snapshot, cursor, composition, editing, bracketed paste, Enter and Ctrl+C",
  );
  for (let i = 0; i < 20; i++) {
    expected += "a";
    await viewer.evaluate(
      (n) => window.trialViewer.measure(n),
      Buffer.byteLength(expected),
    );
    await viewer.keyboard.press("a");
    latencies.push(await viewer.evaluate(() => window.trialViewer.measured()));
  }
  await station.page.getByRole("button", { name: "시작", exact: true }).click();
  await station.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.getTitle() === "원격 · Mac mini")
      .setSize(700, 500),
  );
  const before = await remote("info");
  assert.deepEqual([before.cols, before.rows], [mac.cols, mac.rows]);
  const oldLease = await viewer.evaluate(() => window.trialViewer.lease);
  await remote("revoke");
  await viewer.waitForFunction(() => !window.trialViewer.lease);
  assert(
    await viewer.evaluate(
      (lease) =>
        window.trialViewer.link.send({ type: "input", lease, data: "DENIED" }),
      oldLease,
    ),
  );
  await grant();
  await viewer.keyboard.press("b");
  expected += "b";
  await waitBytes();
  await matchesRecording(); // Ordered channel drained past the denied input.
  await counts();
  await closeView();
  await connect(mac);
  await viewer.waitForFunction(
    (t) => Number(window.trialViewer.line(1)?.split("=")[1]) > t,
    before.tick,
  );
  await grant();
  await viewer.keyboard.press("Enter");
  expected += "\r";
  await waitBytes();
  await counts();
  // Disconnect immediately after a second submit, before observing any receipt.
  // Either delivery is possible. Reconnecting must not cause another submit.
  const submitted = await viewer.evaluate(() => {
    const v = window.trialViewer;
    const sent = v.link.send({ type: "input", lease: v.lease, data: "\r" });
    v.link.close();
    return sent;
  });
  assert(submitted);
  await viewer.keyboard.press("x");
  await closeView();
  const detached = await remote("info");
  if (detached.hash === digest(expected + "\r")) expected += "\r";
  assert.equal(detached.hash, digest(expected));
  await connect(mac);
  const same = await remote("info");
  assert.deepEqual(
    [same.pid, same.generation, same.identity, same.hash],
    [mac.pid, mac.generation, mac.identity, digest(expected)],
  );
  await counts();
  await grant();
  await viewer.keyboard.press("c");
  expected += "c";
  await waitBytes();
  await matchesRecording();
  const replacement = await remote("replace");
  await viewer.waitForFunction(() => !window.trialViewer.lease);
  await viewer.keyboard.press("Enter");
  assert.notEqual(replacement.generation, mac.generation);
  assert.equal(replacement.workspaceName, mac.workspaceName);
  assert.notEqual(replacement.id, mac.id);
  assert.equal((await remote("info")).hash, digest("작성 중"));
  assert.equal((await station.commands.info()).hash, local.hash);
  assert.equal((await station.commands.info()).generation, local.generation);
  await closeView();
  latencies.sort((a, b) => a - b);
  result = {
    result: "passed",
    samples: latencies.length,
    p50ms: (latencies[9] + latencies[10]) / 2,
    p95ms: latencies[18],
    pasteLines: 150,
    pasteBytes: Buffer.byteLength(pasted),
    links,
  };
} finally {
  ssh.stdin.end();
  try {
    if (station) await station.close();
  } finally {
    const [code] = await exit;
    if (code !== 0)
      throw new Error("Mac station did not exit cleanly: " + code);
    if (audit) assert((await audit()).passed, "Windows PTY still running");
  }
}
console.log(JSON.stringify(result, null, 2));
