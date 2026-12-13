import { randomUUID } from "node:crypto";
import type { BrowserWindow } from "electron";
import { z } from "zod";
import type {
  Call,
  Calls,
  Layout,
  PassportDocument,
  SessionState,
  TransferJob,
  Workspace,
} from "../../shared/model";
import { panes, insertSplit, removeNode } from "../../shared/layout";
import { localWorkspace } from "../../shared/local-workspace";
import { cloneWorkspaces } from "../../shared/workspace-templates";
import type {
  RemoteWorkspace,
  RemoteMessage,
  Inbox,
} from "../../shared/remote";
import type { ShareSnapshot, ShareTransferState } from "../../shared/share";
import { errorMessage } from "../../shared/errors";
import { Exchange, safeName } from "./exchange";
import path from "node:path";
export type Environment = {
  windows: Map<number, BrowserWindow>;
  owners: Map<string, number>;
  states: Map<string, SessionState>;
  document: () => PassportDocument;
  moving: (id: string) => boolean;
  jobs: () => Map<string, TransferJob>;
  shareStatus: (id: string) => ShareTransferState;
  filesClosed: (id: string) => void;
  protect: (file: string) => Promise<void>;
  invoke: <K extends Call>(
    name: K,
    input: Calls[K]["input"],
    win: BrowserWindow,
  ) => Promise<Calls[K]["output"]>;
};
export function describe(env: Environment): RemoteWorkspace {
  const doc = env.document();
  const redact = (node: Layout): Layout =>
    node.kind === "pane"
      ? { kind: "pane", hostId: node.hostId, id: node.id }
      : {
          kind: "split",
          direction: node.direction,
          ratio: node.ratio,
          id: node.id,
          children: [redact(node.children[0]), redact(node.children[1])],
        };
  return {
    windows: [...env.windows.keys()],
    tabs: doc.workspaces
      .filter((w) => env.owners.has(w.id))
      .map(({ id, name, root }) => ({
        id,
        name,
        window: env.owners.get(id)!,
        root: redact(root),
      })),
    sessions: Object.fromEntries(
      [...env.states].map(([id, { status, generation, activeAgent }]) => [
        id,
        { status, generation, activeAgent },
      ]),
    ),
    hosts: doc.hosts.map(({ id, name, protocol }) => ({ id, name, protocol })),
    templates: doc.workspaceTemplates.map(({ id, name }) => ({ id, name })),
  };
}
export function inbox({
  endpoint,
  peers,
  messages,
  transfers,
  error,
}: ShareSnapshot): Inbox {
  return {
    enabled: !!endpoint,
    peers: peers.map(({ id, name }) => ({ id, name })),
    messages,
    transfers,
    error,
  };
}
const newTab = z
  .object({
    window: z.number().int().positive(),
    hostId: z.string().uuid().optional(),
    template: z.string().uuid().optional(),
    target: z.string().uuid().optional(),
    edge: z.enum(["right", "bottom"]).optional(),
  })
  .strict();
const stale = () => {
  throw Error("원격 창이나 터미널 세션이 변경되었습니다. 다시 선택하세요.");
};
type Watch = {
  owner: number;
  generation: string;
  stream: string;
  lease?: string;
  ready: boolean;
};
export class Access {
  readonly owners = new Map<string, WorkspaceSession>();
  reclaim(id: string) {
    const owner = this.owners.get(id);
    if (!owner) return;
    this.owners.delete(id);
    owner.release(id);
  }
}
export class WorkspaceSession {
  private readonly sentNotes: string[] = [];
  private watches = new Map<string, Watch>();
  private unread = new Set<string>();
  private endpoints = new Map<string, number>();
  private openingFiles = 0;
  private local = new Set<string>();
  private exchange: Exchange;
  private alive = true;
  private pending = 0;
  private lastSeq = 0;
  private saving = false;
  constructor(
    private env: Environment,
    private access: Access,
    private send: (msg: RemoteMessage) => void,
    private retire?: (ids: string[], instance: string) => void,
  ) {
    this.exchange = new Exchange(env.protect);
  }
  get count() {
    return [...this.watches.values()].filter((w) => w.lease).length;
  }
  output(id: string) {
    if (this.watches.has(id) || this.unread.has(id)) return;
    this.unread.add(id);
    this.send({ kind: "unread", id });
  }
  private win(id: number) {
    const w = this.env.windows.get(id);
    if (!w || w.isDestroyed()) return stale();
    return w;
  }
  private location(id: string) {
    const tab = this.env
      .document()
      .workspaces.find((t) => panes(t.root).some((p) => p.id === id));
    if (!tab || this.env.moving(tab.id)) return stale();
    const win = this.win(this.env.owners.get(tab.id)!);
    return { tab, win, pane: panes(tab.root).find((p) => p.id === id)! };
  }
  private current(id: string, w: Watch) {
    const s = this.env.states.get(id);
    if (s?.status !== "connected" || s.generation !== w.generation)
      return false;
    try {
      return this.location(id).win.id === w.owner;
    } catch {
      return false;
    }
  }
  refresh() {
    for (const [id, w] of this.watches)
      if (!this.current(id, w)) {
        this.unwatch(id);
        this.send({ kind: "retry", id, stream: w.stream });
      }
    for (const id of this.unread)
      if (!this.env.states.has(id)) this.unread.delete(id);
    this.send({ kind: "workspace", value: describe(this.env) });
  }
  release(id: string) {
    const w = this.watches.get(id);
    if (w) {
      w.lease = undefined;
      this.send({ kind: "control", id, stream: w.stream });
    }
  }
  private unwatch(id: string) {
    const w = this.watches.get(id);
    if (!w) return;
    if (w.lease) this.access.reclaim(id);
    this.watches.delete(id);
    const win = this.env.windows.get(w.owner);
    if (win && !win.isDestroyed())
      win.webContents.send("remote:event", {
        kind: "detach",
        stream: w.stream,
      });
  }
  frame(owner: number, msg: RemoteMessage) {
    const w = this.watches.get(msg.id);
    if (
      !w ||
      w.owner !== owner ||
      w.stream !== msg.stream ||
      !this.current(msg.id, w)
    )
      return;
    if (msg.frame.kind === "screen") w.ready = true;
    this.send({ ...msg.frame, id: msg.id, stream: w.stream });
  }
  jobs() {
    const jobs = [...this.env.jobs().values()].filter(
      (j) => this.endpoints.has(j.source) && this.endpoints.has(j.destination),
    );
    this.send({ kind: "jobs", value: jobs });
  }
  close() {
    this.alive = false;
    this.exchange.close();
    for (const id of this.watches.keys()) this.unwatch(id);
    for (const id of this.endpoints.keys()) this.env.filesClosed(id);
    this.endpoints.clear();
  }
  async receive(msg: RemoteMessage) {
    if (
      !this.alive ||
      !msg ||
      !Number.isSafeInteger(msg.seq) ||
      msg.seq <= this.lastSeq ||
      this.pending >= 512
    )
      throw Error();
    this.lastSeq = msg.seq;
    this.pending++;
    try {
      const value = await this.action(msg.kind, msg.input ?? {});
      if (this.alive) this.send({ kind: "reply", seq: msg.seq, value });
    } catch (e) {
      if (this.alive)
        this.send({ kind: "reply", seq: msg.seq, error: errorMessage(e) });
    } finally {
      this.pending--;
    }
  }
  private async add(input: unknown) {
    const i = newTab.parse(input),
      env = this.env,
      win = this.win(i.window),
      doc = { ...env.document() };
    let tab: Workspace;
    if (i.template) {
      const t = doc.workspaceTemplates.find((t) => t.id === i.template);
      if (!t || i.target) throw Error("템플릿을 찾을 수 없습니다.");
      tab = cloneWorkspaces(
        t.workspaces,
        t.activeWorkspaceId,
        t.activePaneId,
        randomUUID,
      ).workspaces[0];
    } else {
      tab = localWorkspace(doc, randomUUID(), randomUUID());
      if (i.hostId) {
        const host = doc.hosts.find(
          (h) => h.id === i.hostId && h.protocol === "ssh",
        );
        if (!host) throw Error("등록한 SSH 호스트만 열 수 있습니다.");
        tab.name = host.name;
        tab.root = { kind: "pane", hostId: host.id, id: randomUUID() };
      }
    }
    const added = panes(tab.root);
    let target = tab;
    if (i.target) {
      const current = this.location(i.target);
      if (current.win !== win) return stale();
      target = {
        ...current.tab,
        root: insertSplit(
          current.tab.root,
          i.target,
          tab.root,
          i.edge ?? "right",
          randomUUID(),
        ),
      };
      doc.workspaces = doc.workspaces.map((w) =>
        w.id === target.id ? target : w,
      );
    } else doc.workspaces = [...doc.workspaces, tab];
    if (doc.workspaces.flatMap((w) => panes(w.root)).length > 32)
      throw Error("터미널은 최대 32개입니다.");
    await env.invoke("save", doc, win);
    // Publish the new ID before the reply. A fast connect can finish before
    // the coalesced document event reaches the viewer.
    this.refresh();
    for (const pane of added) {
      if (!this.alive) return;
      await env.invoke(
        "session.connect",
        { id: pane.id, hostId: pane.hostId, onlyIfDisconnected: true },
        win,
      );
    }
    return target.id;
  }
  private async action(op: string, i: any) {
    const env = this.env,
      { id, stream } = i;
    const invoke = env.invoke;
    const first = () => this.win(env.windows.keys().next().value!);
    switch (op) {
      case "retire": {
        // Only the initial message on a newly authenticated link may identify
        // its predecessors. Normal control requests still require a new lease.
        if (this.lastSeq !== 1 || !this.retire) return stale();
        const token = z.string().regex(/^[\w-]{43}$/);
        const { ids, instance } = z
          .strictObject({ ids: z.array(token).max(48), instance: token })
          .parse(i);
        this.retire(ids, instance);
        return;
      }
      case "watch": {
        const { win } = this.location(id);
        const w: Watch = {
          owner: win.id,
          stream: z.string().uuid().parse(stream),
          generation: z.string().uuid().parse(i.generation),
          ready: false,
        };
        if (!this.current(id, w)) return stale();
        this.unwatch(id);
        this.watches.set(id, w);
        this.unread.delete(id);
        win.webContents.send("remote:event", {
          kind: "attach",
          id,
          stream,
          generation: w.generation,
        });
        return;
      }
      case "unwatch":
        if (this.watches.get(id)?.stream === stream) this.unwatch(id);
        return;
      case "take":
      case "release":
      case "input":
      case "paste": {
        const w = this.watches.get(id);
        if (!w || !w.ready || w.stream !== stream || !this.current(id, w))
          return stale();
        if (op === "take") {
          if (this.access.owners.has(id) && this.access.owners.get(id) !== this)
            throw Error("다른 기기가 이 패널을 조작 중입니다.");
          this.access.owners.set(id, this);
          w.lease = randomUUID();
          this.send({ kind: "control", id, stream, lease: w.lease });
          return;
        }
        if (
          !w.lease ||
          i.lease !== w.lease ||
          this.access.owners.get(id) !== this
        )
          throw Error("조작권을 다시 받으세요.");
        if (op === "release") return this.access.reclaim(id);
        const args = { id, sessionInstanceId: w.generation };
        if (op === "paste")
          return invoke(
            "session.paste",
            { ...args, text: i.text, bracketedPaste: i.bracketedPaste },
            this.win(w.owner),
          );
        return invoke(
          "session.input",
          { ...args, data: i.data, binary: i.binary },
          this.win(w.owner),
        );
      }
      case "connect": {
        const { win, pane } = this.location(id);
        return invoke(
          "session.connect",
          { id, hostId: pane.hostId, onlyIfDisconnected: true },
          win,
        );
      }
      case "add": {
        if (this.saving) throw Error("탭 생성 중입니다.");
        this.saving = true;
        try {
          return await this.add(i);
        } finally {
          this.saving = false;
        }
      }
      case "move": {
        const { win, tab } = this.location(id);
        if (tab.id !== i.workspaceId) return stale();
        if (
          panes(tab.root).some(
            (p) =>
              this.access.owners.has(p.id) &&
              this.access.owners.get(p.id) !== this,
          )
        )
          throw Error("다른 기기가 조작 중입니다.");
        return invoke(
          "window.move",
          { workspaceId: tab.id, target: i.target },
          win,
        );
      }
      case "close": {
        const { win, tab } = this.location(id);
        if (
          this.saving ||
          tab.id !== i.workspaceId ||
          env.states.get(id)?.generation !== i.generation
        )
          return stale();
        if (this.access.owners.has(id) && this.access.owners.get(id) !== this)
          throw Error("다른 기기가 조작 중입니다.");
        const root = removeNode(tab.root, id),
          doc = { ...env.document() };
        doc.workspaces = doc.workspaces.flatMap((t) =>
          t.id !== tab.id ? [t] : root ? [{ ...t, root }] : [],
        );
        await invoke("save", doc, win);
        return;
      }
      case "inbox": {
        const box = inbox(await invoke("share.state", undefined, first()));
        // Only report this session's sends. No paths, error text or arbitrary ID queries.
        box.receipts = this.sentNotes.map((id) => {
          try {
            return { id, state: env.shareStatus(id) };
          } catch {
            return { id, state: "unknown" as const };
          }
        });
        return box;
      }
      case "share.send": {
        const result = await invoke("share.send", i, first());
        this.sentNotes.unshift(result.id);
        this.sentNotes.length = Math.min(this.sentNotes.length, 8);
        return result;
      }
      case "share.approve":
      case "share.cancel":
      case "share.message":
      case "share.deleteMessage":
      case "activity.read":
        return invoke(op, i, first());
      case "activities":
        return invoke("activity.list", undefined, first());
      case "file.start": {
        if (!this.local.has(id) || !this.endpoints.has(id))
          throw Error("원격지 PC의 파일 위치를 연결하세요.");
        const folder = z.string().max(4096).parse(i.path);
        if (!path.isAbsolute(folder)) throw Error("절대 경로를 선택하세요.");
        return this.exchange.execute(op, {
          path: path.join(folder, safeName(i.name)),
          write: i.write,
          size: i.size,
        });
      }
      case "file.part":
      case "file.end":
      case "file.abort":
        return this.exchange.execute(op, i);
      case "files.connect": {
        if (this.endpoints.size + this.openingFiles >= 8)
          throw Error("먼저 파일 연결을 닫아 주세요.");
        const win = first();
        this.openingFiles++;
        try {
          const endpoint = await invoke(
            "files.connect",
            { hostId: i.hostId },
            win,
          );
          if (
            !this.alive ||
            win.isDestroyed() ||
            env.windows.get(win.id) !== win
          ) {
            env.filesClosed(endpoint.id);
            return stale();
          }
          if (endpoint.protocol === "local") this.local.add(endpoint.id);
          this.endpoints.set(endpoint.id, win.id);
          return endpoint;
        } finally {
          this.openingFiles--;
        }
      }
      case "files.action":
      case "files.list":
      case "files.close": {
        const win = this.win(this.endpoints.get(id)!);
        const result = await invoke(op, i, win);
        if (op === "files.close") {
          this.endpoints.delete(id);
          this.local.delete(id);
        }
        return result;
      }
      case "transfer.add": {
        const win = this.win(this.endpoints.get(i.source)!);
        if (win.id !== this.endpoints.get(i.destination)) return stale();
        return invoke(op, i, win);
      }
      case "transfer.cancel":
      case "transfer.retry": {
        const job = env.jobs().get(id);
        if (!job || !this.endpoints.has(job.destination)) return stale();
        return invoke(op, i, this.win(this.endpoints.get(job.source)!));
      }
      default:
        throw Error("원격에서 허용되지 않은 작업입니다.");
    }
  }
}
