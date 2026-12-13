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
import { emptyDocument } from "../src/shared/model";
import { localWorkspace } from "../src/shared/local-workspace";
import type { RemoteMessage } from "../src/shared/remote";
import { terminalReport } from "../src/shared/remote";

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
        input: { id, stream, generation, ...fields },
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
    return { session, messages, request, attach };
  };
  return { env, invoke, id, tab, access, open };
}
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
