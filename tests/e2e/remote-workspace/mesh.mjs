// A real three-machine LAN. Run both rings concurrently within each round,
// including while the rendezvous server is gone. No OS adapters are changed.
import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { macStation } from "./mac-station.mjs";
import { beginWindowsPtyAudit } from "../../../scripts/windows-pty-audit.mjs";

const [local, mHost, mDir, mNode, address, port, aHost, aDir, aNode] =
  process.argv.slice(2);
assert(
  aHost && mHost !== aHost && Number.isInteger(Number(port)),
  "Expected product.mjs arguments plus a second Mac SSH alias, product path and node path",
);
const { product, expected } = await import(
  pathToFileURL(path.resolve(local, "station.mjs"))
);
const audit = await beginWindowsPtyAudit(
  process.cwd(),
  process.env.PASSPORT_E2E_EXECUTABLE,
);
const peers = [];
let win;
const ms = async (step, f) => {
  const t = Date.now();
  await f();
  console.log("PASS", step, Date.now() - t, "ms");
};
const digest = (s) => createHash("sha256").update(s).digest("hex");
const poll = (fn, timeout = 18000) =>
  expect.poll(fn, { timeout, intervals: [150, 350, 700] });
const prefix = "작성 중";
function device(name, request) {
  return { name, request, active: prefix, state: () => request("state") };
}
function mac(name, host, dir, node) {
  const peer = macStation(host, dir, node);
  peers.push(peer);
  return device(name, peer.remote);
}
const each = (set, fn) => Promise.all(set.map(fn));
async function verify(target) {
  await poll(async () => (await target.request("info")).hash).toBe(
    digest(target.active),
  );
  const s = await target.request("info");
  assert.equal(s.generation, target.initial.generation);
  assert.equal(s.pid, target.initial.pid);
}
async function open(from, to) {
  const label = await from.request("open", {
    id: to.id,
    identity: to.initial.identity,
  });
  assert.match(label, /직결/);
  console.log(from.name, "→", to.name, label);
}
async function control(from, to) {
  await open(from, to);
  await from.request("take");
}
async function run() {
  win = await product();
  const w = device("Windows", (name, value) => win.commands[name](value)),
    m = mac("Mac one", mHost, mDir, mNode),
    a = mac("Mac two", aHost, aDir, aNode);
  const all = [w, m, a];
  const lanOnly = process.argv.includes("--lan-only");
  const externalStun = lanOnly || process.argv.includes("--external-stun");
  const opts = { address, port, externalStun };
  if (lanOnly) {
    await each(all, (d) => d.request("onlyLanCandidates"));
    console.log("Testing private srflx candidates only");
  }
  console.log("STUN", externalStun ? "Cloudflare" : "local guide");
  const key = await m.request("guide", opts);
  m.id = await m.request("join", { name: m.name, text: key });
  await poll(async () => (await m.state()).status).toBe("온라인");
  const online = async () =>
    each(all, (d) =>
      poll(
        async () => (await d.state()).devices.filter((x) => x.online).length,
      ).toBe(3),
    );
  for (const [d, approver] of [
    [w, m],
    [a, w],
  ]) {
    d.id = await d.request("join", { name: d.name, text: key });
    assert(await d.request("denied", m.id));
    await poll(async () =>
      (await approver.state()).requests.some((r) => r.id === d.id),
    ).toBe(true);
    await approver.request("approve", d.id);
    await poll(async () => (await d.state()).status).toBe("온라인");
  }
  await online();
  await each(all, async (d) => {
    d.initial = await d.request("start");
  });
  const ring1 = [
      [w, a],
      [a, m],
      [m, w],
    ],
    ring2 = [
      [w, m],
      [m, a],
      [a, w],
    ];
  const topology = async () =>
    each(all, (d) =>
      poll(
        async () =>
          (await d.state()).connections.filter(
            (c) => c.incoming && c.panes === 1,
          ).length,
      ).toBe(1),
    );
  const ring = async (pairs) => {
    await each(pairs, ([from, to]) => control(from, to));
    await topology();
    await each(pairs, async ([from, to]) => {
      await from.request("input", Buffer.byteLength(to.active));
      to.active += expected.slice(prefix.length);
    });
    await each(all, verify);
  };
  const submit = async (pairs) => {
    await each(pairs, async ([from, to]) => {
      await from.request("submit");
      to.active += "\r";
    });
    await each(all, verify);
  };
  await ms(
    "three real control links, long composition and 150-line paste",
    () => ring(ring1),
  );
  await ms(
    "guide offline, existing links usable, fresh links refused",
    async () => {
      await m.request("stop");
      await each(all, (d) =>
        poll(async () => (await d.state()).status).not.toBe("온라인"),
      );
      await submit(ring1);
      for (const [from, to] of ring2)
        assert(await from.request("denied", to.id));
    },
  );
  await ms("guide restart, same identity and existing PTYs", async () => {
    const next = await m.request("guide", opts);
    assert(next === key, "Rendezvous identity changed");
    await online();
    await topology();
    await submit(ring1);
  });
  await ms("viewer renderer lost, first-click reconnect", async () => {
    await win.station.app.evaluate(({ BrowserWindow }) => {
      const viewer = BrowserWindow.getAllWindows().find((v) =>
        v.webContents.getURL().endsWith("#remote"),
      );
      if (!viewer) throw Error("Missing isolated viewer");
      viewer.webContents.forcefullyCrashRenderer();
    });
    await poll(
      async () =>
        (await w.state()).connections.filter((x) => !x.incoming).length,
    ).toBe(0);
    await control(w, a);
    await topology();
    await submit(ring1);
  });
  await each(all, (d) => d.request("closeView"));
  await ms("reverse all three links, exact transcripts and session IDs", () =>
    ring(ring2),
  );
  await ms("live owner preserved on conflict and revoke", async () => {
    await a.request("closeView");
    await open(a, m);
    await a.request("conflict");
    await w.request("submit");
    m.active += "\r";
    await verify(m);
    await w.request("remove", a.id);
    await poll(async () => (await a.state()).devices.length).toBe(0);
    await poll(async () => (await m.state()).devices.length).toBe(2);
    await a.request("revoked");
    await m.request("revoked");
    assert(await a.request("denied", m.id));
    await w.request("submit");
    m.active += "\r";
    await verify(m);
  });
  await w.request("closeView");
  for (const d of all) assert.equal(await d.request("visible"), false);
  console.log("PASS three devices, six directions, no visible windows");
}
try {
  await run();
} finally {
  for (const p of peers) p.ssh.stdin.end();
  const closed = await Promise.allSettled([
    win?.close(),
    ...peers.map((p) => p.exit.then(([code]) => assert.equal(code, 0))),
  ]);
  if (audit) assert((await audit()).passed);
  const bad = closed.find((c) => c.status === "rejected");
  if (bad) throw bad.reason;
}
