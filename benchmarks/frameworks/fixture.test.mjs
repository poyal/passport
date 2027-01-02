import { probeSchedule } from "./schedule.mjs";
import { isNativeKoreanComposition } from "./korean-input.mjs";
import { pastePayload, pasteBytes } from "./payload.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { checkedHostKey, fixture } from "./fixture.mjs";
test("fixture retries a rejected generated host key before starting the server", () => {
  let count = 0;
  const generate = () => ({private: String(++count), public: "fixture"});
  const pair = checkedHostKey(generate, value => value === "1" ? new Error("Malformed OpenSSH private key") : {});
  assert.equal(pair.private, "2");
  assert.throws(() => checkedHostKey(generate, () => new Error("unsupported key type")), /unsupported key type/);
});
test("manual IME gate recognizes native Korean updates from Chromium and WebKit", () => {
  const chromium = { type: "compositionupdate", data: "확", isTrusted: true };
  const webkit = { type: "beforeinput", inputType: "insertReplacementText", data: "확", isTrusted: true };
  assert.equal(isNativeKoreanComposition(chromium), true);
  assert.equal(isNativeKoreanComposition(webkit), true);
  assert.equal(isNativeKoreanComposition({ ...chromium, isTrusted: false }), false);
  assert.equal(isNativeKoreanComposition({ ...webkit, inputType: "insertFromPaste" }), false);
});
test(
  "system OpenSSH receives ordered probes, exact bytes and 4 MiB digest",
  { timeout: 45000 },
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "framework-ssh-"));
    let f, child;
    try {
      f = await fixture(dir);
      child = spawn(f.ssh[0], f.ssh.slice(1), {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      let raw = Buffer.alloc(0),
        errors = "";
      child.stdout.on("data", (b) => (raw = Buffer.concat([raw, b])));
      child.stderr.on("data", (b) => (errors += b.toString()));
      async function until(marker) {
        for (let i = 0; i < 500 && !raw.includes(marker); i++) {
          if (child.exitCode != null)
            throw Error("SSH exit " + child.exitCode + " " + errors);
          await new Promise((r) => setTimeout(r, 10));
        }
        assert(raw.includes(marker), "missing " + marker + " " + errors);
      }
      await until("LAB_READY");
      child.stdin.write("P p7\nF 20480 0 s3\n");
      await until("END_s3_20480");
      assert(raw.includes("p7!"));
      const prefix = "p7!\x1b[5;1H",
        suffix = "\x1b[5;1H\x1b[2KEND_";
      const wire = raw.toString("latin1").split(prefix)[1].split(suffix)[0];
      let position = 0,
        previous = 0;
      const offsets = [];
      const marker = /\x1b\]787;s3:(\d+)\x07/g;
      for (const m of wire.matchAll(marker)) {
        position += m.index - previous;
        offsets.push(position);
        assert.equal(Number(m[1]), offsets.length - 1);
        previous = m.index + m[0].length;
      }
      assert.deepEqual(offsets, probeSchedule(20480, 0));
      const payload = Buffer.from(wire.replace(marker, ""), "latin1");
      assert.equal(payload.length, 20480);
      new TextDecoder("utf-8", { fatal: true }).decode(payload);

      const data = Buffer.from(pastePayload());
      assert.equal(data.length, pasteBytes);
      child.stdin.write("HASH " + data.length + "\n");
      child.stdin.write(data);
      await until("HASH_" + createHash("sha256").update(data).digest("hex"));
      const bytes = raw.length;
      child.stdin.write("COUNT\n");
      await until("WIRE_" + bytes + "!");
    } finally {
      if (child && child.exitCode === null) {
        const exited = once(child, "exit");
        child.kill();
        await exited;
      }
      await f?.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  },
);
