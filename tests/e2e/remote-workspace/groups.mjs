// Loopback test for persistence and revocation across process boundaries.
// Uses disposable identities. Never imports an installed profile or prints invites.
import { build } from "esbuild";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { createSocket } from "node:dgram";
import { randomBytes } from "node:crypto";
import readline from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { guideArtifact } from "./guide.mjs";
const guidePath = await guideArtifact();
const testUI = process.argv.includes("--ui");
const root = path.resolve("release/checks");
await fs.mkdir(root, { recursive: true });
const dir = await fs.mkdtemp(path.join(root, "remote-groups-"));
const clients = [],
  servers = [];
const vault = {
  encryptString: (s) => Buffer.from(s),
  decryptString: (v) => v.toString(),
  isEncryptionAvailable: () => true,
};
async function until(check, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (!check()) {
    if (Date.now() > deadline) throw Error("Timeout: " + check.toString());
    await delay(25);
  }
}
async function guide(name, requestedPort = 0) {
  const s = createServer();
  s.listen(requestedPort, "127.0.0.1");
  await once(s, "listening");
  const { port } = s.address();
  await new Promise((resolve) => s.close(resolve));
  const p = spawn(
    process.execPath,
    [guidePath, "127.0.0.1", String(port), path.join(dir, name)],
    {
      windowsHide: true,
      stdio: ["pipe", "pipe", "inherit"],
      env: {
        ...process.env,
        PASSPORT_BIND: "127.0.0.1",
        PASSPORT_STUN: "self",
      },
    },
  );
  const done = once(p, "close");
  p.stdin.on("error", (error) => {
    if (error.code !== "EPIPE") throw error;
  });
  servers.push(async () => {
    if (p.stdin.writable) p.stdin.end("quit\n");
    await done;
  });
  const lines = readline
    .createInterface({ input: p.stdout })
    [Symbol.asyncIterator]();
  const nextKey = async () => {
    for (;;) {
      const { value, done } = await lines.next();
      if (done) throw Error("Guide stopped");
      if (value.startsWith("passport1.")) return value;
    }
  };
  const key = await nextKey();
  return {
    key,
    port,
    async crash() {
      p.kill("SIGKILL");
      await done;
    },
    async openUI() {
      p.stdin.write("ui\n");
      for (;;) {
        const { value, done } = await lines.next();
        if (done) throw Error("Guide stopped");
        if (value.startsWith("관리 화면 ")) return value.split(" ").at(-1);
      }
    },
    rotate: async () => {
      p.stdin.write("rotate\n");
      return nextKey();
    },
  };
}
try {
  await build({
    entryPoints: ["src/main/remote/group.ts"],
    outdir: dir,
    entryNames: "[name]",
    bundle: true,
    format: "cjs",
    platform: "node",
    outExtension: { ".js": ".cjs" },
  });
  const { Group } = createRequire(import.meta.url)(path.join(dir, "group.cjs"));
  function create(name, key, storage = vault) {
    const g = new Group(
      path.join(dir, name + ".device"),
      storage,
      () => {},
      () => {},
    );
    clients.push(g);
    const labels = { A: "사무실 PC", B: "MacBook Air", C: "Mac mini" };
    if (key) g.join(key, testUI ? labels[name] || name : name);
    else g.start();
    return g;
  }
  const main = await guide("main");
  const a = create("A", main.key);
  await until(() => a.snapshot().devices.length === 1);
  const personal = process.argv.includes("--accounts")
    ? await (
        await import("./accounts.mjs")
      ).checkAccounts({ guide: main, create, until, other: a })
    : undefined;
  const udp = createSocket("udp4");
  try {
    const tx = randomBytes(12);
    const reply = once(udp, "message", { signal: AbortSignal.timeout(3000) });
    udp.send(
      Buffer.concat([Buffer.from("000100002112a442", "hex"), tx]),
      main.port,
      "127.0.0.1",
    );
    const [packet] = await reply;
    assert.equal(packet.readUInt16BE(0), 0x0101);
    assert(packet.subarray(8, 20).equals(tx));
    assert.equal(packet.readUInt16BE(20), 0x0020);
    assert.equal(packet.readUInt16BE(26) ^ 0x2112, udp.address().port);
    assert.equal(packet.readUInt32BE(28) ^ 0x2112a442, 0x7f000001);
  } finally {
    udp.close();
  }
  console.log("PASS authenticated-address IPv4 STUN binding");
  let b = create("B", main.key);
  await until(() => a.snapshot().requests.length === 1);
  assert(!b.available(a.id));
  a.manage("approve", b.id);
  await until(() => b.available(a.id));
  const id = b.id;
  // Simulate a second process opening the same local registration. The
  // displaced process must regain the unchanged roster on manual retry.
  const duplicate = create("B");
  await until(() => duplicate.available(a.id) && !b.snapshot().serverOnline);
  assert.match(b.snapshot().status, /다른 세션/);
  assert(!b.active(a.id));
  duplicate.stop();
  await until(() => !a.available(id));
  b.reconnect();
  await until(() => a.available(id) && b.available(a.id));
  assert.equal(b.id, id);
  assert.equal(a.snapshot().requests.length, 0);
  console.log(
    "PASS duplicate session releases control and original device can reconnect",
  );
  const settings = {
    ac: "connected",
    battery: "always",
    limit: 30,
    wake: true,
  };
  b.setOptions(true, settings);
  assert.deepEqual(b.snapshot().power, settings);
  assert.equal(a.snapshot().power.battery, "off");
  assert.throws(() => b.setOptions(false, { ...settings, limit: 22 }));
  assert(b.receiving);
  b.stop();
  await until(() => !a.available(id));
  const c = create("C", main.key);
  await until(() => a.snapshot().requests.some((m) => m.id === c.id));
  a.manage("approve", c.id);
  await until(() => c.available(a.id));
  let rotated;
  if (testUI) {
    const waiting = create("노트북", main.key);
    await until(() => a.snapshot().requests.some((d) => d.id === waiting.id));
    const { checkAdmin } = await import("./guide-ui.mjs");
    rotated = await checkAdmin(await main.openUI(), main.key, dir);
    await until(() => a.snapshot().requests.length === 0);
    assert(!a.available(waiting.id) && a.available(c.id));
    waiting.stop();
  } else {
    rotated = await main.rotate();
  }
  assert(main.key !== rotated);
  const leaked = create("D", main.key);
  await until(() => leaked.snapshot().status.includes("만료"));
  assert(!a.available(leaked.id));
  b = create("B");
  await until(() => b.available(c.id));
  assert.equal(b.id, id);
  assert.deepEqual(b.snapshot().power, settings);
  assert.equal(b.snapshot().devices.length, 3);
  assert(
    !JSON.parse(await fs.readFile(path.join(dir, "B.device"), "utf8")).token,
  );
  const other = await guide("other");
  const outside = create("E", other.key);
  await until(() => outside.snapshot().devices.length === 1);
  assert(!outside.available(a.id) && !a.available(outside.id));
  assert.throws(() => b.relocate(other.key));
  const pending = create("F", rotated);
  await until(() => b.snapshot().requests.some((m) => m.id === pending.id));
  b.manage("reject", pending.id);
  await until(() => pending.snapshot().status.includes("거절"));
  c.stop();
  b.stop();
  const saved = path.join(dir, "B.device");
  const legacy = JSON.parse(await fs.readFile(saved, "utf8"));
  delete legacy.power;
  legacy.awake = false;
  await fs.writeFile(saved, JSON.stringify(legacy));
  a.manage("remove", c.id);
  await until(() => a.snapshot().devices.length === 2);
  const lost = create("C");
  b = create("B");
  await until(
    () => lost.snapshot().status.includes("해제") && b.available(a.id),
  );
  assert(!lost.active(a.id) && !b.active(c.id));
  assert.equal(b.snapshot().devices.length, 2);
  assert.deepEqual(b.snapshot().power, {
    ac: "off",
    battery: "off",
    limit: 20,
    wake: false,
  });
  console.log("PASS device power settings, isolation, restart and migration");
  // A revocation must end access even when a locked keychain prevents
  // persisting the updated roster. Keep already trusted, unrelated peers.
  let unlocked = true;
  const guarded = create("G", rotated, {
    ...vault,
    isEncryptionAvailable: () => unlocked,
  });
  await until(() => a.snapshot().requests.some((m) => m.id === guarded.id));
  a.manage("approve", guarded.id);
  await until(() => guarded.available(b.id) && guarded.available(a.id));
  unlocked = false;
  a.manage("remove", b.id);
  await until(() => !guarded.available(b.id));
  assert(!guarded.active(b.id), "revocation delayed by locked storage");
  assert(guarded.active(a.id));
  unlocked = true;
  await until(() => guarded.available(a.id));
  assert(!guarded.active(b.id));
  guarded.stop();
  const restored = create("G");
  await until(() => restored.available(a.id));
  assert(!restored.active(b.id));
  console.log("PASS locked storage revocation, retry and restart");
  if (process.argv.includes("--recovery")) {
    await main.crash();
    await until(() => !restored.available(a.id));
    assert(restored.active(a.id));
    const restart = await guide("main", main.port);
    assert(restart.key === rotated);
    if (personal) {
      await until(() => personal.snapshot().serverOnline);
      assert.equal(personal.snapshot().accountName, "개인 작업실");
      assert(!personal.active(a.id) && !a.active(personal.id));
      console.log("PASS multiple accounts persisted across guide restart");
    }
    await until(() => restored.available(a.id) && a.available(restored.id));
    assert(!restored.active(b.id));
    console.log("PASS client reconnect after guide crash with original group");
    const healthy = restored.socket;
    restored.checkAfterDisconnect();
    const probe = restored.probe;
    assert(probe);
    restored.checkAfterDisconnect();
    assert.equal(restored.probe, probe);
    await until(() => !restored.probe);
    assert.equal(restored.socket, healthy);
    healthy.pause();
    let wasAvailableAtDestroy;
    const destroy = healthy.destroy.bind(healthy);
    healthy.destroy = (...args) => {
      const result = destroy(...args);
      wasAvailableAtDestroy ??= restored.available(a.id);
      return result;
    };
    const lost = Date.now();
    restored.checkAfterDisconnect();
    await until(() => healthy.destroyed, 6000);
    assert.equal(wasAvailableAtDestroy, false);
    await until(() => restored.available(a.id) && a.available(restored.id));
    assert.notEqual(restored.socket, healthy);
    assert(!restored.active(b.id));
    assert(Date.now() - lost < 6000, "Stalled guide recovery took six seconds");
    console.log(
      "PASS direct loss with stalled guide, same device",
      Date.now() - lost,
      "ms",
    );
    // The fixture alone stops reading. Writes and the OS network stay up.
    const old = restored.socket;
    old.pause();
    const at = Date.now();
    await until(() => old.destroyed && restored.socket !== old, 18000);
    assert(restored.active(a.id));
    await until(() => restored.available(a.id) && a.available(restored.id));
    assert(
      Date.now() - at < 20000,
      "One-way guide recovery took twenty seconds",
    );
    console.log(
      "PASS one-way silence and automatic reconnect",
      Date.now() - at,
      "ms",
    );
  }
  console.log(
    "PASS persisted device identity, offline additions and removals, rotated and leaked keys, rejected join and isolated groups",
  );
} finally {
  for (const c of clients) c.stop();
  for (const shutdown of servers) await shutdown();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
