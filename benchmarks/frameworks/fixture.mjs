import { probeSchedule, BLOCK } from "./schedule.mjs";
import { randomBytes, createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import ssh2 from "ssh2";

function outputBlock() {
  const line = Buffer.from("\x1b[32m한글🙂e\u0301 terminal output\x1b[0m\r\n");
  const block = Buffer.alloc(BLOCK, 32);
  for (let i = 0; i + line.length <= BLOCK - 2; i += line.length)
    line.copy(block, i);
  block.write("\r\n", BLOCK - 2);
  return block;
}
const block = outputBlock();
export function checkedHostKey(generate = () => ssh2.utils.generateKeyPairSync("ed25519"), parse = ssh2.utils.parseKey) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const pair = generate();
    const parsed = parse(pair.private);
    if (!(parsed instanceof Error)) return pair;
    if (!parsed.message.includes("Malformed OpenSSH private key") || attempt === 4) throw parsed;
  }
}
export async function fixture(dir) {
  const key = checkedHostKey(),
    user = "lab" + randomBytes(8).toString("hex");
  const clients = new Set();
  const server = new ssh2.Server({ hostKeys: [key.private] }, (client) => {
    clients.add(client);
    client.on("error", () => {});
    client.once("close", () => clients.delete(client));
    client.on("authentication", (a) =>
      a.username === user && a.method === "none" ? a.accept() : a.reject(),
    );
    client.on("ready", () =>
      client.on("session", (accept) => {
        const session = accept();
        let dimensions;
        let sizeChanged;
        session.on("pty", (yes, _no, info) => {
          dimensions = info;
          yes?.();
        });
        session.on("window-change", (yes, _no, info) => {
          dimensions = info;
          yes?.();
          sizeChanged?.();
        });
        session.on("shell", (yes) => {
          const ch = yes();
          let wire = 0,
            buffer = Buffer.alloc(0),
            remaining = 0,
            hash,
            streaming = false,
            closed = false;
          const abort = new AbortController();
          ch.once("close", () => {
            closed = true;
            abort.abort();
          });
          ch.on("error", () => {
            closed = true;
            abort.abort();
          });
          function send(data) {
            wire += Buffer.byteLength(data);
            return ch.write(data);
          }
          sizeChanged = () =>
            send("SIZE_" + dimensions.cols + "x" + dimensions.rows + "!\r\n");
          send("LAB_READY\r\n");
          if (dimensions) sizeChanged();
          async function flood(total, rate, tag) {
            if (streaming) throw Error("concurrent flood");
            streaming = true;
            let sent = 0,
              milestone = 0;
            const offsets = rate ? [] : probeSchedule(total, 0);
            const start = performance.now();
            while (sent < total && !closed) {
              const n = Math.min(
                block.length - (sent % block.length),
                total - sent,
                (offsets[milestone] ?? total) - sent,
              );
              if (
                !send(
                  block.subarray(
                    sent % block.length,
                    (sent % block.length) + n,
                  ),
                )
              ) {
                await once(ch, "drain", { signal: abort.signal });
              }
              sent += n;
              if (sent === offsets[milestone]) {
                send("\x1b]787;" + tag + ":" + milestone + "\x07");
                milestone++;
              }
              if (rate) {
                const delay =
                  (sent / rate) * 1000 - (performance.now() - start);
                if (delay > 0) await sleep(delay);
              }
            }
            streaming = false;
            if (!closed)
              send("\x1b[5;1H\x1b[2KEND_" + tag + "_" + sent + "\r\n");
          }

          ch.on("data", (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length) {
              if (remaining) {
                const n = Math.min(remaining, buffer.length);
                hash.update(buffer.subarray(0, n));
                buffer = buffer.subarray(n);
                remaining -= n;
                if (!remaining) send("HASH_" + hash.digest("hex") + "\r\n");
                continue;
              }
              const i = buffer.indexOf(10);
              if (i < 0) {
                if (buffer.length > 512) ch.destroy();
                return;
              }
              const [op, a, b, c] = buffer
                .subarray(0, i)
                .toString()
                .trim()
                .split(" ");
              buffer = buffer.subarray(i + 1);
              if (
                op === "P" &&
                /^p\d+$/.test(a) &&
                (b === undefined || /^[1-4]$/.test(b))
              )
                send(
                  "\x1b[5;r\x1b[" + (b || 1) + ";1H\x1b[2K" + a + "!\x1b[5;1H",
                );
              else if (
                op === "F" &&
                /^\d+$/.test(a) &&
                +a <= 2 ** 30 &&
                [0, 102400].includes(+b) &&
                /^s\d+$/.test(c)
              )
                void flood(+a, +b, c).catch(() => ch.destroy());
              else if (op === "HASH" && +a === 4 * 1024 ** 2) {
                remaining = +a;
                hash = createHash("sha256");
              } else if (op === "COUNT") {
                send("WIRE_" + wire + "!\r\n");
              } else if (op === "ECHO") send(a + "\r\n");
              else ch.destroy();
            }
          });
        });
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port,
    hosts = path.join(dir, "known_hosts");
  await fs.writeFile(
    hosts,
    "[127.0.0.1]:" + port + " " + key.public.trim() + "\n",
    { mode: 0o600 },
  );
  const ssh = [
    process.platform === "win32"
      ? path.join(process.env.SystemRoot, "System32/OpenSSH/ssh.exe")
      : "/usr/bin/ssh",
    "-F",
    "none",
    "-T",
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    'UserKnownHostsFile="' + hosts.replaceAll("\\", "/") + '"',
    "-o",
    "GlobalKnownHostsFile=none",
    "-p",
    String(port),
    user + "@127.0.0.1",
  ];
  return {
    ssh,
    close: async () => {
      for (const c of clients) c.end();
      await new Promise((r) => server.close(r));
    },
  };
}
