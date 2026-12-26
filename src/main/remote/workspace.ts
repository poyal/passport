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
import {
  panes,
  insertSplit,
  removeNode,
  moveLayout,
  replaceNode,
} from "../../shared/layout";
import { layoutCommand } from "../../shared/remote-layout";
import { localWorkspace } from "../../shared/local-workspace";
import { cloneWorkspaces } from "../../shared/workspace-templates";
import type {
  RemoteWorkspace,
  RemoteMessage,
  Inbox,
} from "../../shared/remote";
import type { ShareSnapshot, ShareTransferState } from "../../shared/share";
import { errorMessage } from "../../shared/errors";
import { requestCause } from "../../shared/remote-events";
import type { ShellId } from "../../shared/terminal-config";
import { sshPasteMessage } from "../../shared/paste";
import { remoteHint } from "../../shared/remote";
import { savePasteImage } from "../terminal-clipboard";
import { ImagePastes } from "./images";
import { Exchange, safeName } from "./exchange";
import { DeviceUsageMonitor } from "./device-usage";
import path from "node:path";
export type Environment = {
  windows: Map<number, BrowserWindow>;
  owners: Map<string, number>;
  states: Map<string, SessionState>;
  checkInputMode?: (id: string) => void;
  readlineEnabled?: (id: string) => boolean;
  images: {
    userData: string;
    toPNG: (bytes: Buffer) => Buffer;
    shell: (id: string) => ShellId | undefined;
  };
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
    deviceUsage: true,
    progressiveHistory: true,
    imagePaste: true,
    layoutActions: true,
    windows: [...env.windows.keys()],
    tabs: doc.workspaces
      .filter((w) => env.owners.has(w.id))
      .map(({ id, name, root, icon, color }) => ({
        id,
        name,
        icon,
        color,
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
  progressive: boolean;
  historyRun?: string;
  hints?: {
    version: number;
    echoed: boolean;
    offer?: { token: string; suffix: string };
  };
};
const historyRequest = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    run: z.uuid(),
    hashes: z.array(z.string().regex(/^(?:[a-f0-9]{64})?$/)).max(1024),
  }),
  z.object({
    action: z.literal("ack"),
    run: z.uuid(),
    index: z.int().nonnegative(),
  }),
  z.object({ action: z.literal("cancel"), run: z.uuid() }),
]);
export class Access {
  readonly usage = new DeviceUsageMonitor();
  readonly owners = new Map<string, WorkspaceSession>();
  readonly images = new ImagePastes();
  reclaim(id: string) {
    const owner = this.owners.get(id);
    if (!owner) return;
    this.owners.delete(id);
    this.images.cancel(id);
    owner.release(id);
  }
}
export class WorkspaceSession {
  private stopUsage?: () => void;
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
  hiddenInputChanged(id: string) {
    const w = this.watches.get(id);
    if (
      !w?.lease ||
      this.access.owners.get(id) !== this ||
      !this.current(id, w)
    )
      return;
    this.send({
      kind: "hidden-input",
      id,
      stream: w.stream,
      lease: w.lease,
      active: this.env.states.get(id)?.hiddenInput === true,
    });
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
  private hintControl(id: string, w: Watch) {
    if (!w.hints) return;
    w.hints = { version: 0, echoed: true };
    const win = this.env.windows.get(w.owner);
    if (win && !win.isDestroyed())
      win.webContents.send("remote:event", {
        kind: "hint-control",
        id,
        stream: w.stream,
        generation: w.generation,
        lease: w.lease,
      });
  }
  release(id: string) {
    const w = this.watches.get(id);
    if (w) {
      w.lease = undefined;
      this.hintControl(id, w);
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
    if (msg.frame.kind === "hint") {
      if (
        !w.ready ||
        !w.hints?.echoed ||
        !w.lease ||
        this.access.owners.get(msg.id) !== this ||
        w.lease !== msg.frame.lease ||
        this.env.states.get(msg.id)?.activeAgent
      )
        return;
      const result = remoteHint.safeParse(msg.frame);
      if (!result.success) return;
      const token = randomUUID();
      w.hints.offer = { token, suffix: result.data.suffix };
      this.send({
        kind: "hint",
        id: msg.id,
        stream: w.stream,
        lease: w.lease,
        version: w.hints.version,
        token,
        ...result.data,
      });
      return;
    }
    if (msg.frame.kind === "screen") w.ready = true;
    if (w.hints && ["output", "size", "screen"].includes(msg.frame.kind)) {
      w.hints.offer = undefined;
      w.hints.echoed = true;
    }
    if (
      msg.frame.kind === "history" &&
      (!w.historyRun || msg.frame.run !== w.historyRun)
    )
      return;
    this.send({
      ...msg.frame,
      id: msg.id,
      stream: w.stream,
      ...(msg.frame.kind === "screen" && w.hints
        ? { readlineHints: true }
        : {}),
    });
  }
  jobs() {
    const jobs = [...this.env.jobs().values()].filter(
      (j) => this.endpoints.has(j.source) && this.endpoints.has(j.destination),
    );
    this.send({ kind: "jobs", value: jobs });
  }
  close() {
    this.alive = false;
    this.stopUsage?.();
    this.stopUsage = undefined;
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
      // Time through admission to the host input queue, not shell execution.
      const start = msg.kind === "input" ? performance.now() : undefined;
      const value = await this.action(msg.kind, msg.input ?? {});
      if (this.alive)
        this.send({
          kind: "reply",
          seq: msg.seq,
          value,
          ...(start === undefined
            ? {}
            : { hostMs: Math.round(performance.now() - start) }),
        });
    } catch (e) {
      if (this.alive) {
        const cause =
          e instanceof z.ZodError
            ? "validation"
            : e instanceof Error
              ? requestCause.safeParse((e as NodeJS.ErrnoException).code).data
              : undefined;
        this.send({
          kind: "reply",
          seq: msg.seq,
          error: errorMessage(e),
          ...(cause && { cause }),
        });
      }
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
  private async layout(input: unknown) {
    const { workspaceId, window, action } = layoutCommand.parse(input);
    const env = this.env,
      win = this.win(window);
    const doc = { ...env.document() };
    const lookup = (id: string) => {
      const tab = doc.workspaces.find((t) => t.id === id);
      if (!tab || env.owners.get(id) !== window || env.moving(id))
        return stale();
      return tab;
    };
    const tab = lookup(workspaceId);
    const list = panes(tab.root);
    const available = (id: string) => {
      const owner = this.access.owners.get(id);
      if (owner && owner !== this) throw Error("다른 기기가 조작 중입니다.");
    };
    const update = (tab: Workspace) => {
      doc.workspaces = doc.workspaces.map((t) => (t.id === tab.id ? tab : t));
    };
    let selected: string | undefined;
    switch (action.kind) {
      case "edit": {
        const { name, icon, color } = action;
        update({ ...tab, name, icon, color });
        break;
      }
      case "order": {
        const source = lookup(action.source);
        const next = [...doc.workspaces];
        const to = next.indexOf(tab);
        next.splice(next.indexOf(source), 1);
        next.splice(to, 0, source);
        doc.workspaces = next;
        break;
      }
      case "detach":
      case "move": {
        const pane = list.find((p) => p.id === action.id);
        if (!pane) return stale();
        available(pane.id);
        if (action.kind === "detach") {
          const root = removeNode(tab.root, pane.id);
          if (!root) return stale();
          update({ ...tab, root });
          selected = randomUUID();
          const name = pane.local
            ? "로컬 터미널"
            : doc.hosts.find((h) => h.id === pane.hostId)?.name || "서버";
          doc.workspaces.push({ id: selected, name, root: pane });
        } else {
          const destination = lookup(action.destination);
          if (
            action.target === pane.id ||
            !panes(destination.root).some((p) => p.id === action.target)
          )
            return stale();
          available(action.target);
          doc.workspaces = moveLayout(
            doc.workspaces,
            tab.id,
            pane.id,
            destination.id,
            action.target,
            action.edge,
            randomUUID(),
          );
          selected = destination.id;
        }
        break;
      }
      case "resize": {
        const find = (n: Layout): Layout | undefined =>
          n.id === action.id
            ? n
            : n.kind === "split"
              ? (find(n.children[0]) ?? find(n.children[1]))
              : undefined;
        const split = find(tab.root);
        if (split?.kind !== "split") return stale();
        update({
          ...tab,
          root: replaceNode(tab.root, split.id, {
            ...split,
            ratio: action.ratio,
          }),
        });
        break;
      }
      case "template": {
        if (doc.workspaceTemplates.length >= 100)
          throw Error("템플릿은 최대 100개까지 저장할 수 있습니다.");
        const saved = {
          id: randomUUID(),
          name: action.name,
          ...cloneWorkspaces([tab], tab.id, list[0].id, randomUUID),
        };
        doc.workspaceTemplates = [...doc.workspaceTemplates, saved];
        break;
      }
      case "close":
      case "disconnect": {
        // A confirmation covers exactly the panes and sessions the viewer saw.
        const check = (id: string, index: number) => {
          const prior = action.snapshot[index],
            current = env.states.get(id);
          if (
            !this.alive ||
            prior?.id !== id ||
            prior.generation !== current?.generation ||
            prior.status !== current?.status ||
            this.location(id).win !== win ||
            this.location(id).tab.id !== tab.id
          )
            return stale();
          available(id);
        };
        if (list.length !== action.snapshot.length) return stale();
        list.forEach((p, index) => check(p.id, index));
        if (action.kind === "disconnect") {
          for (const [index, p] of list.entries()) {
            check(p.id, index);
            if (
              ["connected", "connecting"].includes(
                env.states.get(p.id)?.status || "",
              )
            )
              await env.invoke("session.close", { id: p.id }, win);
          }
          this.refresh();
          return;
        }
        doc.workspaces = doc.workspaces.filter((t) => t.id !== tab.id);
        break;
      }
    }
    await env.invoke("save", doc, win);
    if (this.alive) this.refresh();
    return selected;
  }
  private async action(op: string, i: any) {
    const env = this.env,
      { id, stream } = i;
    const invoke = env.invoke;
    const first = () => this.win(env.windows.keys().next().value!);
    switch (op) {
      case "device-usage":
        if (z.boolean().parse(i)) {
          this.stopUsage ??= this.access.usage.subscribe((value) =>
            this.send({ kind: "device-usage", value }),
          );
        } else {
          this.stopUsage?.();
          this.stopUsage = undefined;
        }
        return;
      case "probe":
        // A round trip through the workspace request handler. This does
        // not replace a watch, acquire control or touch a terminal.
        return;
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
        const { win, pane } = this.location(id);
        const w: Watch = {
          owner: win.id,
          stream: z.string().uuid().parse(stream),
          generation: z.string().uuid().parse(i.generation),
          ready: false,
          progressive: i.history === true && i.progressive === true,
          hints:
            i.readlineHints === true && pane.local && env.readlineEnabled?.(id)
              ? { version: 0, echoed: true }
              : undefined,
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
          history: i.history === true,
          progressive: w.progressive,
        });
        return;
      }
      case "history": {
        const w = this.watches.get(id);
        if (
          !w?.ready ||
          !w.progressive ||
          w.stream !== stream ||
          w.generation !== i.generation ||
          !this.current(id, w)
        )
          return stale();
        const request = historyRequest.parse(i);
        if (request.action === "start") w.historyRun = request.run;
        else if (w.historyRun !== request.run) return stale();
        if (request.action === "cancel") w.historyRun = undefined;
        this.win(w.owner).webContents.send("remote:event", {
          kind: "history",
          id,
          stream,
          generation: w.generation,
          ...request,
        });
        return;
      }
      case "unwatch":
        if (this.watches.get(id)?.stream === stream) this.unwatch(id);
        return;
      case "take":
      case "release":
      case "input":
      case "image.start":
      case "image.part":
      case "image.end":
      case "image.abort":
      case "paste": {
        const w = this.watches.get(id);
        if (!w || !w.ready || w.stream !== stream || !this.current(id, w))
          return stale();
        if (op === "take") {
          if (this.access.owners.has(id) && this.access.owners.get(id) !== this)
            throw Error("다른 기기 또는 창에서 이 패널을 사용 중입니다.");
          this.access.images.cancel(id);
          this.env.checkInputMode?.(id);
          this.access.owners.set(id, this);
          w.lease = randomUUID();
          this.send({
            kind: "control",
            id,
            stream,
            lease: w.lease,
            ...(this.env.states.get(id)?.hiddenInput
              ? { hiddenInput: true }
              : {}),
          });
          this.hintControl(id, w);
          return;
        }
        if (
          !w.lease ||
          i.lease !== w.lease ||
          this.access.owners.get(id) !== this
        )
          throw Error("이 패널에서 ‘입력 재개’를 누른 뒤 다시 입력하세요.");
        if (op === "release") return this.access.reclaim(id);
        const args = { id, sessionInstanceId: w.generation };
        // Validate against the last offer on this lease, once. A remote
        // viewer cannot query arbitrary drafts or choose the accepted text.
        const offer = w.hints?.offer;
        if (w.hints) {
          w.hints.offer = undefined;
          w.hints.echoed = false;
          if (Number.isSafeInteger(i.hintVersion))
            w.hints.version = i.hintVersion;
        }
        if (op === "input" && i.hintToken !== undefined) {
          if (
            !offer ||
            offer.token !== i.hintToken ||
            env.states.get(id)?.activeAgent
          )
            return;
          return invoke(
            "session.input",
            { ...args, data: offer.suffix },
            this.win(w.owner),
          );
        }
        const paste = (text: string) =>
          invoke(
            "session.paste",
            { ...args, text, bracketedPaste: i.bracketedPaste },
            this.win(w.owner),
          );
        if (op === "paste") return paste(i.text);
        if (op === "input")
          return invoke(
            "session.input",
            { ...args, data: i.data, binary: i.binary },
            this.win(w.owner),
          );
        if (!this.location(id).pane.local) throw Error(sshPasteMessage);
        const shell = env.images.shell(id);
        if (!shell) return stale();
        return this.access.images.receive(id, op, i, async (bytes, active) => {
          const check = () => {
            active();
            if (
              !this.alive ||
              this.watches.get(id) !== w ||
              w.lease !== i.lease ||
              this.access.owners.get(id) !== this ||
              !this.current(id, w) ||
              !this.location(id).pane.local ||
              env.images.shell(id) !== shell
            )
              return stale();
          };
          await savePasteImage(
            bytes,
            { ...env.images, shell, check, protect: env.protect },
            paste,
          );
        });
      }
      case "connect": {
        const { win, pane } = this.location(id);
        return invoke(
          "session.connect",
          { id, hostId: pane.hostId, onlyIfDisconnected: true },
          win,
        );
      }
      case "layout":
      case "add": {
        if (this.saving) throw Error("탭 변경 중입니다.");
        this.saving = true;
        try {
          return op === "add" ? await this.add(i) : await this.layout(i);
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
