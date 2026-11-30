import { it, expect, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  pasteTextLimit,
  pasteStart,
  pasteEnd,
} from "../src/shared/terminal-input";
import { sshFixture } from "./fixtures/ssh-server";
import { emptyDocument, hostSchema, type Secret } from "../src/shared/model";
import { connectSSH, Sessions } from "../src/main/ssh";
import { Files, LocalAdapter } from "../src/main/files";
import { Transfers } from "../src/main/transfers";
import type { Store } from "../src/main/store";
import type { Algorithms, ClientChannel } from "ssh2";
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});
it("authenticates with a passphrase-protected PEM key and rejects a wrong passphrase", async () => {
  const { host, store, server } = await setup();
  const secret: Secret = {
    type: "key",
    password: "",
    privateKey: server.encryptedKey,
    passphrase: "test-key-passphrase",
  };
  const client = await connectSSH(host, secret, store, async () => true);
  client.end();
  await expect(
    connectSSH(
      host,
      { ...secret, passphrase: "incorrect" },
      store,
      async () => true,
    ),
  ).rejects.toThrow();
});
async function setup(algorithms?: Algorithms) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "passport-ssh-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  const server = await sshFixture(root, algorithms);
  cleanups.push(() => server.close());
  const host = hostSchema.parse({
    id: randomUUID(),
    name: "test",
    address: "127.0.0.1",
    port: server.port,
    username: "tester",
  });
  const known = new Map<string, string>();
  const document = emptyDocument();
  document.hosts = [host];
  const store = {
    fingerprint: (address: string, port: number) =>
      known.get(`${address}:${port}`),
    trust: (address: string, port: number, fingerprint: string) => {
      const key = `${address}:${port}`;
      if (!known.has(key)) known.set(key, fingerprint);
    },
    read: () => document,
  } as unknown as Store;
  const secret: Secret = {
    type: "password",
    password: "test-only-password",
    privateKey: "",
    passphrase: "",
  };
  return { root, server, host, store, secret, known, document };
}
it.each(["diffie-hellman-group14-sha1", "diffie-hellman-group1-sha1"] as const)(
  "requires explicit opt-in for %s and retains authentication and fingerprint checks",
  async (kex) => {
    const { host, store, secret, known, server } = await setup({
      kex: [kex],
      serverHostKey: ["ssh-rsa"],
      cipher: ["aes128-ctr"],
      hmac: ["hmac-sha1"],
    });
    // Hosts saved by 0.3.2 can still contain the old disabled flag.
    const saved = hostSchema.parse({ ...host, legacySSH: false });
    expect(saved).not.toHaveProperty("legacySSH");
    await expect(connectSSH(saved, secret, store, async () => true)).rejects.toThrow("키 교환");
    saved.allowLegacyKex = true;
    const client = await connectSSH(saved, secret, store, async () => true);
    expect(server.negotiated.at(-1)?.kex).toBe(kex);
    expect(known.size).toBe(1);
    client.end();
    await expect(
      connectSSH(
        saved,
        { ...secret, password: "incorrect" },
        store,
        async () => true,
      ),
    ).rejects.toThrow(/authentication/i);
    known.set(`${host.address}:${host.port}`, "SHA256:wrong");
    await expect(
      connectSSH(saved, secret, store, async () => true),
    ).rejects.toThrow("키가 변경");
  },
);
it("preserves the pin registered while first-key approval is pending", async () => {
  const { host, store, secret, known } = await setup();
  await expect(connectSSH(host, secret, store, async () => {
    store.trust(host.address, host.port, "SHA256:previous");
    return true;
  })).rejects.toThrow("키가 변경");
  expect([...known.values()]).toEqual(["SHA256:previous"]);
});
it("prefers modern key exchange when the server offers both modern and legacy algorithms", async () => {
  const { host, store, secret, server } = await setup({
    kex: ["diffie-hellman-group1-sha1", "curve25519-sha256"],
  });
  const client = await connectSSH({ ...host, allowLegacyKex: true }, secret, store, async () => true);
  expect(server.negotiated.at(-1)?.kex).toBe("curve25519-sha256");
  client.end();
});
it("confirms a first fingerprint and blocks changed keys", async () => {
  const { host, store, secret, known } = await setup();
  let confirmations = 0;
  const client = await connectSSH(host, secret, store, async () => {
    confirmations++;
    return true;
  });
  client.end();
  expect(confirmations).toBe(1);
  expect(known.size).toBe(1);
  known.set(`${host.address}:${host.port}`, "SHA256:wrong");
  await expect(
    connectSSH(host, secret, store, async () => true),
  ).rejects.toThrow("키가 변경");
});
it("automatically registers only the first key when confirmation is disabled and still blocks changed keys", async () => {
  const { host, store, secret, known, document } = await setup();
  document.settings.confirmNewHostKeys = false;
  const confirm = async () => {
    throw new Error("The confirmation dialog must not open");
  };
  const first = await connectSSH(host, secret, store, confirm);
  first.end();
  expect(known.size).toBe(1);
  document.settings.confirmNewHostKeys = true;
  const second = await connectSSH(host, secret, store, confirm);
  second.end();
  document.settings.confirmNewHostKeys = false;
  known.set(`${host.address}:${host.port}`, "SHA256:wrong");
  await expect(connectSSH(host, secret, store, confirm)).rejects.toThrow(
    "키가 변경",
  );
});
it("opens an interactive SSH terminal and routes output and input", async () => {
  const { host, store, secret, server } = await setup();
  const output: string[] = [];
  const manager = new Sessions(
    store,
    async () => true,
    (e) => {
      if (e.kind === "output") {
        output.push(e.data);
        manager.ack(e.id, e.bytes);
      }
    },
  );
  cleanups.push(async () => manager.closeAll());
  const id = randomUUID();
  await manager.open(id, host, secret);
  manager.input(id, "hello");
  for (let n = 0; n < 100 && !output.join("").includes("hello"); n++)
    await new Promise((r) => setTimeout(r, 20));
  expect(output.join("")).toContain("테스트 서버");
  expect(server.input.join("")).toBe("hello");
  manager.resize(id, 120, 40);
  manager.close(id);
  expect(manager.sessions.size).toBe(0);
});
it("reduces PTY receive credit under pressure and restores it after the reader catches up", async () => {
  const { host, store, secret, server } = await setup();
  const client = await connectSSH(host, secret, store, async () => true);
  try {
    const open = (pty: boolean) =>
      new Promise<ClientChannel>((resolve, reject) =>
        client.shell(pty ? { term: "xterm" } : false, (err, stream) =>
          err ? reject(err) : resolve(stream),
        ),
      );
    const tty = await open(true);
    const peer = server.shells[0];
    const plain = await open(false);
    const bulkWindow = 2 * 1024 ** 2,
      ttyWindow = 256 * 1024;
    expect(plain.readableHighWaterMark).toBe(bulkWindow);
    expect(tty.readableHighWaterMark).toBe(ttyWindow);
    expect(tty.stderr.readableHighWaterMark).toBe(ttyWindow);
    expect(tty.writableHighWaterMark).toBe(bulkWindow);
    tty.resume();
    const credit = () => (tty.incoming as { window: number }).window;
    const transfer = async (size: number, pressure: boolean) => {
      const payload = randomBytes(size);
      const received: Buffer[] = [];
      let count = 0;
      await new Promise<void>((resolve) => {
        const read = (chunk: Buffer) => {
          if (pressure) {
            tty.pause();
            tty.resume();
          }
          received.push(chunk);
          count += chunk.length;
          if (count >= size) {
            tty.stderr.off("data", read);
            resolve();
          }
        };
        tty.stderr.on("data", read);
        peer.stderr.write(payload);
      });
      expect(Buffer.concat(received).equals(payload)).toBe(true);
    };
    await transfer(2 * bulkWindow, true);
    expect(credit()).toBeLessThanOrEqual(ttyWindow);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await transfer(ttyWindow, false);
    expect(credit()).toBeGreaterThan(ttyWindow);
  } finally {
    client.end();
  }
});

it("bounds stalled SSH paste input and preserves two 4 MiB messages through resume", async () => {
  const { host, store, secret, server } = await setup();
  const manager = new Sessions(
    store,
    async () => true,
    (event) => {
      if (event.kind === "output") manager.ack(event.id, event.bytes);
    },
  );
  cleanups.push(async () => manager.closeAll());
  const id = randomUUID();
  await manager.open(id, host, secret);
  const stream = server.shells[0];
  stream.removeAllListeners("data");
  stream.pause();
  const unit = "한글💻e\u0301";
  const body =
    unit.repeat(Math.floor(pasteTextLimit / Buffer.byteLength(unit))) +
    "a".repeat(pasteTextLimit % Buffer.byteLength(unit));
  const framed = pasteStart + body + pasteEnd;
  const expected = createHash("sha256")
    .update(framed)
    .update(framed)
    .digest("hex");
  const received = createHash("sha256");
  let bytes = 0;
  stream.on("data", (data: Buffer) => {
    bytes += data.length;
    received.update(data);
  });
  manager.paste(id, body, true, manager.sessions.get(id)!.generation);
  manager.paste(id, body, true, manager.sessions.get(id)!.generation);
  expect(() => manager.input(id, "extra")).toThrow("대기 용량");
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(manager.inputBusy(id)).toBe(true);
  expect(bytes).toBe(0);
  stream.resume();
  await expect
    .poll(() => bytes, { timeout: 10000 })
    .toBe(Buffer.byteLength(framed) * 2);
  expect(received.digest("hex")).toBe(expected);
  await expect.poll(() => manager.inputBusy(id)).toBe(false);
});
it("runs a startup command once and never repeats it after automatic reconnect", async () => {
  const { host, store, secret, server } = await setup();
  const manager = new Sessions(
    store,
    async () => true,
    (e) => {
      if (e.kind === "output") manager.ack(e.id, e.bytes);
    },
  );
  cleanups.push(async () => manager.closeAll());
  const id = randomUUID();
  await manager.open(
    id,
    { ...host, autoReconnect: true },
    secret,
    "STARTUP_ONCE",
  );
  for (let n = 0; n < 100 && !server.input.length; n++)
    await new Promise((r) => setTimeout(r, 20));
  expect(server.input.join("")).toBe("STARTUP_ONCE\r");
  const oldClient = manager.sessions.get(id)!.client!;
  const oldGeneration = manager.sessions.get(id)!.generation;
  server.shells[0].close();
  for (let n = 0; n < 200 && server.shells.length < 2; n++)
    await new Promise((r) => setTimeout(r, 20));
  expect(server.shells.length).toBe(2);
  for (
    let n = 0;
    n < 100 && manager.sessions.get(id)?.status !== "connected";
    n++
  )
    await new Promise((r) => setTimeout(r, 20));
  expect(manager.sessions.get(id)?.status).toBe("connected");
  expect(manager.sessions.get(id)?.generation).not.toBe(oldGeneration);
  oldClient.emit("error", new Error("late error from the previous connection"));
  expect(manager.sessions.get(id)?.status).toBe("connected");
  manager.input(id, "AFTER_RECONNECT");
  for (
    let n = 0;
    n < 100 && !server.input.join("").includes("AFTER_RECONNECT");
    n++
  )
    await new Promise((r) => setTimeout(r, 20));
  expect(server.input.join("")).toBe("STARTUP_ONCE\rAFTER_RECONNECT");
});
it("decodes independent UTF-8 stdout and stderr chunks without corrupting either stream", async () => {
  const { host, store, secret, server } = await setup();
  let output = "";
  const manager = new Sessions(
    store,
    async () => true,
    (event) => {
      if (event.kind === "output") {
        output += event.data;
        manager.ack(event.id, event.bytes, event.generation);
      }
    },
  );
  cleanups.push(async () => manager.closeAll());
  const id = randomUUID();
  await manager.open(id, host, secret);
  await expect.poll(() => output).toContain("테스트 서버");
  output = "";
  const korean = Buffer.from("한"),
    emoji = Buffer.from("💻");
  server.shells[0].write(korean.subarray(0, 2));
  server.shells[0].stderr.write(emoji.subarray(0, 2));
  server.shells[0].write(korean.subarray(2));
  server.shells[0].stderr.write(emoji.subarray(2));
  await expect.poll(() => output).toBe("한💻");
});

it("streams local → SFTP → a different SFTP connection and changes permissions", async () => {
  const { host, store, secret, root } = await setup();
  await fs.mkdir(path.join(root, "source"));
  await fs.mkdir(path.join(root, "target"));
  await fs.mkdir(path.join(root, "second"));
  const data = randomBytes(1024 * 1024);
  await fs.writeFile(path.join(root, "source", "한글 file.bin"), data);
  const files = new Files(store, async () => true);
  cleanups.push(async () => files.closeAll());
  const a = new LocalAdapter();
  files.adapters.set(a.endpoint.id, a);
  const b = await files.open(host, secret),
    c = await files.open(host, secret);
  const transfers = new Transfers(files, () => {});
  const wait = async (id: string) => {
    for (let n = 0; n < 1000; n++) {
      const j = transfers.jobs.get(id)!;
      if (!["running", "queued"].includes(j.state)) {
        expect(j.error).toBeUndefined();
        expect(j.state).toBe("completed");
        return;
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("timeout");
  };
  const first = transfers.add({
    source: a.endpoint.id,
    destination: b.id,
    paths: [path.join(root, "source", "한글 file.bin")],
    target: "/target",
    conflict: "skip",
  });
  await wait(first.id);
  const second = transfers.add({
    source: b.id,
    destination: c.id,
    paths: ["/target/한글 file.bin"],
    target: "/second",
    conflict: "skip",
  });
  await wait(second.id);
  expect(await fs.readFile(path.join(root, "second", "한글 file.bin"))).toEqual(
    data,
  );
  await fs.chmod(path.join(root, "second", "한글 file.bin"), 0o2644);
  await files.action(
    c.id,
    "chmod",
    ["/second/한글 file.bin"],
    undefined,
    0o600,
  );
  if (process.platform !== "win32")
    expect(
      (await fs.stat(path.join(root, "second", "한글 file.bin"))).mode & 0o7777,
    ).toBe(0o2600);
}, 30000);
