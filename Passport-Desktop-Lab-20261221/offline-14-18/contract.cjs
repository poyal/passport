"use strict";
// Read the existing host contract without starting Electron. New behaviour lives here only.
const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const { createRequire } = require("node:module"),
  { randomUUID } = require("node:crypto");
const pkg = path.resolve(__dirname, "../../passport/package.json"),
  local = createRequire(pkg);
const read = (rel) =>
  fs.readFileSync(path.join(path.dirname(pkg), "src", rel), "utf8");
const j = local("jiti").createJiti(pkg, { moduleCache: false, fsCache: false });
const { hostSchema } = j("./src/shared/model.ts");
const { effectiveHost, connectionAuthId } = j("./src/shared/advanced.ts");
const basic = {
  id: randomUUID(),
  name: "lab",
  address: "lab.invalid",
  username: "test",
};
const groupId = randomUUID(),
  oldAuth = randomUUID(),
  otherAuth = randomUUID();
const doc = {
  groups: [
    {
      id: groupId,
      defaults: { port: 2222, username: "group", authId: oldAuth },
    },
  ],
};
const passed = [];
function check(name, fn) {
  fn();
  passed.push(name);
}
check("existing-schema", () => {
  assert.equal(hostSchema.parse(basic).protocol, "ssh");
  for (const protocol of ["ssh", "sftp", "ftp", "ftps"]) {
    const h = hostSchema.parse({
      ...basic,
      protocol,
      authId: oldAuth,
      sftpAuthId: otherAuth,
    });
    assert.equal(
      connectionAuthId(h, true),
      ["ssh", "sftp"].includes(protocol) ? otherAuth : oldAuth,
    );
    assert.deepEqual(hostSchema.parse(JSON.parse(JSON.stringify(h))), h);
  }
  for (const protocol of ["rdp", "vnc"])
    assert(!hostSchema.safeParse({ ...basic, protocol }).success);
  assert(!hostSchema.safeParse({ ...basic, username: "" }).success);
});
check("existing-inheritance", () => {
  const obj = hostSchema.parse({
    ...basic,
    groupId,
    inherit: ["port", "username", "authId"],
  });
  const merged = effectiveHost(doc, obj);
  assert.equal(merged.port, 2222);
  assert.equal(merged.username, "group");
  assert.equal(merged.authId, oldAuth);
});
const existing = [
  ["renderer/App.tsx", 'if (host.protocol !== "ssh")', 'setActive("files")'],
  ["renderer/Hosts.tsx", "? 21 : 22", "draft.protocol"],
  [
    "main/files.ts",
    'host.protocol === "ssh" ? "sftp" : host.protocol',
    "new FTP(",
  ],
  [
    "main/index.ts",
    'case "files.connect":',
    "secretFor(i.hostId, i.secret, true)",
  ],
  ["main/index.ts", 'case "tunnel.start":', "secretFor(rule.hostId, i.secret)"],
  ["main/remote/workspace.ts", "hosts: doc.hosts.map(", "name, protocol"],
  [
    "shared/model.ts",
    'protocol: z.enum(["ssh", "sftp", "ftp", "ftps"])',
    "username: short",
  ],
  [
    "shared/advanced.ts",
    "export function connectionAuthId",
    "return host.authId",
  ],
].map(([file, a, b]) => {
  const content = read(file);
  assert(content.includes(a) && content.includes(b), file);
  return {
    file,
    line: content.slice(0, content.indexOf(a)).split(/\r?\n/).length,
  };
});
// Prototype separate versioned collection: no existing file/SSH account resolution.
function descriptor(d, group) {
  const portDefault = new Map([
    ["rdp", 3389],
    ["vnc", 5900],
  ]);
  if (!portDefault.has(d.protocol)) throw Error("protocol");
  const fallback = group?.[d.protocol] ?? {};
  const port = d.port ?? fallback.port ?? portDefault.get(d.protocol);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("port");
  if (!/^[a-z0-9._-]+$/i.test(d.address)) throw Error("address");
  const user = d.username ?? fallback.username ?? "";
  if (typeof user !== "string" || /[\0\r\n]/.test(user)) throw Error("account");
  return { protocol: d.protocol, address: d.address, port, username: user };
}
const fp = (d) => JSON.stringify([d.protocol, d.address, d.port, d.username]);
const routes = new Map([
  ["ssh", "shell"],
  ["sftp", "files"],
  ["ftp", "files"],
  ["ftps", "files"],
  ["rdp", "display"],
  ["vnc", "display"],
]);
let reads = 0;
function authorize(d, ticket, kind, origin, window) {
  if (
    kind !== "display" ||
    !["rdp", "vnc"].includes(d.protocol) ||
    routes.get(d.protocol) !== kind ||
    origin !== "local" ||
    window !== ticket.owner ||
    ticket.target !== fp(d)
  )
    throw Error("denied");
  reads++;
  return "separate-prompt";
}
check("ports-and-groups", () => {
  assert.equal(
    descriptor({ ...basic, protocol: "rdp" }, doc.groups[0].defaults).port,
    3389,
  );
  const vnc = descriptor(
    { protocol: "vnc", address: basic.address },
    doc.groups[0].defaults,
  );
  assert.equal(vnc.port, 5900);
  assert.equal(vnc.username, "");
  assert.equal(
    descriptor(
      { protocol: "vnc", address: basic.address },
      { vnc: { port: 5991 } },
    ).port,
    5991,
  );
  assert.equal(descriptor({ ...vnc, port: 6001 }).port, 6001);
  for (const port of [-1, 0, 65536, 55.2])
    assert.throws(() => descriptor({ ...vnc, port }));
  for (const address of ["tcp://a", "a/b", "a\nb", "user@host"])
    assert.throws(() => descriptor({ ...vnc, address }));
});
check("validate-before-secret", () => {
  const d = descriptor({ ...basic, protocol: "rdp" }),
    ticket = { owner: "w1", target: fp(d) };
  for (const kind of ["shell", "files", "tunnel", "orbit"])
    assert.throws(() => authorize(d, ticket, kind, "local", "w1"));
  for (const change of [
    { port: 8888 },
    { username: "other" },
    { address: "other.invalid" },
    { protocol: "vnc" },
    { protocol: "ssh" },
  ]) {
    assert.throws(() =>
      authorize({ ...d, ...change }, ticket, "display", "local", "w1"),
    );
  }
  assert.throws(() => authorize(d, ticket, "display", "orbit", "w1"));
  assert.throws(() => authorize(d, ticket, "display", "local", "w2"));
  assert.equal(reads, 0);
  assert.equal(
    authorize(d, ticket, "display", "local", "w1"),
    "separate-prompt",
  );
  assert.equal(reads, 1);
});
check("backup-without-secrets", () => {
  const saved = JSON.stringify({
    v: 1,
    items: [
      descriptor({
        ...basic,
        protocol: "rdp",
        authId: oldAuth,
        secret: "unexportable",
        trust: "private",
      }),
    ],
  });
  assert(
    !saved.includes(oldAuth) &&
      !saved.includes("unexportable") &&
      !saved.includes("private"),
  );
  const restored = JSON.parse(saved);
  assert.deepEqual(descriptor(restored.items[0]), restored.items[0]);
  assert.throws(() => descriptor({ ...basic, protocol: "other" }));
});
// Device-independent viewport to physical desktop pixels. Negative monitor origins
// are kept for local layout; RFB coordinates are relative to the virtual desktop.
function map(d, screen, x, y) {
  const fit = Math.min(d.w / screen.w, d.h / screen.h);
  const left = d.x + (d.w - fit * screen.w) / 2,
    top = d.y + (d.h - fit * screen.h) / 2;
  const px = Math.floor((x - left) / fit),
    py = Math.floor((y - top) / fit);
  if (px < 0 || py < 0 || px >= screen.w || py >= screen.h) return null;
  return { px, py, nativeX: px + screen.x, nativeY: py + screen.y };
}
let points = 0;
check("viewport-ratios-and-outside", () => {
  const screen = { w: 5760, h: 2160, x: -1920, y: -180 };
  for (const ratio of [1, 1.25, 1.5, 1.75, 2, 3]) {
    const d = { x: 17, y: 53, w: 1800 / ratio, h: 950 / ratio };
    const scale = d.w / screen.w;
    const y = d.y + (d.h - screen.h * scale) / 2;
    for (const px of [0, 1, 1919, 1920, 1921, 3839, 5759])
      for (const py of [0, 1, 179, 180, 1079, 2159]) {
        const p = map(
          d,
          screen,
          d.x + (px + 0.5) * scale,
          y + (py + 0.5) * scale,
        );
        assert.deepEqual(p, { px, py, nativeX: px - 1920, nativeY: py - 180 });
        points++;
      }
    assert.equal(map(d, screen, d.x, y - 1), null);
    assert.equal(map(d, screen, d.x + d.w + 1, y + 10), null);
  }
  assert.deepEqual(
    map(
      { x: 0, y: 0, w: 1920, h: 1080 },
      { x: 0, y: 0, w: 3840, h: 2160 },
      960,
      540,
    ),
    { px: 1920, py: 1080, nativeX: 1920, nativeY: 1080 },
  );
});
class Input {
  epoch = 0;
  pressed = new Set();
  out = [];
  ready = false;
  start() {
    if (!this.ready) return;
    this.composition = ++this.epoch;
    return this.composition;
  }
  commit(id, s) {
    if (!this.ready || !id || this.composition !== id) return;
    this.composition = null;
    this.out.push(["text", s]);
  }
  down(key) {
    if (!this.ready || this.pressed.has(key)) return;
    this.pressed.add(key);
    this.out.push(["down", key]);
  }
  blur(live) {
    this.epoch++;
    this.composition = null;
    this.ready = false;
    for (const key of [...this.pressed].reverse())
      if (live) this.out.push(["up", key]);
    this.pressed.clear();
  }
}
check("ime-cancel-dedup", () => {
  const i = new Input();
  i.down("A");
  assert.equal(i.start(), undefined);
  i.ready = true;
  const a = i.start();
  i.commit(a, "한");
  i.commit(a, "한");
  const b = i.start();
  i.blur(false);
  i.ready = true;
  i.commit(b, "늦음");
  const c = i.start();
  i.commit(c, "글😀");
  assert.deepEqual(i.out, [
    ["text", "한"],
    ["text", "글😀"],
  ]);
});
check("shortcut-pointer-release", () => {
  const i = new Input();
  i.ready = true;
  const keys = [
    "MetaLeft",
    "ControlLeft",
    "AltRight",
    "ShiftLeft",
    "Button1",
    "Button3",
  ];
  for (const k of keys) {
    i.down(k);
    i.down(k);
  }
  i.blur(true);
  i.blur(true);
  assert.deepEqual(
    i.out,
    keys
      .map((k) => ["down", k])
      .concat([...keys].reverse().map((k) => ["up", k])),
  );
  i.ready = true;
  i.down("Button2");
  i.blur(false);
  i.ready = true;
  i.blur(true);
  assert.deepEqual(i.out.at(-1), ["down", "Button2"]);
  assert.equal(i.pressed.size, 0);
});
check("monitor-gap-and-mac-modifier-policy", () => {
  const monitors = [
    { x: -1920, y: 0, w: 1920, h: 1080 },
    { x: 0, y: -180, w: 3840, h: 2160 },
  ];
  const valid = (x, y) =>
    monitors.some(
      (m) => x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h,
    );
  assert(!valid(-1, -1));
  assert(valid(-1, 0));
  assert(valid(0, -180));
  const remap = (code, policy) =>
    policy === "command-as-ctrl" && code === "MetaLeft" ? "ControlLeft" : code;
  assert.equal(remap("MetaLeft", "native"), "MetaLeft");
  assert.equal(remap("MetaLeft", "command-as-ctrl"), "ControlLeft");
  assert.equal(remap("AltRight", "command-as-ctrl"), "AltRight");
});
check("fallback-at-full-frame-only", () => {
  const stream = { generation: 1, decoder: "hardware", ready: true };
  function accept(g, keyframe) {
    if (stream.generation !== g || (!stream.ready && !keyframe)) return false;
    return (stream.ready = true);
  }
  stream.decoder = "software";
  stream.generation++;
  stream.ready = false;
  assert(!accept(1, true));
  assert(!accept(2, false));
  assert(accept(2, true));
  assert(accept(2, false));
});
const out = { existing, passed, points, secretReads: reads };
fs.writeFileSync(
  path.join(__dirname, "contract.json"),
  JSON.stringify(out, null, 2) + "\n",
);
console.log(out);
