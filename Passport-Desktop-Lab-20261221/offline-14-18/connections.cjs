"use strict";
const {
  assert,
  wait,
  cc,
  req,
  hex,
  read,
  match,
  listen,
  connect,
  rfbHello,
  clientHello,
  update,
  refresh,
  encodings,
  rfbServer,
  rfbClient,
  identity,
  secureServer,
  secureClient,
} = require("./wire.cjs");
const { performance } = require("node:perf_hooks");
const fs = require("node:fs"),
  path = require("node:path");
const request = refresh(16, 16);
const frame = update(0, 0, 16, 16, 0, Buffer.alloc(1024, 13));
const press = hex("04010000000000610400000000000061050100020003050000020003");
const tests = [];
async function attempt(proto, mode, id) {
  const stats = {
    proto,
    mode,
    connections: 0,
    frames: 0,
    keys: 0,
    pointers: 0,
  };
  const rdp = proto === "rdp",
    fail = mode === "timeout" || mode === "cancel";
  const host = await listen(async (raw) => {
    stats.connections++;
    if (mode === "refused") return;
    if (fail) {
      await wait(510);
      return;
    }
    if (rdp) {
      await match(raw, req);
      if (mode === "denied") {
        raw.write(hex("030000130ed000001234000300080005000000"));
        await wait(25);
        return;
      }
      if (mode === "downgrade") {
        const p = Buffer.from(cc);
        p[15] = 1;
        raw.write(p);
        await wait(25);
        return;
      }
      if (mode === "cut") {
        raw.write(cc.subarray(0, 7));
        await wait(25);
        return;
      }
      raw.write(cc.subarray(0, 5));
      await wait(mode === "delay" ? 95 : 1);
      raw.write(cc.subarray(5));
    } else {
      if (mode === "cut") {
        raw.write("RFB 003.");
        await wait(25);
        return;
      }
      if (mode === "delay") await wait(95);
      if (!(await rfbHello(raw, mode === "downgrade" ? "no-tls" : undefined)))
        return;
    }
    const t = await secureServer(raw, id);
    try {
      if (["name", "pin"].includes(mode) || rdp) {
        await wait(35);
        return;
      }
      if (mode === "denied") {
        t.write(hex("00000001"));
        await wait(25);
        return;
      }
      await rfbServer(t, 16, 16);
      await match(t, encodings(0));
      await match(t, request);
      if (mode === "no-frame") {
        await wait(620);
        return;
      }
      if (mode === "partial") {
        t.write(frame.subarray(0, 411));
        await wait(25);
        return;
      }
      const stop = mode === "pause" ? 1800 : mode === "delay" ? 95 : 5;
      t.write(frame.subarray(0, 25));
      await wait(stop);
      t.write(frame.subarray(25));
      if (mode === "pause") await match(t, request);
      if (mode === "reopen") {
        await wait(35);
        return;
      }
      await match(t, press);
      stats.keys++;
      stats.pointers++;
      t.write(frame);
      await wait(15);
    } finally {
      t.destroy();
    }
  });
  const start = performance.now();
  const raw = await connect(host.port);
  let t = raw,
    timer,
    paused = false,
    ready = false,
    timedOut = false;
  const send = () => {
    if (!ready || paused) return false;
    t.write(press);
    return true;
  };
  const stop = () => {
    timedOut = true;
    t.destroy();
  };
  try {
    assert.equal(send(), false);
    timer = setTimeout(stop, fail ? (mode === "cancel" ? 55 : 330) : 5000);
    await clientHello(raw, proto);
    t = await secureClient(raw, id, {
      name: mode === "name" ? "bad.invalid" : "localhost",
      pin: mode === "pin" ? "wrong" : id.pin,
    });
    stats.tls = t.getProtocol();
    if (rdp) {
      // Stop at the CredSSP boundary. Do not collect authentication material.
      stats.result = "tls-before-credssp";
      assert.equal(send(), false);
    } else {
      if (mode === "denied") {
        assert.equal((await read(t, 4)).readUInt32BE(), 1);
        throw Error("auth-denied");
      }
      assert.deepEqual(await rfbClient(t), [16, 16]);
      t.write(encodings(0));
      t.write(request);
      if (mode === "no-frame") {
        clearTimeout(timer);
        timer = setTimeout(stop, 320);
      }
      if (mode === "pause") {
        paused = true;
        await wait(150);
        assert(!send());
        stats.rejectedDuringPause = true;
        t.write(request);
      }
      await match(t, frame);
      stats.frames++;
      ready = true;
      paused = false;
      if (mode !== "reopen") {
        assert(send());
        await match(t, frame);
        stats.frames++;
      } else {
        assert.equal(stats.keys + stats.pointers, 0);
      }
      stats.result = "visible";
    }
  } catch (e) {
    stats.result = timedOut
      ? mode === "cancel"
        ? "cancelled"
        : "timeout"
      : e.code || e.message;
  } finally {
    clearTimeout(timer);
    ready = false;
    t.destroy();
    raw.destroy();
    stats.elapsedMs = +(performance.now() - start).toFixed(1);
    await host.close();
    assert.deepEqual(
      host.errors.filter(
        (x) => !x.includes("tlsv1 alert") && !x.includes("socket hang up"),
      ),
      [],
    );
  }
  assert.equal(stats.connections, 1);
  const expected =
    {
      name: "ERR_TLS_CERT_ALTNAME_INVALID",
      pin: "pin-mismatch",
      denied: rdp ? "negotiation-refused" : "auth-denied",
      downgrade: rdp ? "nla-required" : "vencrypt-required",
      cut: "incomplete",
      partial: "incomplete",
      cancel: "cancelled",
      timeout: "timeout",
      "no-frame": "timeout",
    }[mode] ?? (rdp ? "tls-before-credssp" : "visible");
  assert.equal(stats.result, expected, JSON.stringify(stats));
  assert.equal(stats.keys, stats.pointers);
  assert.equal(stats.keys, expected === "visible" && mode !== "reopen" ? 1 : 0);
  stats.socketsAfterClose = host.all.size;
  tests.push(stats);
}
async function recovery(id) {
  for (const proto of ["rdp", "rfb"]) {
    for (const mode of [
      "normal",
      "delay",
      "name",
      "pin",
      "denied",
      "downgrade",
      "cut",
      "cancel",
      "timeout",
    ])
      await attempt(proto, mode, id);
    if (proto === "rfb")
      for (const mode of ["pause", "no-frame", "partial"])
        await attempt(proto, mode, id);
    await attempt(proto, "reopen", id);
  }
  // Independent listening socket actually closed before dialing it.
  for (const proto of ["rdp", "rfb"]) {
    const listener = await listen(() => {});
    await listener.close();
    await assert.rejects(connect(listener.port), { code: "ECONNREFUSED" });
    tests.push({
      proto,
      mode: "closed-port",
      result: "ECONNREFUSED",
      connections: 0,
      keys: 0,
      pointers: 0,
      socketsAfterClose: 0,
    });
  }
}
recovery(identity())
  .then(() => {
    fs.writeFileSync(
      path.join(__dirname, "connections.json"),
      JSON.stringify(tests, null, 2) + "\n",
    );
    console.log(
      tests
        .map(
          (t) =>
            t.proto + " " + t.mode + " " + t.result + " " + (t.elapsedMs || 0),
        )
        .join("\n"),
    );
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
