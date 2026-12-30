import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  powerMonitor,
  powerSaveBlocker,
  safeStorage,
} from "electron";
import { Exchange, safeName } from "./exchange";
import { writeFile } from "node:fs/promises";
import {
  diagnosticSamples,
  diagnosticEnvironment,
  type DiagnosticReport,
} from "../../shared/remote-diagnostics";
import path from "node:path";
import { Group } from "./group";
import {
  parseRestart,
  restartSdp,
  RestartSequence,
  parseResume,
  resumeSdp,
} from "./ice-restart";
import { Access, WorkspaceSession, type Environment } from "./workspace";
import { random, type Signal } from "./protocol";
import {
  viewerName,
  type RemoteMessage,
  type GroupState,
} from "../../shared/remote";
import type { AppEvent } from "../../shared/model";
import { errorMessage } from "../../shared/errors";
import { platform } from "../platform";
import { bindPasswordInput } from "../password-input";
import { PowerSource, RemotePower, initialPower } from "./power";
import { sendWake, wakeNetworks } from "./wake";
import { localBinding, type LocalBinding } from "./lan";
import { ViewerRepaint } from "./viewer-repaint";
import { ViewerFolder } from "./viewer-folder";
import { GuideGrace } from "./guide-grace";
import { OrbitAuthorization } from "./owner-auth";
import {
  EventTimeline,
  diagnosticEvents,
  basicEvents,
  eventInfo,
  type EventContext,
  type EventDetail,
  type EventCode,
} from "../../shared/remote-events";

type Peer = {
  sid: string;
  instance?: string;
  device: string;
  win: BrowserWindow;
  host?: WorkspaceSession;
  binding?: LocalBinding;
  offerRoute?: string;
  supportsEvents?: boolean;
  supportsEventDetails?: boolean;
  supportsRestart?: boolean;
  restart: RestartSequence;
  sharingEvents?: boolean;
  ready: boolean;
  timeout: NodeJS.Timeout;
};
type Viewer = {
  previous?: string;
  win: BrowserWindow;
  locked: boolean;
  repaint: ViewerRepaint;
  device: string;
  online: boolean;
  tab?: string;
  exchange?: Exchange;
  folder?: ViewerFolder;
};
type RestoreViewer = Pick<Viewer, "device" | "tab"> & {
  bounds: Electron.Rectangle;
  maximized: boolean;
  minimized: boolean;
};
const post = (win: BrowserWindow, msg: RemoteMessage) => {
  if (!win.isDestroyed() && !win.webContents.isDestroyed())
    win.webContents.send("remote:event", msg);
};
export class RemoteController {
  private readonly environment = diagnosticEnvironment.safeParse({
    arch: process.arch,
    os: process.getSystemVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  }).data;
  private readonly instance = random();
  private group = new Group(
    path.join(app.getPath("userData"), "remote-device.bin"),
    safeStorage,
    () => this.changed(),
    (s) => this.incoming(s),
  );
  private peers = new Map<string, Peer>();
  // Key by the authenticated device, never by its display name or a value
  // supplied in a workspace request. Preserve short outages across sessions.
  private hostEvents = new Map<string, EventTimeline>();
  private recordHost(
    p: Peer,
    code: EventCode,
    detail?: EventDetail,
    context?: EventContext,
  ) {
    if (!p.host || !this.group.receiving || !this.group.active(p.device))
      return;
    const log = this.hostEvents.get(p.device) ?? new EventTimeline();
    this.hostEvents.delete(p.device);
    this.hostEvents.set(p.device, log);
    if (this.hostEvents.size > 24) {
      const oldest = this.hostEvents.keys().next().value!;
      this.hostEvents.get(oldest)?.clear();
      this.hostEvents.delete(oldest);
    }
    log.record(code, detail, context);
  }
  private systemEvent(code: "suspend" | "resume") {
    for (const { win, locked } of this.viewers.values())
      if (!locked) post(win, { kind: "system-event", code });
    for (const p of this.peers.values()) this.recordHost(p, code);
  }
  private async shareEvents(win: BrowserWindow, sid: string) {
    const p = this.peers.get(sid);
    const available = () =>
      p?.host &&
      p.ready &&
      p.supportsEvents &&
      this.peers.get(sid) === p &&
      this.group.active(p.device) &&
      this.group.receiving &&
      !this.grace.overdue &&
      !this.locked &&
      !this.suspended &&
      !win.isDestroyed();
    if (!p || p.sharingEvents || !available())
      throw Error("진단 공유가 가능한 연결을 확인하세요.");
    p.sharingEvents = true;
    try {
      const { response } = await dialog.showMessageBox(win, {
        type: "question",
        message:
          (this.group.member(p.device)?.name ?? "") +
          " (" +
          p.device.slice(0, 12) +
          ")에 진단 기록을 한 번 공유할까요?",
        detail:
          "최근 10분의 오류 종류, 앱 코드 위치, 당시 창과 통신 상태를 선택한 원격 창에 보냅니다. 같은 기기의 다른 원격 창과 재연결 전 기록도 포함될 수 있습니다. 오류 원문과 입력 내용은 제외합니다. 받는 사람이 파일로 저장하거나 안내 서버에 첨부할 수 있습니다.",
        buttons: ["취소", "한 번 공유"],
        defaultId: 0,
        cancelId: 0,
      });
      if (response !== 1) return;
      if (!available()) throw Error("연결이 변경되어 공유하지 않았습니다.");
      const events = this.hostEvents.get(p.device)?.snapshot();
      if (!events?.length)
        throw Error("최근 10분 동안 공유할 기록이 없습니다.");
      this.deliver(p, {
        kind: "diagnostic-events",
        events: p.supportsEventDetails ? events : basicEvents(events),
      });
    } finally {
      p.sharingEvents = false;
    }
  }
  private grace = new GuideGrace(() => this.expireLinks());
  private expireLinks() {
    for (const peer of this.peers.values()) {
      // Tell the viewer why this session ended before closing its channel.
      // Explicit disconnects must never enter the automatic retry path.
      if (peer.host) this.deliver(peer, { kind: "guide-expired" });
      this.drop(
        peer,
        "안내 서버에서 등록 상태를 확인할 때까지 원격 접속 대기 중",
      );
    }
  }
  private guideState(p: Peer) {
    if (!p.ready) return;
    if (p.host)
      this.deliver(p, { kind: "host-guide", waiting: this.grace.waiting });
    else
      post(p.win, {
        kind: "local-guide",
        sid: p.sid,
        waiting: this.grace.waiting,
      });
  }
  // A viewer may be destroyed before WebRTC can report its close to the
  // remote host. Keep only recently closed outbound link IDs, never live ones.
  private retired = new Map<
    string,
    { device: string; until: number; viewer: number }
  >();
  private stopped = new Map<string, string>();
  private viewers = new Map<number, Viewer>();
  private readonly authorization = new OrbitAuthorization();
  private locked = false;
  private restore: RestoreViewer[] = [];
  private viewerColor?: string;
  private lastTab = new Map<string, string>();
  private access = new Access();
  private lastWake = 0;
  private source = new PowerSource(platform.powerSource, () => this.power());
  private powerGuard = new RemotePower(
    platform.batteryPercent,
    () => {
      const id = powerSaveBlocker.start("prevent-app-suspension");
      return () => powerSaveBlocker.stop(id);
    },
    () => {
      this.notify();
      for (const p of this.peers.values())
        if (p.host && p.ready && this.group.receiving) this.battery(p);
    },
  );
  private refreshing?: NodeJS.Timeout;
  private suspended = false;
  private dirty = new Set<string>();
  constructor(
    private env: Environment,
    private hidden: boolean,
    private offscreen: boolean,
  ) {
    ipcMain.handle("remote:request", async (event, msg: RemoteMessage) => {
      try {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (
          !win ||
          event.senderFrame !== win.webContents.mainFrame ||
          (!this.viewers.has(win.id) && !env.windows.has(win.id))
        )
          throw Error("잘못된 창입니다.");
        return { value: await this.request(win, msg) };
      } catch (e) {
        return { error: errorMessage(e) };
      }
    });
    powerMonitor.on("on-ac", this.onAC);
    powerMonitor.on("on-battery", this.onBattery);
    powerMonitor.on("suspend", this.suspend);
    powerMonitor.on("resume", this.resume);
    powerMonitor.on("lock-screen", this.lock);
    powerMonitor.on("unlock-screen", this.unlock);
    this.group.start();
    this.power();
  }
  private suspend = () => {
    this.systemEvent("suspend");
    this.suspended = true;
    this.power();
  };
  private resume = () => {
    this.systemEvent("resume");
    this.suspended = false;
    if (this.grace.overdue) this.expireLinks();
    this.power();
    this.recoverViewers();
  };
  private recoverViewers = () => {
    for (const { repaint } of this.viewers.values()) repaint.schedule(true);
  };
  private lock = () => {
    if (this.locked) return;
    this.locked = true;
    this.authorization.clear();
    for (const win of this.env.windows.values())
      post(win, { kind: "owner-locked" });
    // The RTC stream and local scrollback live inside the viewer renderer.
    // Destroy it so even a paused renderer cannot retain the session.
    for (const { win, device, tab } of [...this.viewers.values()]) {
      if (win.isDestroyed()) continue;
      this.restore.push({
        device,
        tab,
        bounds: win.getNormalBounds(),
        maximized: win.isMaximized(),
        minimized: win.isMinimized(),
      });
      if (!this.hidden) win.hide();
      win.destroy();
    }
    this.notify();
  };
  private unlock = () => {
    // Some desktops deliver only the unlock event after display sleep.
    if (!this.locked) this.lock();
    this.locked = false;
    for (const saved of this.restore.splice(0)) {
      if (this.group.active(saved.device))
        void this.viewer(saved.device, saved.tab, saved).catch(() => {
          console.warn("[Orbit] could not reopen locked viewer");
        });
    }
  };
  private async authorize(
    win: BrowserWindow,
    reason: string,
    valid: () => boolean,
    connection?: { device: string; remember: boolean },
  ) {
    const self = this.group.id;
    const current = () =>
      !!self &&
      this.group.id === self &&
      !this.locked &&
      !this.suspended &&
      !win.isDestroyed() &&
      !win.webContents.isDestroyed() &&
      powerMonitor.getSystemIdleState(1) !== "locked" &&
      valid();
    await this.authorization.authorize(connection, current, () =>
      platform.authenticateOwner(win, reason),
    );
    if (!current()) throw Error("기기 상태가 변경되었습니다. 다시 시도하세요.");
    this.notify();
  }
  private async authorizeConnection(
    win: BrowserWindow,
    id: string,
    remember: boolean,
  ) {
    const peer = this.group.member(id);
    if (!peer || !this.group.available(id))
      throw Error("안내 서버와 상대 기기의 연결을 확인하세요.");
    await this.authorize(
      win,
      "Passport 원격 접속 · " +
        peer.name +
        " (" +
        id.slice(0, 12) +
        ")" +
        (remember ? " · PC 잠금 또는 앱 종료까지 이 기기 인증 생략" : ""),
      () => this.group.available(id),
      { device: id, remember },
    );
  }
  private battery(p: Peer) {
    this.deliver(p, {
      kind: "battery",
      warning: this.powerGuard.state.warning,
    });
  }
  private onAC = () => {
    this.source.event(false);
    this.power();
  };
  private onBattery = () => {
    this.source.event(true);
    this.power();
  };
  private power = () => {
    const enabled =
      this.group.receiving && !this.suspended && this.env.windows.size > 0;
    this.powerGuard.update({
      enabled,
      connected: [...this.peers.values()].some((p) => p.host && p.ready),
      onBattery: this.source.current(enabled, powerMonitor.isOnBatteryPower()),
      settings: this.group.power ?? initialPower(false),
    });
  };
  private snapshot(): GroupState {
    return {
      ...this.group.snapshot(),
      remembered: this.authorization.remembered,
      powerState: this.powerGuard.state,
      connections: [...this.peers.values()].map((p) => ({
        sid: p.sid,
        device: p.device,
        name: this.group.member(p.device)?.name || "",
        incoming: !!p.host,
        eventLog: !!p.host && !!p.supportsEvents,
        ready: p.ready,
        panes: p.host?.count ?? 0,
      })),
    };
  }
  private notify() {
    const value = this.snapshot();
    for (const w of this.env.windows.values())
      post(w, { kind: "group", value });
  }
  private changed() {
    for (const [device, log] of this.hostEvents)
      if (!this.group.receiving || !this.group.active(device)) {
        log.clear();
        this.hostEvents.delete(device);
      }
    this.authorization.sync(this.group.id, (id) => this.group.active(id));
    this.restore = this.restore.filter(({ device }) =>
      this.group.active(device),
    );
    const waiting = this.grace.waiting;
    if (this.grace.overdue) this.expireLinks();
    this.grace.update(this.group.verified || !this.peers.size);
    if (this.grace.waiting !== waiting)
      for (const p of this.peers.values()) {
        this.recordHost(p, this.grace.waiting ? "guideLost" : "guideRestored");
        this.guideState(p);
      }
    this.power();
    for (const id of this.lastTab.keys())
      if (!this.group.active(id)) this.lastTab.delete(id);
    for (const [sid, device] of this.stopped)
      if (!this.group.active(device)) this.stopped.delete(sid);
    for (const [sid, item] of this.retired)
      if (item.until <= Date.now() || !this.group.active(item.device))
        this.retired.delete(sid);
    for (const p of this.peers.values()) {
      if (!this.group.active(p.device) || (p.host && !this.group.receiving))
        this.drop(p, "접속 권한이 해제되었습니다.");
      else if (p.offerRoute) {
        const route = this.group.route(p.device);
        // The guide can replace either socket without an offline event.
        if (route && route !== p.offerRoute)
          this.drop(p, "연결 경로 변경 · 다시 연결 중", true);
      }
    }
    for (const v of this.viewers.values()) {
      if (!this.group.active(v.device)) {
        v.win.close();
        continue;
      }
      const online = this.group.available(v.device);
      if (online && !v.online) post(v.win, { kind: "peer-online" });
      v.online = online;
    }
    this.notify();
  }
  hasControl(id: string) {
    return this.access.owners.has(id);
  }
  hiddenInputChanged(id: string) {
    this.access.owners.get(id)?.hiddenInputChanged(id);
  }
  localInput(id: string) {
    if (this.access.owners.has(id)) {
      this.access.reclaim(id);
      this.notify();
    }
  }
  windowChanged(win?: BrowserWindow) {
    if (win)
      for (const p of this.peers.values())
        if (p.win === win) this.drop(p, "창이 닫혔습니다.");
    this.power();
    this.update();
  }
  update(event?: AppEvent) {
    if (!event && this.viewers.size) {
      const mode = this.env.document().settings.colorMode;
      if (mode !== this.viewerColor) {
        this.viewerColor = mode;
        for (const { win } of this.viewers.values())
          post(win, { kind: "viewer-color", mode });
      }
    }
    if (!this.peers.size) return;
    if (event?.kind === "output") {
      for (const p of this.peers.values())
        if (p.ready) p.host?.output(event.id);
      return;
    }
    const type = event?.kind ?? "document";
    if (
      ![
        "session",
        "document",
        "share-changed",
        "activity",
        "transfer",
      ].includes(type)
    )
      return;
    this.dirty.add(type);
    this.refreshing ??= setTimeout(() => {
      this.refreshing = undefined;
      for (const p of this.peers.values())
        if (p.ready && p.host) {
          if (this.dirty.has("document") || this.dirty.has("session"))
            p.host.refresh();
          if (this.dirty.has("transfer")) p.host.jobs();
          for (const section of ["share-changed", "activity"])
            if (this.dirty.has(section))
              this.deliver(p, { kind: "invalidate", section });
        }
      this.dirty.clear();
    }, 75);
  }
  private deliver(p: Peer, data: RemoteMessage) {
    if (this.peers.get(p.sid) !== p || !p.ready) return;
    if (data.kind === "reply" && data.error)
      this.recordHost(p, "requestFailed");
    post(p.win, { kind: "send", sid: p.sid, data });
  }
  private drop(p: Peer, reason: string, reroute = false) {
    if (this.peers.get(p.sid) !== p) return;
    this.recordHost(p, "linkClosed");
    this.peers.delete(p.sid);
    if (
      p.host &&
      p.ready &&
      p.supportsRestart &&
      (reason === "접속 종료" || reason === "접속 권한이 해제되었습니다.")
    ) {
      this.stopped.set(p.sid, p.device);
      if (this.stopped.size > 256)
        this.stopped.delete(this.stopped.keys().next().value!);
      try {
        this.group.signal(p.device, p.sid, "close", "");
      } catch {
        // The direct channel also carries the deliberate stop.
      }
    }
    if (!p.host && (p.ready || p.offerRoute)) {
      // A different device can take over before the host detects the lost
      // WebRTC transport. The viewer's main process outlives its renderer.
      // A signed close identifies only this connection, even after a crash.
      if (this.group.available(p.device)) {
        try {
          this.group.signal(p.device, p.sid, "close", "");
        } catch {
          // Losing the guide must never block local teardown. A subsequent
          // direct connection can still retire this ID.
        }
      }
    }
    if (!p.host && p.ready) {
      this.retired.set(p.sid, {
        device: p.device,
        until: Date.now() + 60000,
        viewer: p.win.id,
      });
      if (this.retired.size > 48)
        this.retired.delete(this.retired.keys().next().value!);
    }
    if (
      !this.hidden &&
      p.host &&
      !p.win.isDestroyed() &&
      !p.win.webContents.isDestroyed() &&
      ![...this.peers.values()].some((peer) => peer.win === p.win)
    )
      p.win.webContents.setBackgroundThrottling(true);
    clearTimeout(p.timeout);
    p.binding?.close();
    p.host?.close();
    const viewer = this.viewers.get(p.win.id);
    if (viewer) {
      if (p.ready) viewer.previous = p.sid;
      viewer.folder = undefined;
      viewer.exchange?.close();
    }
    post(p.win, { kind: "stop", sid: p.sid, reason, reroute });
    this.group.result(p.ready ? "closed" : "failed");
    this.power();
    this.notify();
  }
  private setup(
    win: BrowserWindow,
    device: string,
    sid: string,
    incoming = false,
  ) {
    const p: Peer = {
      win,
      device,
      sid,
      ready: false,
      restart: new RestartSequence(),
      timeout: setTimeout(
        () => this.drop(p, "직결 시간 초과 · 네트워크를 확인하세요."),
        28000,
      ),
    };
    if (incoming) {
      win.webContents.setBackgroundThrottling(false);
      p.host = new WorkspaceSession(
        this.env,
        this.access,
        (msg) => this.deliver(p, msg),
        (ids, instance) => {
          if (!p.ready || this.peers.get(p.sid) !== p) return;
          p.instance = instance;
          // One process per profile. Only consider older incoming links:
          // delayed setup on one window must never evict a newer window.
          for (const previous of this.peers.values()) {
            if (previous === p) break;
            if (!previous.host || previous.device !== p.device) continue;
            if (
              ids.includes(previous.sid) ||
              (previous.instance && previous.instance !== instance)
            )
              this.drop(previous, "이전 원격 창이 닫혔습니다.");
          }
        },
      );
    }
    this.recordHost(p, "connecting");
    this.peers.set(sid, p);
    this.notify();
    return p;
  }
  private incoming(s: Signal) {
    if (s.type === "close") {
      const p = this.peers.get(s.sid);
      if (p && p.device === s.from)
        this.drop(p, p.host ? "상대 원격 창이 닫혔습니다." : "접속 종료");
      else if (!p) {
        const retired = this.retired.get(s.sid);
        if (retired?.device === s.from && retired.until > Date.now()) {
          const viewer = this.viewers.get(retired.viewer);
          if (viewer?.device === s.from)
            post(viewer.win, { kind: "host-stop", sid: s.sid });
        }
      }
      return;
    }
    const restart = parseRestart(s.sdp);
    if (restart !== undefined) {
      const p = this.peers.get(s.sid);
      if (
        !restart ||
        !p?.ready ||
        p.device !== s.from ||
        !this.group.available(p.device) ||
        this.grace.overdue ||
        this.suspended
      )
        return;
      if (s.type === "offer") {
        if (
          !p.host ||
          !this.group.receiving ||
          !p.supportsRestart ||
          !p.restart.offer(restart.generation)
        )
          return;
        void this.answerOffer(p, restart.sdp, restart.generation);
      } else if (
        !p.host &&
        !this.locked &&
        p.restart.answer(restart.generation)
      ) {
        post(p.win, { kind: "restart", sid: p.sid, ...restart });
      }
      return;
    }
    const resume = parseResume(s.sdp);
    if (resume === null || (resume && s.type !== "offer")) return;
    if (s.type === "answer") {
      const p = this.peers.get(s.sid);
      if (p?.offerRoute && p.device === s.from) {
        p.offerRoute = undefined;
        post(p.win, { kind: "answer", sid: s.sid, sdp: s.sdp });
      }
      return;
    }
    const win = this.env.windows.values().next().value;
    if (
      !this.group.receiving ||
      !win ||
      this.peers.has(s.sid) ||
      this.peers.size >= 24
    )
      return;
    if (resume && this.stopped.get(resume.previous) === s.from) {
      try {
        this.group.signal(s.from, s.sid, "close", "");
      } catch {
        // Refuse this attempt even if the guide disconnects again.
      }
      return;
    }
    const p = this.setup(win, s.from, s.sid, true);
    void this.answerOffer(p, resume?.sdp ?? s.sdp);
  }
  private async answerOffer(p: Peer, sdp: string, generation?: number) {
    const stun = this.group.stun;
    const binding = stun
      ? await localBinding(this.group.localAddress, sdp).catch(() => undefined)
      : undefined;
    if (
      this.peers.get(p.sid) !== p ||
      !this.group.active(p.device) ||
      !this.group.receiving ||
      this.grace.overdue
    ) {
      binding?.close();
      return;
    }
    p.binding?.close();
    p.binding = binding;
    post(p.win, {
      kind: generation ? "restart" : "offer",
      generation,
      sid: p.sid,
      sdp,
      stun,
      localStun: binding?.url,
    });
  }
  private async viewer(device: string, tab?: string, restore?: RestoreViewer) {
    if (this.locked || (!restore && !this.group.available(device)))
      throw Error("안내 서버와 상대 기기의 연결을 확인하세요.");
    const existing = [...this.viewers.values()].find(
      (v) => v.device === device && v.tab === tab,
    );
    if (existing) {
      if (!this.hidden) {
        existing.win.restore();
        existing.win.focus();
      }
      return;
    }
    if (this.viewers.size >= 12) throw Error("원격 창을 먼저 닫아 주세요.");
    const win = new BrowserWindow({
      title: viewerName + " · " + this.group.member(device)!.name,
      show: false,
      width: 1360,
      height: 860,
      minWidth: 880,
      minHeight: 580,
      backgroundColor: "#171b20",
      webPreferences: {
        preload: path.join(__dirname, "../preload/index.cjs"),
        additionalArguments: ["--passport-remote-viewer"],
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false,
        offscreen: this.offscreen && { useSharedTexture: true },
      },
    });
    if (this.offscreen)
      win.webContents.on("paint", ({ texture }) => texture?.release());
    const repaint = new ViewerRepaint(win, post);
    bindPasswordInput(
      win,
      () => this.env.document().settings.terminal.englishForPasswords,
      platform.passwordInput,
    );
    this.viewers.set(win.id, {
      win,
      locked: !!restore,
      repaint,
      device,
      tab,
      online: this.group.available(device),
    });
    if (restore) win.setBounds(restore.bounds);
    win.setMenu(null);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.on("page-title-updated", (e) => e.preventDefault());
    win.on("minimize", () => {
      repaint.cancel();
      post(win, { kind: "visible", value: false });
    });
    win.on("restore", () => repaint.schedule(true));
    win.on("focus", () => repaint.schedule(false));
    win.on("show", () => repaint.schedule(false));
    win.on("responsive", () => repaint.schedule(true));
    // Without the guide we cannot send the signed close. Give the direct
    // channel one bounded chance to release control before renderer teardown.
    let finishing = false;
    win.on("close", (event) => {
      if (
        finishing ||
        this.suspended ||
        win.webContents.isDestroyed() ||
        win.webContents.isCrashed() ||
        this.group.available(device)
      )
        return;
      const peer = [...this.peers.values()].find(
        (p) => p.win === win && p.ready && !p.host,
      );
      if (!peer) return;
      event.preventDefault();
      finishing = true;
      post(win, { kind: "leave", sid: peer.sid });
      setTimeout(() => {
        if (!win.isDestroyed()) win.close();
      }, 350).unref();
    });
    win.webContents.on("render-process-gone", () => win.close());
    win.on("closed", () => {
      repaint.cancel();
      this.windowChanged(win);
      this.viewers.delete(win.id);
    });
    try {
      const dev =
        !app.isPackaged &&
        process.env.PASSPORT_DEV_URL === "http://127.0.0.1:5173";
      const url = dev ? "http://127.0.0.1:5173/" : "passport://app/index.html";
      await win.loadURL(url + (restore ? "#remote-locked" : "#remote"));
      if (!this.hidden && !win.isDestroyed()) {
        if (restore?.maximized) win.maximize();
        if (restore) win.showInactive();
        else win.show();
        if (restore?.minimized) win.minimize();
      }
    } catch (e) {
      if (!win.isDestroyed()) win.destroy();
      throw e;
    }
  }
  private async request(win: BrowserWindow, msg: RemoteMessage) {
    const viewer = this.viewers.get(win.id);
    if (viewer) {
      if (this.locked) throw Error("이 PC의 잠금을 해제하세요.");
      if (viewer.locked && msg.kind !== "closeViewer") {
        if (msg.kind === "lockedName")
          return this.group.member(viewer.device)?.name;
        if (msg.kind !== "unlockViewer")
          throw Error("이 PC에서 본인 인증을 먼저 완료하세요.");
        await this.authorizeConnection(
          win,
          viewer.device,
          msg.remember === true,
        );
        viewer.locked = false;
        return;
      }
      if (msg.kind === "diagnostics.send" || msg.kind === "diagnostics.save") {
        const events = diagnosticEvents.optional().safeParse(msg.events);
        const samples =
          events.success &&
          events.data &&
          Array.isArray(msg.samples) &&
          msg.samples.length === 0
            ? { success: true as const, data: [] }
            : diagnosticSamples.safeParse(msg.samples);
        if (
          !samples.success ||
          !events.success ||
          (msg.includeUsage !== true &&
            events.data?.some((e) => e.context?.remoteUsage))
        )
          throw Error("진단 기록의 형식이나 범위를 확인하세요.");
        const report: DiagnosticReport = {
          format: 1,
          version: app.getVersion(),
          platform: process.platform === "darwin" ? "darwin" : "win32",
          samples: samples.data,
          ...(events.data ? { events: events.data } : {}),
          ...(this.environment &&
            events.data?.some((e) => e.source === "local") && {
              environment: this.environment,
            }),
        };
        if (msg.kind === "diagnostics.send") {
          if (!this.group.active(viewer.device))
            throw Error("등록된 기기를 확인하세요.");
          return this.group.sendDiagnostics(report);
        }
        const selection = await dialog.showSaveDialog(win, {
          title: "진단 기록 저장",
          defaultPath:
            "Passport-Orbit-" +
            new Date().toISOString().replace(/[:.]/g, "-") +
            ".json",
          filters: [{ name: "JSON", extensions: ["json"] }],
        });
        if (selection.canceled || !selection.filePath) return false;
        await writeFile(
          selection.filePath,
          JSON.stringify(report, null, 2) + "\n",
          { mode: 0o600 },
        );
        return true;
      }
      if (msg.kind === "viewer-frame") {
        viewer.repaint.painted(msg.frame);
        return;
      }
      if (msg.kind === "closeViewer") {
        win.close();
        return;
      }
      if (msg.kind === "open") {
        post(win, {
          kind: "viewer-color",
          mode: this.env.document().settings.colorMode,
        });
        for (const p of this.peers.values())
          if (p.win === win) this.drop(p, "다시 연결 중");
        if (msg.manual === true) viewer.previous = undefined;
        if (!this.group.available(viewer.device))
          throw Error("상대 기기가 오프라인입니다.");
        const p = this.setup(win, viewer.device, random());
        viewer.exchange = new Exchange(this.env.protect);
        const retired: string[] = [];
        for (const [sid, item] of this.retired) {
          if (item.until <= Date.now()) this.retired.delete(sid);
          else if (item.device === p.device) retired.push(sid);
        }
        return {
          sid: p.sid,
          retired,
          environment: this.environment,
          instance: this.instance,
          name: this.group.member(p.device)?.name,
          tab: viewer.tab ?? this.lastTab.get(p.device),
          stun: this.group.stun,
        };
      }
      if (
        msg.kind === "selected" &&
        typeof msg.tab === "string" &&
        msg.tab.length <= 64
      ) {
        if (!viewer.tab) this.lastTab.set(viewer.device, msg.tab);
        return;
      }
      if (
        msg.kind === "popout" &&
        typeof msg.tab === "string" &&
        msg.tab.length <= 64
      )
        return this.viewer(viewer.device, msg.tab);
    } else {
      switch (msg.kind) {
        case "state":
          return this.snapshot();
        case "diagnostics.share":
          return this.shareEvents(win, msg.sid);
        case "join":
          await platform.waitForDeviceStorage?.(app.getPath("userData"));
          if (win.isDestroyed() || this.suspended)
            throw Error("기기 등록이 중단되었습니다.");
          return this.group.join(
            msg.text.trim(),
            msg.name.trim(),
            msg.accountName?.trim(),
          );
        case "guide.update":
        case "guide.verify":
          return this.group.setServer(msg.url, msg.kind === "guide.verify");
        case "guide.reconnect":
          return this.group.reconnect();
        case "guide.invite":
          await this.authorize(
            win,
            "Passport 기기 연결키 발급",
            () => this.group.verified,
          );
          return this.group.invite();
        case "guide.cancel":
          return this.group.cancelInvite();
        case "relocate":
          return this.group.relocate(msg.text.trim());
        case "forget":
          this.authorization.clear();
          return this.group.forget();
        case "options":
          return this.group.setOptions(msg.receiving, msg.power);
        case "wake.networks":
          return wakeNetworks().map(({ id, name }) => ({ id, name }));
        case "wake.target":
          return this.group.setTarget(msg.id, msg.mac, msg.network);
        case "wake": {
          const target = this.group.wakeTarget(msg.id);
          const now = Date.now();
          if (now - this.lastWake < 5000)
            throw Error("5초 후 다시 시도하세요.");
          this.lastWake = now;
          return sendWake(target);
        }
        case "reject":
          return this.group.manage(msg.kind, msg.id);
        case "approve":
        case "remove": {
          const action = msg.kind;
          const target = () =>
            action === "approve"
              ? this.group.snapshot().requests.find((d) => d.id === msg.id)
              : this.group.member(msg.id);
          const peer = target();
          if (!peer) throw Error("기기 목록이 바뀌었습니다.");
          await this.authorize(
            win,
            (action === "approve"
              ? "Passport 기기 승인"
              : "Passport 기기 등록 해제") +
              " · " +
              peer.name +
              " (" +
              peer.id.slice(0, 12) +
              ")",
            () => this.group.verified && target()?.name === peer.name,
          );
          if (action === "remove") this.authorization.revoke(peer.id);
          return this.group.manage(action, peer.id);
        }
        case "auth.forget":
          this.authorization.revoke(msg.id);
          this.notify();
          return;
        case "connect": {
          const existing = [...this.viewers.values()].find(
            (v) => v.device === msg.id && !v.tab,
          );
          if (!existing)
            await this.authorizeConnection(win, msg.id, msg.remember === true);
          return this.viewer(msg.id);
        }
        case "reclaim":
          for (const id of this.access.owners.keys()) this.localInput(id);
          return;
        case "disconnect": {
          const p = this.peers.get(msg.sid);
          if (p) this.drop(p, "접속 종료");
          return;
        }
        case "frame":
          for (const p of this.peers.values()) p.host?.frame(win.id, msg);
          return;
      }
    }
    const p = this.peers.get(msg.sid);
    if (this.grace.overdue) {
      this.expireLinks();
      throw Error("안내 서버에서 기기 등록 상태를 다시 확인하세요.");
    }
    if (!p || p.win !== win || !this.group.active(p.device))
      throw Error("종료된 연결입니다.");
    if (viewer?.exchange && p.ready) {
      const exchange = viewer.exchange;
      if (msg.kind === "folder.pick") {
        const choice = await dialog.showOpenDialog(win, {
          title: "이 원격 창에서 사용할 내 폴더 선택",
          properties: ["openDirectory", "createDirectory"],
        });
        if (choice.canceled || !choice.filePaths[0]) return;
        const folder = await ViewerFolder.open(choice.filePaths[0]);
        if (this.peers.get(p.sid) !== p || viewer.exchange !== exchange)
          throw Error("연결이 변경되었습니다.");
        viewer.folder = folder;
        return folder.endpoint;
      }
      if (msg.kind === "folder.close") {
        if (viewer.folder?.endpoint.id === msg.id) viewer.folder = undefined;
        return;
      }
      const folder = viewer.folder;
      if (folder && msg.kind === "folder.list")
        return folder.list(msg.id, msg.path, msg.recursive === true);
      if (folder && msg.kind === "folder.create")
        return folder.create(msg.id, msg.path, msg.name, msg.action);
      if (msg.kind === "file.start") {
        if (msg.folder !== undefined) {
          if (!folder) throw Error("이 기기의 폴더를 다시 선택하세요.");
          return exchange.execute(msg.kind, {
            path: await folder.file(msg.folder, msg.path, msg.name),
            write: msg.write === true,
            size: msg.size,
          });
        }
        const file =
          msg.write === true
            ? (
                await dialog.showSaveDialog(win, {
                  title: "이 기기로 가져오기 · 새 이름으로 저장",
                  defaultPath: safeName(msg.name),
                })
              ).filePath
            : (
                await dialog.showOpenDialog(win, {
                  title: "원격지 PC로 보내기",
                  properties: ["openFile"],
                })
              ).filePaths[0];
        if (!file) return;
        return exchange.execute(msg.kind, {
          path: file,
          write: msg.write,
          size: msg.size,
        });
      }
      if (["file.part", "file.end", "file.abort"].includes(msg.kind))
        return exchange.execute(msg.kind, msg);
    }
    switch (msg.kind) {
      case "link-event": {
        if (viewer || !p.host)
          throw Error("수신 연결에서만 기록할 수 있습니다.");
        const { code, detail, context } = eventInfo.parse({
          code: msg.code,
          detail: msg.detail,
          context: msg.context,
        });
        if (context?.remoteUsage)
          throw Error("공유할 수 없는 진단 정보입니다.");
        this.recordHost(p, code, detail, context);
        return;
      }
      case "restart":
      case "signal": {
        const restarting = msg.kind === "restart";
        if (
          p.ready !== restarting ||
          typeof msg.sdp !== "string" ||
          msg.sdp.length > 49152 ||
          parseRestart(msg.sdp) !== undefined ||
          parseResume(msg.sdp) !== undefined
        )
          throw Error();
        if (
          restarting &&
          (this.suspended ||
            !this.group.available(p.device) ||
            (p.host
              ? !p.supportsRestart ||
                !this.group.receiving ||
                !p.restart.answer(msg.generation)
              : this.locked || !p.restart.offer(msg.generation)))
        )
          throw Error("경로 복구 요청을 확인할 수 없습니다.");
        p.binding?.close();
        const sdp = p.binding?.answer(msg.sdp) ?? msg.sdp;
        this.group.signal(
          p.device,
          p.sid,
          p.host ? "answer" : "offer",
          restarting
            ? restartSdp(sdp, msg.generation)
            : viewer?.previous
              ? resumeSdp(sdp, viewer.previous)
              : sdp,
        );
        if (!p.host && !restarting) p.offerRoute = this.group.route(p.device);
        return;
      }
      case "connected":
        if (!p.ready) {
          clearTimeout(p.timeout);
          p.offerRoute = undefined;
          p.ready = true;
          this.group.result("connected");
          this.notify();
          p.host?.refresh();
          this.guideState(p);
          this.power();
          if (p.host) this.battery(p);
        }
        return;
      case "closed":
        if (p.ready) this.group.checkAfterDisconnect();
        return this.drop(p, "직결이 종료되었습니다.");
      case "request":
        if (p.host && p.ready && this.group.receiving) {
          try {
            await p.host.receive(msg.data);
            if (
              msg.data.kind === "retire" &&
              msg.data.seq === 1 &&
              p.instance &&
              msg.data.eventLogV1 === true
            ) {
              p.supportsEvents = true;
              p.supportsRestart = msg.data.restartIceV1 === true;
              p.supportsEventDetails = msg.data.eventDetailsV1 === true;
              this.notify();
            }
          } catch {
            this.recordHost(p, "requestFailed");
            this.drop(p, "요청 순서 또는 용량 오류");
          }
          if (["take", "release", "unwatch"].includes(msg.data?.kind))
            this.notify();
          return;
        }
    }
    throw Error("원격 창에서 허용되지 않은 요청입니다.");
  }
  dispose() {
    this.suspended = true;
    this.authorization.clear();
    this.restore = [];
    this.grace.update(true);
    for (const { repaint } of this.viewers.values()) repaint.cancel();
    clearTimeout(this.refreshing);
    for (const p of this.peers.values()) this.drop(p, "Passport 종료");
    for (const log of this.hostEvents.values()) log.clear();
    this.hostEvents.clear();
    this.group.stop();
    this.power();
    powerMonitor.off("on-ac", this.onAC);
    powerMonitor.off("on-battery", this.onBattery);
    powerMonitor.off("suspend", this.suspend);
    powerMonitor.off("resume", this.resume);
    powerMonitor.off("lock-screen", this.lock);
    powerMonitor.off("unlock-screen", this.unlock);
    this.powerGuard.dispose();
  }
}
