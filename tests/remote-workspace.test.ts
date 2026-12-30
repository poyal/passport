import { expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { BrowserWindow } from "electron";
import {
  check,
  endorse,
  evidence,
  generateDevice,
  invitation,
  random,
  readInvitation,
  roster,
  signature,
  validSignal,
} from "../src/main/remote/protocol";
import {
  Access,
  describe,
  type Environment,
  WorkspaceSession,
} from "../src/main/remote/workspace";
import { Exchange, safeName } from "../src/main/remote/exchange";
import { DeviceUsageMonitor } from "../src/main/remote/device-usage";
import { ImagePastes } from "../src/main/remote/images";
import { emptyDocument } from "../src/shared/model";
import { localWorkspace } from "../src/shared/local-workspace";
import type { RemoteMessage } from "../src/shared/remote";
import { imageBlockSize, terminalReport } from "../src/shared/remote";
import { tabSnapshot } from "../src/shared/remote-layout";
import { panes } from "../src/shared/layout";
import { pasteImageLimit, sshPasteMessage } from "../src/shared/paste";

it("keeps terminal status replies separate from remote and local input", () => {
  for (const report of [
    "\x1b[I",
    "\x1b[O",
    "\x1b[?1;2c",
    "\x1b[24;80R",
    "\x1b]11;rgb:0000/1111/2222\x1b\\",
  ])
    expect(terminalReport(report)).toBe(true);
  for (const key of [
    "이거",
    "\r",
    "\x1b[D",
    "\x1b\r",
    "\x03",
    "\x1b[200~abc\x1b[201~",
  ])
    expect(terminalReport(key)).toBe(false);
});

const device = (name: string) => ({ ...generateDevice(), name });
it("accepts one member's endorsement and reconciles an offline device, never accepting a rollback, fork or revoked signer", () => {
  const group = random(),
    a = device("Mac"),
    b = device("Windows"),
    c = device("Laptop");
  const entries = [endorse(group, [], a.id, a.secret, a)];
  entries.push(endorse(group, entries, a.id, a.secret, b));
  const offline = entries.slice();
  entries.push(endorse(group, entries, b.id, b.secret, c));
  expect([...roster(group, entries, offline).keys()]).toEqual([
    a.id,
    b.id,
    c.id,
  ]);
  expect(() => roster(random(), entries)).toThrow();
  expect(() => roster(group, offline, entries)).toThrow();
  expect(() =>
    roster(
      group,
      [...offline, endorse(group, offline, a.id, a.secret, c)],
      entries,
    ),
  ).toThrow();
  expect(() =>
    roster(group, [...offline, endorse(group, offline, c.id, c.secret, c)]),
  ).toThrow();
  expect(() =>
    roster(group, [...offline, endorse(group, offline, b.id, c.secret, c)]),
  ).toThrow();
  entries.push(endorse(group, entries, c.id, c.secret, b, true));
  expect([...roster(group, entries, offline).keys()]).toEqual([a.id, c.id]);
  const next = device("Next");
  expect(() =>
    roster(group, [...entries, endorse(group, entries, b.id, b.secret, next)]),
  ).toThrow();
  expect(() =>
    roster(group, [...entries, endorse(group, entries, c.id, c.secret, b)]),
  ).toThrow();
  expect(() =>
    roster(
      group,
      entries.map((item, index) => (index ? item : { ...item, name: "fake" })),
    ),
  ).toThrow();
});
it("binds the challenge, recipient, group, peer ID, connection and exact WebRTC description", () => {
  const group = random(),
    a = device("A"),
    b = device("B"),
    nonce = random();
  const hello = signature(a.secret, "hello", group, nonce, a.id, a.name);
  expect(check(a.id, hello, "hello", group, random(), a.id, a.name)).toBe(
    false,
  );
  const offer = {
    from: a.id,
    to: b.id,
    nonce,
    sid: random(),
    type: "offer" as const,
    sdp: "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n",
  };
  const signed = {
    ...offer,
    sig: signature(a.secret, ...evidence(group, offer)),
  };
  expect(validSignal(group, signed)).toBe(true);
  const close = { ...offer, type: "close" as const, sdp: "" };
  const proof = {
    ...close,
    sig: signature(a.secret, ...evidence(group, close)),
  };
  expect(validSignal(group, proof)).toBe(true);
  for (const patch of [
    { from: b.id },
    { sid: random() },
    { nonce: random() },
    { to: random() },
    { type: "offer" as const },
    { sig: signed.sig },
  ])
    expect(validSignal(group, { ...proof, ...patch })).toBe(false);
  const extra = { ...close, sdp: offer.sdp };
  expect(
    validSignal(group, {
      ...extra,
      sig: signature(a.secret, ...evidence(group, extra)),
    }),
  ).toBe(false);
  for (const patch of [
    { to: random() },
    { from: random() },
    { sid: random() },
    { nonce: random() },
    { sdp: signed.sdp + "changed" },
    { type: "answer" as const },
  ])
    expect(validSignal(group, { ...signed, ...patch })).toBe(false);
  expect(validSignal(random(), signed)).toBe(false);
  for (const extra of [
    "a=candidate:1 1 udp 1 127.0.0.1 9 typ relay",
    "m=audio 1",
  ]) {
    const bad = { ...offer, sdp: offer.sdp + extra };
    expect(
      validSignal(group, {
        ...bad,
        sig: signature(a.secret, ...evidence(group, bad)),
      }),
    ).toBe(false);
  }
});
it("only accepts a 256-bit registration secret and optional STUN address", () => {
  const address = {
    group: random(),
    host: "guide.example",
    port: 49382,
    pin: random(),
    stun: "stun:guide.example:3478",
  };
  const key = random();
  expect(readInvitation(invitation(address, key))).toEqual({ address, key });
  expect(() => readInvitation(invitation(address, "short"))).toThrow();
  expect(() =>
    readInvitation(
      invitation({ ...address, stun: "turn:guide.example:3478" }, key),
    ),
  ).toThrow();
});
function fixture() {
  const doc = emptyDocument(),
    id = randomUUID(),
    generation = randomUUID(),
    tab = localWorkspace(doc, randomUUID(), id);
  doc.workspaces.push(tab);
  const invoke = vi.fn(async (..._args: unknown[]) => undefined);
  const win = {
    id: 1,
    isDestroyed: () => false,
    webContents: { send: vi.fn() },
  } as unknown as BrowserWindow;
  const env: Environment = {
    document: () => doc,
    moving: () => false,
    windows: new Map([[1, win]]),
    owners: new Map([[tab.id, 1]]),
    states: new Map([[id, { id, generation, status: "connected" }]]),
    images: {
      userData: "",
      shell: () => "zsh",
      toPNG: () => {
        throw Error("unexpected image");
      },
    },
    invoke: invoke as Environment["invoke"],
    filesClosed: vi.fn(),
    jobs: () => new Map(),
    shareStatus: vi.fn(() => "delivered" as const),
    protect: vi.fn(),
  };
  const access = new Access();
  const open = () => {
    const messages: RemoteMessage[] = [];
    const session = new WorkspaceSession(env, access, (msg) =>
      messages.push(msg),
    );
    const stream = randomUUID();
    let seq = 0;
    const request = async (
      kind: string,
      fields: Record<string, unknown> = {},
    ) => {
      const number = ++seq;
      await session.receive({
        kind,
        seq: number,
        input:
          kind === "layout" ? fields : { id, stream, generation, ...fields },
      });
      return messages.find(
        (msg) => msg.kind === "reply" && msg.seq === number,
      )!;
    };
    const attach = async () => {
      await request("watch");
      session.frame(1, {
        kind: "frame",
        stream,
        id,
        frame: { kind: "screen", data: "" },
      });
      await request("take");
      return messages.find((m) => m.kind === "control")?.lease;
    };
    return { session, messages, request, attach, stream };
  };
  return { env, invoke, id, tab, access, open };
}

it("samples the host once per interval across windows and stops on the last disconnect", async () => {
  vi.useFakeTimers();
  const { access, open, env } = fixture();
  const a = open(),
    b = open();
  const read = vi
    .fn()
    .mockReturnValueOnce({
      cores: 2,
      total: 100,
      idle: 40,
      memory: 800,
      free: 100,
    })
    .mockReturnValueOnce({
      cores: 2,
      total: 300,
      idle: 190,
      memory: 800,
      free: 200,
    })
    .mockReturnValueOnce({
      cores: 2,
      total: 500,
      idle: 290,
      memory: 800,
      free: 400,
    });
  const monitor = new DeviceUsageMonitor(read);
  vi.spyOn(access.usage, "subscribe").mockImplementation((listen) =>
    monitor.subscribe(listen),
  );
  const reports = (o: typeof a) =>
    o.messages.filter((m) => m.kind === "device-usage");
  try {
    expect(describe(env).deviceUsage).toBe(true);
    expect(read).not.toHaveBeenCalled();
    for (const current of [a, b])
      await current.session.receive({
        kind: "device-usage",
        input: true,
        seq: 1,
      });
    await a.session.receive({ kind: "device-usage", input: true, seq: 2 });
    expect(read).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(3000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(reports(a)).toEqual([
      { kind: "device-usage", value: { cpu: 25, memory: 75 } },
    ]);
    expect(reports(b)).toEqual(reports(a));
    await a.session.receive({ kind: "device-usage", input: false, seq: 3 });
    vi.advanceTimersByTime(3000);
    expect(reports(a)).toHaveLength(1);
    expect(reports(b)[1].value).toEqual({ cpu: 50, memory: 50 });
    b.session.close();
    vi.advanceTimersByTime(12000);
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    a.session.close();
    b.session.close();
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

it("shares only the hidden-input flag with the current controller for this live stream", async () => {
  const { env, id, access, open } = fixture();
  const state = env.states.get(id)!;
  state.hiddenInput = true;
  const owner = open(),
    other = open();
  const lease = await owner.attach();
  expect(owner.messages.find((m) => m.kind === "control")?.hiddenInput).toBe(
    true,
  );
  other.session.refresh();
  other.session.hiddenInputChanged(id);
  expect(other.messages.some((m) => m.kind === "hidden-input")).toBe(false);
  expect(other.messages.at(-1)?.value.sessions[id].hiddenInput).toBeUndefined();
  state.hiddenInput = false;
  owner.session.hiddenInputChanged(id);
  expect(owner.messages.at(-1)).toEqual({
    kind: "hidden-input",
    id,
    stream: owner.stream,
    lease,
    active: false,
  });
  access.reclaim(id);
  const count = owner.messages.length;
  owner.session.hiddenInputChanged(id);
  expect(owner.messages).toHaveLength(count);
});
it("limits Readline offers to a compatible controller and accepts only the last visible suffix once", async () => {
  const { env, open, id, invoke, access } = fixture();
  env.readlineEnabled = () => true;
  const { session, messages, request, stream } = open();
  const frame = (frame: RemoteMessage) =>
    session.frame(1, { kind: "frame", id, stream, frame });
  const offers = () => messages.filter((m) => m.kind === "hint");
  const hint = {
    kind: "hint",
    x: 9,
    y: 1,
    suffix: "mple\\ 한글.txt",
    draft: "private",
    history: ["private"],
  };
  await request("watch", { readlineHints: true });
  frame({ kind: "screen" });
  expect(messages.at(-1)?.readlineHints).toBe(true);
  frame(hint);
  await request("take");
  const lease = messages.at(-2)?.lease;
  expect(lease).toBeTruthy();
  frame({ ...hint, lease: randomUUID() });
  for (const suffix of ["\x1b[A", "secret\r", "foo\nbar", "x".repeat(1025)])
    frame({ ...hint, lease, suffix });
  expect(offers()).toHaveLength(0);
  frame({ ...hint, lease });
  const first = offers()[0];
  expect(first).toEqual({
    kind: "hint",
    x: 9,
    y: 1,
    suffix: hint.suffix,
    lease,
    version: 0,
    token: expect.any(String),
    id,
    stream,
  });
  const accept = (hintToken: string) =>
    request("input", { lease, hintToken, data: "untrusted\r" });
  frame({ kind: "output", data: "x" });
  await accept(first.token);
  expect(invoke).not.toHaveBeenCalled();
  frame({ ...hint, lease });
  expect(offers()).toHaveLength(1);
  frame({ kind: "output", data: "y" });
  frame({ ...hint, lease });
  const token = offers().at(-1)!.token;
  await accept(token);
  await accept(token);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith(
    "session.input",
    {
      id,
      sessionInstanceId: env.states.get(id)!.generation,
      data: hint.suffix,
    },
    env.windows.get(1),
  );
  await request("input", { lease, data: "z", hintVersion: 9 });
  frame({ kind: "output", data: "z" });
  frame({ ...hint, lease });
  expect(offers().at(-1)?.version).toBe(9);
  access.reclaim(id);
  frame({ ...hint, lease });
  expect(offers()).toHaveLength(3);
  expect((await accept(offers().at(-1)!.token)).error).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(2);
  session.close();
});

it("keeps older viewers, native shell editors and SSH out of the Readline path", async () => {
  for (const mode of ["legacy", "native", "ssh"]) {
    const { env, open, id, tab } = fixture();
    env.readlineEnabled = () => mode !== "native";
    if (mode === "ssh") tab.root = { kind: "pane", id, hostId: randomUUID() };
    const { session, messages, stream, request } = open();
    await request("watch", { readlineHints: mode !== "legacy" });
    const frame = (frame: RemoteMessage) =>
      session.frame(1, { kind: "frame", id, stream, frame });
    frame({ kind: "screen" });
    expect(messages.at(-1)?.readlineHints).toBeUndefined();
    await request("take");
    frame({
      kind: "hint",
      lease: messages.at(-2)?.lease,
      suffix: "path",
      x: 5,
      y: 0,
    });
    expect(messages.some((m) => m.kind === "hint")).toBe(false);
    session.close();
  }
});

it("only requests terminal history for an explicit live watch of the right generation", async () => {
  const { env, open, id } = fixture();
  const peer = open();
  const send = env.windows.get(1)!.webContents.send;
  await peer.request("watch", { history: true, generation: randomUUID() });
  expect(send).not.toHaveBeenCalled();
  await peer.request("watch");
  expect(send).toHaveBeenLastCalledWith(
    "remote:event",
    expect.objectContaining({ kind: "attach", id, history: false }),
  );
  await peer.request("watch", { history: true });
  expect(send).toHaveBeenLastCalledWith(
    "remote:event",
    expect.objectContaining({ kind: "attach", id, history: true }),
  );
  peer.session.close();
});

it("accepts history only for a ready progressive watch and the current request", async () => {
  const { env, open, id, invoke } = fixture();
  const { session, messages, request, stream } = open();
  const start = { action: "start", run: randomUUID(), hashes: [] };
  const frame = (kind: string, run?: string) =>
    session.frame(1, { kind: "frame", id, stream, frame: { kind, run } });
  expect(describe(env).progressiveHistory).toBe(true);
  await request("watch", { history: true });
  frame("screen");
  expect((await request("history", start)).error).toBeTruthy();
  await request("watch", { history: true, progressive: true });
  expect((await request("history", start)).error).toBeTruthy();
  frame("screen");
  for (const fields of [
    { stream: randomUUID() },
    { generation: randomUUID() },
    { hashes: ["invalid"] },
    { hashes: Array(1025).fill("") },
  ])
    expect(
      (await request("history", { ...start, ...fields })).error,
    ).toBeTruthy();
  expect((await request("history", start)).error).toBeUndefined();
  expect(env.windows.get(1)!.webContents.send).toHaveBeenLastCalledWith(
    "remote:event",
    expect.objectContaining({ kind: "history", id, stream, ...start }),
  );
  frame("history", randomUUID());
  frame("history", start.run);
  expect(
    (await request("history", { action: "ack", run: randomUUID(), index: 0 }))
      .error,
  ).toBeTruthy();
  await request("history", { action: "cancel", run: start.run });
  frame("history", start.run);
  expect(messages.filter((m) => m.kind === "history")).toHaveLength(1);
  expect(invoke).not.toHaveBeenCalled();
  session.close();
});

it("answers wake probes without changing a watch, lease or live session", async () => {
  const { env, open, invoke, id, access } = fixture();
  const peer = open();
  await peer.attach();
  const before = peer.messages.length;
  const original = env.states.get(id);
  const reply = await peer.request("probe");
  expect(reply.error).toBeUndefined();
  expect(peer.messages.slice(before)).toEqual([reply]);
  expect(env.states.get(id)).toBe(original);
  expect(access.owners.get(id)).toBe(peer.session);
  expect(peer.session.count).toBe(1);
  expect(invoke).not.toHaveBeenCalled();
  peer.session.close();
});

it("changes only tab presentation and layout, keeping live panes and private shell options", async () => {
  const { env, tab, id, open, invoke } = fixture();
  const doc = env.document();
  const other = localWorkspace(doc, randomUUID(), randomUUID());
  doc.workspaces.push(other);
  env.owners.set(other.id, 1);
  const original = tab.root;
  const a = open();
  invoke.mockImplementation(async (name, input) => {
    if (name === "save") Object.assign(doc, input);
    return undefined;
  });
  const apply = async (action: unknown, workspaceId: string = tab.id) =>
    a.request("layout", { window: 1, workspaceId, action });
  const style = {
    name: "개발 탭",
    color: "#112233",
    icon: { kind: "terminal" },
  };
  expect((await apply({ kind: "edit", ...style })).error).toBeUndefined();
  expect(describe(env).tabs[0]).toMatchObject(style);
  expect(JSON.stringify(describe(env))).not.toMatch(
    /settings|profiles|cwd|secret|username|authId/,
  );
  expect(
    (await apply({ kind: "edit", ...style, root: other.root })).error,
  ).toBeTruthy();
  expect(
    (await apply({ kind: "edit", ...style, color: "red" })).error,
  ).toBeTruthy();
  expect(
    (await apply({ kind: "order", source: other.id })).error,
  ).toBeUndefined();
  expect(doc.workspaces.map((w) => w.id)).toEqual([other.id, tab.id]);
  const move = {
    kind: "move",
    id,
    destination: other.id,
    target: other.root.id,
    edge: "bottom",
  };
  env.owners.set(other.id, 2);
  expect((await apply(move)).error).toBeTruthy();
  env.owners.set(other.id, 1);
  expect((await apply(move)).value).toBe(other.id);
  expect(doc.workspaces).toHaveLength(1);
  const root = doc.workspaces[0].root;
  expect(root).toMatchObject({ kind: "split", direction: "vertical" });
  expect(panes(root)[1]).toEqual(original);
  expect(
    (await apply({ kind: "resize", id: root.id, ratio: 1 }, other.id)).error,
  ).toBeTruthy();
  expect(
    (await apply({ kind: "resize", id: root.id, ratio: 0.65 }, other.id)).error,
  ).toBeUndefined();
  expect(doc.workspaces[0].root).toMatchObject({ ratio: 0.65 });
  expect(
    (await apply({ kind: "template", name: "배치" }, other.id)).error,
  ).toBeUndefined();
  expect(doc.workspaceTemplates[0].workspaces[0].root.id).not.toBe(root.id);
  const detached = await apply({ kind: "detach", id }, other.id);
  expect(detached.value).toBeTruthy();
  expect(doc.workspaces[1]).toMatchObject({
    id: detached.value,
    root: original,
  });
  expect(invoke.mock.calls.every(([name]) => name === "save")).toBe(true);
});
it("rejects stale tab confirmations and keeps another viewer's controls intact", async () => {
  const { env, tab, id, open, invoke } = fixture();
  const a = open(),
    b = open();
  const lease = await a.attach();
  const snapshot = () =>
    tabSnapshot(describe(env).tabs[0], describe(env).sessions);
  const before = snapshot();
  const act = (kind: string, panels = before) =>
    b.request("layout", {
      window: 1,
      workspaceId: tab.id,
      action: { kind, snapshot: panels },
    });
  for (const kind of ["close", "disconnect"])
    expect((await act(kind)).error).toContain("다른 기기");
  await a.request("release", { lease });
  env.states.get(id)!.generation = randomUUID();
  for (const kind of ["close", "disconnect"])
    expect((await act(kind)).error).toBeTruthy();
  expect(invoke).not.toHaveBeenCalled();
  expect((await act("disconnect", snapshot())).error).toBeUndefined();
  expect(invoke).toHaveBeenLastCalledWith(
    "session.close",
    { id },
    env.windows.get(1),
  );
  expect((await act("close", snapshot())).error).toBeUndefined();
  expect(invoke).toHaveBeenLastCalledWith(
    "save",
    expect.objectContaining({ workspaces: [] }),
    env.windows.get(1),
  );
});
it("includes only known operating system causes on failed replies", async () => {
  const { invoke, open } = fixture();
  const a = open();
  for (const code of ["EACCES", "ENOSPC", "ETIMEDOUT", "private-path"]) {
    invoke.mockRejectedValueOnce(Object.assign(Error("failed"), { code }));
    const reply = await a.request("connect");
    expect(reply.error).toBe("failed");
    expect(reply.cause).toBe(code === "private-path" ? undefined : code);
  }
  a.session.close();
});
it("limits note receipts to sends from this direct session", async () => {
  const { env, invoke, open } = fixture();
  const a = open(),
    b = open(),
    id = randomUUID();
  const mock = vi.mocked(env.invoke);
  mock.mockResolvedValueOnce({ id, state: "preparing" });
  await a.request("share.send", { text: "test" });
  const read = async (session: typeof a) => {
    invoke.mockResolvedValueOnce({
      peers: [],
      transfers: [],
      messages: [],
    } as never);
    return (await session.request("inbox", { id })).value.receipts;
  };
  expect(await read(b)).toEqual([]);
  expect(env.shareStatus).not.toHaveBeenCalled();
  expect(await read(a)).toEqual([{ id, state: "delivered" }]);
  vi.mocked(env.shareStatus).mockImplementation(() => {
    throw Error("private details");
  });
  expect(await read(a)).toEqual([{ id, state: "unknown" }]);
});
it("accepts bounded previous link IDs only at the start of an authenticated session", async () => {
  const { env, access } = fixture();
  const retire = vi.fn();
  const first = random(),
    second = random();
  const replies: RemoteMessage[] = [];
  const open = () =>
    new WorkspaceSession(env, access, (msg) => replies.push(msg), retire);
  const current = open();
  const instance = random();
  await current.receive({
    kind: "retire",
    seq: 1,
    input: { ids: [first, second], instance },
  });
  expect(retire).toHaveBeenCalledWith([first, second], instance);
  expect(access.owners.size).toBe(0);
  await current.receive({
    kind: "retire",
    seq: 2,
    input: { ids: [random()], instance },
  });
  expect(replies.at(-1)?.error).toBeTruthy();
  for (const input of [
    { ids: [first, "broken"], instance },
    { ids: [null], instance },
    { ids: Array(49).fill(first), instance },
    { ids: [], instance: "bad" },
    { ids: [first] },
    { sid: first },
  ]) {
    await open().receive({ kind: "retire", seq: 1, input });
    expect(replies.at(-1)?.error).toBeTruthy();
  }
  expect(retire).toHaveBeenCalledOnce();
  current.close();
  await expect(
    current.receive({ kind: "retire", seq: 3, input: [random()] }),
  ).rejects.toThrow();
});
it("does not expose the local RPC dispatcher, full document, registrations, auth or endpoint overrides", async () => {
  const { env, invoke, open } = fixture();
  expect(JSON.stringify(describe(env))).not.toMatch(
    /settings|profiles|cwd|secret|username|authId/,
  );
  const a = open();
  for (const op of [
    "bootstrap",
    "save",
    "auth.save",
    "auth.delete",
    "data.export",
    "session.execute",
    "session.input",
    "session.paste",
    "share.pair",
    "share.configure",
    "window.create",
    "group",
    "approve",
    "remove",
    "file.start",
    "files.action",
    "transfer.add",
  ])
    expect((await a.request(op)).error).toBeTruthy();
  expect(invoke).not.toHaveBeenCalled();
  await a.request("files.connect", {
    hostId: null,
    secret: "override",
    previousId: randomUUID(),
  });
  expect(invoke.mock.calls[0][1]).toEqual({ hostId: null });
});
it("counts pending file connections against the per-viewer limit and frees failed slots", async () => {
  const { invoke, open } = fixture();
  const view = open();
  let reject!: (e: Error) => void;
  invoke.mockImplementationOnce(
    () =>
      new Promise<undefined>((_, fail) => {
        reject = fail;
      }),
  );
  invoke.mockImplementation(
    async () => ({ id: randomUUID(), protocol: "local" }) as never,
  );
  const waiting = view.request("files.connect");
  const batch = Array.from({ length: 7 }, () => view.request("files.connect"));
  const overflow = view.request("files.connect");
  for (const reply of await Promise.all(batch))
    expect(reply.value.id).toBeTruthy();
  expect((await overflow).error).toContain("파일 연결");
  expect(invoke).toHaveBeenCalledTimes(8);
  reject(new Error("Connection cancelled"));
  await waiting;
  expect((await view.request("files.connect")).value.id).toBeTruthy();
  expect((await view.request("files.connect")).error).toContain("파일 연결");
  view.session.close();
});
it("closes a late file connection when its owner window disappeared", async () => {
  const { env, invoke, open } = fixture();
  const view = open();
  const id = randomUUID();
  invoke.mockResolvedValueOnce({ id, protocol: "local" } as never);
  const pending = view.request("files.connect");
  env.windows.clear();
  expect((await pending).error).toBeTruthy();
  expect(env.filesClosed).toHaveBeenCalledWith(id);
  view.session.close();
  expect(env.filesClosed).toHaveBeenCalledOnce();
});
it("requires a current exclusive lease and session generation and never replays Enter or paste", async () => {
  const { env, id, open, access, invoke } = fixture();
  const a = open(),
    b = open();
  expect((await a.request("input", { data: "\r" })).error).toBeTruthy();
  const lease = await a.attach();
  expect(lease).toBeTruthy();
  expect(await b.attach()).toBeUndefined();
  await a.request("input", { lease, data: "\r" });
  expect(invoke).toHaveBeenCalledOnce();
  await expect(a.session.receive({ kind: "input", seq: 1 })).rejects.toThrow();
  access.reclaim(id);
  expect(
    (await a.request("paste", { lease, text: "한글" })).error,
  ).toBeTruthy();
  await b.request("take");
  const fresh = b.messages.at(-2)?.lease;
  expect(fresh).toBeTruthy();
  env.states.get(id)!.generation = randomUUID();
  expect(
    (await b.request("input", { lease: fresh, data: "\r" })).error,
  ).toBeTruthy();
  b.session.close();
  expect(access.owners.size).toBe(0);
  expect(invoke).toHaveBeenCalledOnce();
});
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
it("bounds concurrent image buffers and expires idle uploads", async () => {
  vi.useFakeTimers();
  try {
    const images = new ImagePastes();
    const finish = vi.fn();
    const start = (id: string) =>
      images.receive(id, "image.start", { size: pixel.length }, finish);
    const token = await start("a");
    await start("b");
    await expect(start("c")).rejects.toThrow("다른 이미지");
    vi.advanceTimersByTime(60_001);
    await expect(start("c")).resolves.toBeTruthy();
    await expect(
      images.receive("a", "image.end", { token }, finish),
    ).rejects.toThrow("만료");
    expect(finish).not.toHaveBeenCalled();
    images.cancel("c");
  } finally {
    vi.useRealTimers();
  }
});
it("pastes only the host-generated, quoted PNG path into the controlled shell", async () => {
  const { env, id, invoke, open } = fixture();
  const root = path.resolve("release/checks");
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, "orbit paste "));
  const a = open();
  try {
    env.images.userData = dir;
    env.images.toPNG = vi.fn(() => pixel);
    const lease = await a.attach();
    expect(describe(env).imagePaste).toBe(true);
    const bytes = Buffer.concat([pixel, Buffer.alloc(imageBlockSize)]);
    const send = async () => {
      const { value: token } = await a.request("image.start", {
        lease,
        size: bytes.length,
      });
      expect(token).toBeTruthy();
      for (let offset = 0; offset < bytes.length; offset += imageBlockSize) {
        const data = bytes
          .subarray(offset, offset + imageBlockSize)
          .toString("base64");
        expect(
          (await a.request("image.part", { lease, token, offset, data })).error,
        ).toBeUndefined();
      }
      return {
        lease,
        token,
        bracketedPaste: true,
        text: "ignored",
        path: "ignored",
      };
    };
    const input = await send();
    const saved = await a.request("image.end", input);
    expect(saved.error).toBeUndefined();
    expect(saved.value).toBeUndefined();
    expect(env.images.toPNG).toHaveBeenCalledWith(bytes);
    const images = path.join(dir, "paste-images");
    const [name] = await readdir(images);
    expect(name).toMatch(/^[a-f0-9-]{36}\.png$/);
    const file = path.join(images, name);
    expect(env.protect).toHaveBeenCalledWith(file);
    expect(await readFile(file)).toEqual(pixel);
    expect(invoke).toHaveBeenCalledWith(
      "session.paste",
      {
        id,
        sessionInstanceId: env.states.get(id)!.generation,
        text: "'" + file + "'",
        bracketedPaste: true,
      },
      env.windows.get(1),
    );
    expect((await a.request("image.end", input)).error).toBeTruthy();
    expect(invoke).toHaveBeenCalledOnce();
    invoke.mockRejectedValueOnce(Error("paste failed"));
    expect((await a.request("image.end", await send())).error).toContain(
      "paste failed",
    );
    expect(await readdir(images)).toEqual([name]);
    vi.mocked(env.protect).mockRejectedValueOnce(Error("blocked"));
    expect((await a.request("image.end", await send())).error).toContain(
      "blocked",
    );
    expect(await readdir(images)).toEqual([name]);
    vi.mocked(env.protect).mockImplementationOnce(async () =>
      a.session.close(),
    );
    await a.request("image.end", await send());
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(await readdir(images)).toEqual([name]);
  } finally {
    a.session.close();
    await rm(dir, { recursive: true, force: true });
  }
});
it("rejects image uploads without control, after revocation, on SSH and on malformed input", async () => {
  const { env, tab, id, access, invoke, open } = fixture();
  const a = open();
  env.images.toPNG = vi.fn(() => pixel);
  const size = pixel.length;
  const lease = await a.attach();
  const start = async () =>
    (await a.request("image.start", { lease, size })).value;
  expect((await a.request("image.start", { size })).error).toBeTruthy();
  for (const invalid of [0, -1, 1.5, pasteImageLimit + 1])
    expect(
      (await a.request("image.start", { lease, size: invalid })).error,
    ).toBeTruthy();
  const aborted = await start();
  expect((await a.request("image.start", { lease, size })).error).toBeTruthy();
  await a.request("image.abort", { lease, token: aborted });
  const part = (token: string, bytes = pixel, offset = 0) =>
    a.request("image.part", {
      lease,
      token,
      offset,
      data: bytes.toString("base64"),
    });
  expect((await part(aborted)).error).toBeTruthy();
  expect((await part(await start(), pixel, 1)).error).toBeTruthy();
  expect((await part(await start(), pixel.subarray(1))).error).toBeTruthy();
  expect(
    (await a.request("image.end", { lease, token: await start() })).error,
  ).toBeTruthy();
  const tooLarge = Buffer.from(pixel);
  tooLarge.writeUInt32BE(64_000_001, 16);
  for (const bytes of [tooLarge, Buffer.alloc(size)]) {
    const token = await start();
    expect((await part(token, bytes)).error).toBeUndefined();
    expect((await a.request("image.end", { lease, token })).error).toBeTruthy();
  }
  const token = await start();
  expect((await part(token)).error).toBeUndefined();
  access.reclaim(id);
  const b = open();
  const fresh = await b.attach();
  expect(
    (await b.request("image.end", { lease: fresh, token })).error,
  ).toBeTruthy();
  tab.root = { kind: "pane", id, hostId: randomUUID() };
  expect((await b.request("image.start", { lease: fresh, size })).error).toBe(
    sshPasteMessage,
  );
  expect(env.images.toPNG).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
  b.session.close();
});
it("protects received files, rejects a duplicate name and discards cancelled transfers", async () => {
  const root = path.resolve("release/checks");
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, "passport-exchange-"));
  try {
    const file = path.join(dir, "test.txt");
    const protect = vi.fn(async () => {});
    const pipe = new Exchange(protect);
    const start = async () =>
      (await pipe.execute("file.start", {
        path: file,
        write: true,
        size: 3,
      })) as { token: string };
    let { token } = await start();
    await pipe.execute("file.abort", { token });
    expect(await readdir(dir)).toEqual([]);
    await writeFile(file, "existing");
    token = (await start()).token;
    await pipe.execute("file.part", {
      token,
      offset: 0,
      data: Buffer.from("abc").toString("base64"),
    });
    await expect(
      pipe.execute("file.end", { token, offset: 3 }),
    ).rejects.toThrow("같은 이름");
    expect(await readFile(file, "utf8")).toBe("existing");
    expect(await readdir(dir)).toEqual(["test.txt"]);
    expect(protect).toHaveBeenCalledOnce();
    for (const name of ["../secret", "AUX.txt", "file:stream", "..", "a\\b"])
      expect(() => safeName(name)).toThrow();
  } finally {
    await rm(dir, { recursive: true });
  }
});
