"use strict";
// Both endpoints are local. No address, user, password, trust store or desktop from the OS.
const net = require("node:net"),
  tls = require("node:tls"),
  path = require("node:path");
const { execFileSync } = require("node:child_process");
const { X509Certificate } = require("node:crypto");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const ip = "127.0.0.1";
const hex = (t) => Buffer.from(t, "hex");
const be16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
  return b;
};
const be32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};
const cat = (...a) => Buffer.concat(a);
const pf = hex("2018000100ff00ff00ff100800000000");
const banner = Buffer.from("RFB 003.008\n");
const req = hex("030000130ee000000000000100080003000000");
const cc = hex("030000130ed000001234000200080002000000");
function identity() {
  const pair = JSON.parse(
    execFileSync(
      "pwsh.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        path.join(__dirname, "identity.ps1"),
      ],
      { encoding: "utf8", windowsHide: true, timeout: 30000 },
    ),
  );
  return {
    ctx: tls.createSecureContext({ ...pair, minVersion: "TLSv1.2" }),
    cert: pair.cert,
    pin: new X509Certificate(pair.cert).fingerprint256,
  };
}
function socket(s) {
  s.on("error", () => {});
  s.setNoDelay(true);
  s.setTimeout(12000, () => s.destroy());
  return s;
}
// No consuming extra bytes at the cleartext -> TLS boundary.
async function read(s, n) {
  if (!Number.isInteger(n) || n < 0 || n > 64 * 1024 * 1024)
    throw Error("size");
  if (n === 0) return Buffer.alloc(0);
  const chunks = [];
  let remaining = n;
  while (remaining) {
    if (s.readableLength) {
      const part = s.read(Math.min(remaining, s.readableLength));
      if (part) {
        s.onLabRead?.(part.length);
        chunks.push(part);
        remaining -= part.length;
        continue;
      }
    }
    if (s.destroyed || s.readableEnded) throw Error("incomplete");
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        s.off("readable", ok);
        s.off("close", end);
        s.off("end", end);
        s.off("error", end);
      };
      const ok = () => {
        cleanup();
        resolve();
      };
      const end = () => {
        cleanup();
        reject(Error("incomplete"));
      };
      s.once("readable", ok);
      s.once("close", end);
      s.once("end", end);
      s.once("error", end);
    });
  }
  return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, n);
}
async function match(s, b) {
  if (!(await read(s, b.length)).equals(b)) throw Error("unexpected-response");
}
async function connect(port) {
  const s = socket(net.connect({ host: ip, port }));
  await once(s, "connect");
  return s;
}
async function listen(onSocket) {
  const all = new Set(),
    tasks = new Set(),
    errors = [];
  const server = net.createServer((s) => {
    if (s.remoteAddress !== ip) return s.destroy();
    socket(s);
    all.add(s);
    s.on("close", () => all.delete(s));
    const work = Promise.resolve()
      .then(() => onSocket(s))
      .catch((e) => {
        if (
          !["incomplete", "ECONNRESET", "EPIPE"].includes(e.code || e.message)
        )
          errors.push(e.message);
      })
      .finally(() => {
        tasks.delete(work);
        s.destroy();
      });
    tasks.add(work);
  });
  server.listen({ host: ip, port: 0, exclusive: true, backlog: 128 });
  await once(server, "listening");
  return {
    port: server.address().port,
    all,
    errors,
    async close() {
      const closed = once(server, "close");
      server.close();
      for (const s of all) s.destroy();
      await Promise.allSettled([...tasks]);
      await closed;
      for (let i = 0; i < 100 && all.size; i++) await wait(5);
      assert.equal(all.size, 0);
    },
  };
}
async function rfbHello(s, fail, stats) {
  s.write(banner);
  await match(s, banner);
  if (fail === "no-tls") {
    s.write(hex("0101"));
    return false;
  }
  s.write(hex("0113"));
  await match(s, hex("13"));
  s.write(hex("0002"));
  await match(s, hex("0002"));
  s.write(hex("000100000104"));
  await match(s, be32(260));
  s.write(hex("01"));
  return true;
}
async function clientHello(s, proto) {
  if (proto === "rdp") {
    s.write(req);
    const p = await read(s, 19);
    if (p[11] === 3) throw Error("negotiation-refused");
    if (p.readUInt32LE(15) !== 2) throw Error("nla-required");
    if (
      !p.subarray(0, 6).equals(cc.subarray(0, 6)) ||
      p[11] !== 2 ||
      p.readUInt16LE(13) !== 8
    )
      throw Error("unexpected-response");
    return;
  }
  await match(s, banner);
  s.write(banner);
  const list = await read(s, (await read(s, 1))[0]);
  if (!list.includes(19)) throw Error("vencrypt-required");
  s.write(hex("13"));
  await match(s, hex("0002"));
  s.write(hex("0002"));
  await match(s, hex("00"));
  await match(s, hex("0100000104"));
  s.write(be32(260));
  await match(s, hex("01"));
}
function rect(x, y, w, h, enc) {
  return cat(be16(x), be16(y), be16(w), be16(h), be32(enc));
}
function update(x, y, w, h, enc, data) {
  return cat(hex("00000001"), rect(x, y, w, h, enc), data);
}
function refresh(w, h, incremental = false) {
  return cat(Buffer.from([3, +incremental]), Buffer.alloc(4), be16(w), be16(h));
}
function resize(w, h) {
  return cat(
    hex("fb00"),
    be16(w),
    be16(h),
    hex("0100"),
    be32(0),
    Buffer.alloc(4),
    be16(w),
    be16(h),
    be32(0),
  );
}
function layout(w, h) {
  return cat(
    hex("01000000"),
    be32(0),
    Buffer.alloc(4),
    be16(w),
    be16(h),
    be32(0),
  );
}
function encodings(...types) {
  return cat(hex("0200"), be16(types.length), ...types.map(be32));
}
async function rfbServer(s, w, h) {
  s.write(be32(0));
  await match(s, hex("01"));
  s.write(cat(be16(w), be16(h), pf, be32(3), Buffer.from("lab")));
}
async function rfbClient(s) {
  await match(s, be32(0));
  s.write(hex("01"));
  let b = await read(s, 24);
  assert.deepEqual(b.subarray(4, 20), pf);
  if (b.readUInt32BE(20) > 4096) throw Error("name-limit");
  await read(s, b.readUInt32BE(20));
  return [b.readUInt16BE(0), b.readUInt16BE(2)];
}
async function secureClient(s, id, { name = "localhost", pin = id.pin } = {}) {
  const t = socket(
    tls.connect({
      socket: s,
      ca: id.cert,
      servername: name,
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
    }),
  );
  try {
    await once(t, "secureConnect");
    if (!t.authorized || t.getPeerCertificate().fingerprint256 !== pin)
      throw Error("pin-mismatch");
    return t;
  } catch (e) {
    t.destroy();
    throw e;
  }
}
async function secureServer(s, id) {
  const t = socket(
    new tls.TLSSocket(s, { isServer: true, secureContext: id.ctx }),
  );
  await Promise.race([
    once(t, "secure"),
    new Promise((_, bad) => t.once("close", () => bad(Error("incomplete")))),
  ]);
  return t;
}
module.exports = {
  assert,
  wait,
  ip,
  hex,
  be16,
  be32,
  cat,
  cc,
  req,
  banner,
  read,
  match,
  connect,
  listen,
  rfbHello,
  clientHello,
  rect,
  update,
  refresh,
  resize,
  layout,
  encodings,
  rfbServer,
  rfbClient,
  identity,
  secureServer,
  secureClient,
};
