import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { macStation } from "./mac-station.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { beginWindowsPtyAudit } from "../../../scripts/windows-pty-audit.mjs";

// SSH controls only isolated test fixtures. Passport uses the guide and WebRTC.
const [localPath, host, macPath, macNode, address, port] =
  process.argv.slice(2);
assert(
  localPath &&
    /^[\w][\w.-]*$/.test(host) &&
    path.posix.isAbsolute(macPath) &&
    path.posix.isAbsolute(macNode),
  "Usage: node tests/e2e/remote-workspace/product.mjs <local build> <SSH alias> <absolute Mac build> <absolute Mac node> <Mac LAN address> <port>",
);
const root = path.resolve(localPath);
const audit = await beginWindowsPtyAudit(
  process.cwd(),
  process.env.PASSPORT_E2E_EXECUTABLE,
);
const { product, expected } = await import(
  pathToFileURL(path.join(root, "station.mjs"))
);
const { remote, ssh, exit } = macStation(host, macPath, macNode);

const digest = (text) => createHash("sha256").update(text).digest("hex");
let one, third;
async function run() {
  const text = await remote("guide", { address, port });
  const personal = ["--personal", "--history"].includes(process.argv[8]);
  const macId = personal
    ? await remote("createAccount", "Lab Mac")
    : await remote("join", { text, name: "Lab Mac" });
  await expect
    .poll(async () => (await remote("state")).status, { timeout: 9000 })
    .toBe("온라인");
  console.log("PASS Mac guide and first device");
  one = await product();
  const w = one.commands;
  const winId = await w.join({
    text: personal ? await remote("invite") : text,
    name: "Lab Windows",
  });
  await expect
    .poll(async () => (await remote("state")).requests.length)
    .toBe(1);
  assert(await w.denied(macId));
  await remote("approve", winId);
  await expect.poll(async () => (await w.state()).devices.length).toBe(2);
  if (personal) assert.equal((await w.state()).accountName, "테스트 작업실");
  console.log("PASS approval required");
  if (process.argv[8] === "--inline") {
    const mac = await remote("inlineStart");
    const win = await w.inlineStart();
    await w.open({ id: macId, identity: mac });
    await w.take();
    await w.inlineEdit({ bash: false });
    await remote("inlineCheck");
    await w.closeView();
    console.log("PASS Windows viewer → Mac zsh");
    await remote("open", { id: winId, identity: win });
    await remote("take");
    await remote("inlineEdit", { bash: true });
    await w.inlineCheck();
    await w.reclaim();
    await remote("released");
    await remote("inlineRevoked");
    await w.inlineLocal();
    await remote("resume");
    await remote("inlineResume");
    await remote("closeView");
    assert.equal(await remote("visible"), false);
    assert.equal(await w.visible(), false);
    console.log("PASS Mac viewer → Windows Bash, reclaim and resume");
    return;
  }
  if (process.argv[8] === "--history") {
    const dense = { history: "dense" };
    const mac = await remote("start", dense);
    const win = await w.start(dense);
    const receipt = digest("작성 중한");
    await w.open({ id: macId, identity: mac.identity });
    await w.take();
    console.log("Windows → Mac", await w.checkHistory());
    await w.closeView();
    await remote("open", { id: winId, identity: win.identity });
    await remote("take");
    console.log("Mac → Windows", await remote("checkHistory"));
    await remote("closeView");
    assert.equal((await remote("info")).hash, receipt);
    assert.equal((await w.info()).hash, receipt);
    assert.equal(await remote("visible"), false);
    assert.equal(await w.visible(), false);
    console.log("PASS bidirectional dense history, live input and search");
    return;
  }
  if (process.argv[8] === "--soak") {
    const { soak } = await import("./soak.mjs");
    return soak(one, remote, macId, Number(process.argv[9] ?? 35));
  }
  const mac = await remote("start"),
    win = await w.start();
  console.log("PASS existing PTYs");
  const macView = { identity: mac.identity, id: macId };
  if (["--reliability", "--echo"].includes(process.argv[8])) {
    const { observe, largeFile } = await import("./transfer-check.mjs");
    await observe(one);
    await remote("open", { identity: win.identity, id: winId });
    await remote("take");
    const prefix = "작성 중";
    let receipt = prefix;
    for (let i = 0; i < (process.argv[8] === "--echo" ? 40 : 8); i++) {
      const before = Date.now();
      const input = remote("input", Buffer.byteLength(receipt));
      const pasteBytes =
        Buffer.byteLength(receipt) +
        Buffer.byteLength(expected) -
        Buffer.byteLength(prefix) -
        2;
      const track = async () => {
        let first;
        while (Date.now() - before < 15000) {
          const seen = await w.info();
          if (!first && seen.bytes > Buffer.byteLength(receipt))
            first = Date.now();
          if (seen.bytes >= pasteBytes)
            return { firstMs: first - before, receiptMs: Date.now() - before };
          await new Promise((r) => setTimeout(r, 40));
        }
        throw Error("PTY observation timed out");
      };
      try {
        const [echo, actual] = await Promise.all([input, track()]);
        console.log("ECHO", i + 1, JSON.stringify({ ...echo, ...actual }));
      } catch (error) {
        console.log(
          "PTY bytes during failure",
          (await w.info()).bytes,
          "expected",
          pasteBytes,
        );
        console.log(
          "DIFF",
          await one.station.commands.mismatch(
            receipt + expected.slice(prefix.length, -2),
          ),
        );
        throw error;
      }
      receipt += expected.slice(prefix.length);
      try {
        await expect
          .poll(async () => (await w.info()).hash, { timeout: 10000 })
          .toBe(digest(receipt));
      } catch (error) {
        console.log("DIFF", await one.station.commands.mismatch(receipt));
        throw error;
      }
    }
    await remote("closeView");
    console.log("PASS repeated Windows PTY bytes", Buffer.byteLength(receipt));
    if (process.argv[8] === "--echo") return;
    const next = one.station.app.waitForEvent("window");
    await w.open(macView);
    await largeFile(remote, one, await next);
    assert.equal((await remote("info")).generation, mac.generation);
    await w.closeView();
    return;
  }
  console.log("Windows → Mac", await w.open(macView));
  await expect.poll(() => remote("live")).toBe(1);
  assert.equal(await w.live(), 0);
  await w.take();
  await w.input();
  await expect
    .poll(async () => (await remote("info")).hash, { timeout: 10000 })
    .toBe(digest(expected));
  console.log(
    "PASS Windows → Mac composition, long input and 150-line paste",
    Buffer.byteLength(expected),
  );
  third = await product();
  const t = third.commands;
  const thirdId = await t.join({
    text: personal ? await w.invite() : text,
    name: "Lab 3",
  });
  await expect.poll(async () => (await w.state()).requests.length).toBe(1);
  assert(await t.denied(macId));
  await w.approve(thirdId);
  await expect.poll(async () => (await remote("state")).devices.length).toBe(3);
  await expect.poll(async () => (await t.state()).devices.length).toBe(3);
  console.log("third → Mac", await t.open(macView));
  await t.conflict();
  await t.closeView();
  await remote("reclaim");
  await w.released();
  console.log("PASS third device and exclusive control");
  await w.closeView();
  assert.equal((await remote("info")).generation, mac.generation);
  console.log(
    "Mac → Windows",
    await remote("open", { identity: win.identity, id: winId }),
  );
  await remote("take");
  await expect.poll(() => w.live()).toBe(1);
  await expect.poll(() => remote("live")).toBe(0);
  await remote("input");
  await expect
    .poll(async () => (await w.info()).hash, { timeout: 10000 })
    .toBe(digest(expected));
  console.log("PASS reverse direction and input hash");
  const invitation = await w.share();
  await t.share();
  await t.pair(invitation);
  await w.confirm();
  await t.note();
  await remote("reply");
  await t.checkNote();
  console.log("PASS remote approval, read and send between isolated contacts");
  console.log(
    "PASS Mac → Windows → Mac file bytes",
    await remote("copy", await w.filesDir()),
  );
  await remote("closeView");
  await w.open(macView);
  await w.split();
  await remote("template");
  await w.restore();
  assert.equal((await remote("info")).generation, mac.generation);
  console.log("PASS template run and close");
  await remote("sshHost");
  await w.sshOpen();
  console.log("PASS stored SSH host, echo and close");
  await remote("windows");
  await w.count(2);
  await w.popout(mac.identity);
  await w.move(mac.identity);
  console.log("PASS independent popout, live window move and return");
  await w.inspectFiles();
  console.log("PASS split, close, new window sync, files, notes");
  await w.closeView();
  await w.open(macView);
  await w.take();
  await t.open(macView);
  await remote("rotate");
  await w.remove(thirdId);
  await t.revoked();
  await expect.poll(async () => (await t.state()).devices.length).toBe(0);
  assert(await t.denied(macId));
  assert.equal((await remote("state")).devices.length, 2);
  await remote("stop");
  await expect.poll(async () => (await w.state()).status).not.toBe("온라인");
  await w.submit();
  await expect
    .poll(async () => (await remote("info")).hash)
    .toBe(digest(expected + "\r"));
  assert.equal(await remote("visible"), false);
  assert.equal(await w.visible(), false);
  await w.closeWithButton();
  await expect.poll(() => remote("live")).toBe(0);
  console.log("PASS key rotation, removal, guide shutdown, hidden-window mode");
}
try {
  await run();
} finally {
  ssh.stdin.end();
  try {
    await third?.close();
  } finally {
    try {
      await one?.close();
    } finally {
      const [code] = await exit;
      assert.equal(code, 0);
      if (audit) assert((await audit()).passed, "Windows PTY still running");
    }
  }
}
