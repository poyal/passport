import { z } from "zod";
import {
  deviceUsage,
  type DeviceUsage,
  type RemoteMessage,
} from "../../shared/remote";
import { appFailure, requestFailure } from "./error-details";
import { Link } from "./link";
import type { RecoveryPhase } from "./link-recovery";
import { Diagnostics } from "./diagnostics";
import type { DisconnectTrigger } from "../../shared/remote-diagnostics";
import { HistoryQueue } from "./history-blocks";
const bridge = window.remotePassport;
// Recover short route changes quickly and still cover a minute-long outage.
const reconnectDelays = [1000, 2000, 4000, 8000, 12000, 15000, 15000, 15000];
// Device identity, connection status and window visibility belong to this PC.
const workspaceEvents = new Set([
  "workspace",
  "unread",
  "battery",
  "host-guide",
  "invalidate",
  "jobs",
]);
const streamEvents = new Set([
  "screen",
  "size",
  "output",
  "control",
  "hidden-input",
  "retry",
  "history",
  "hint",
]);
const leaseId = z.uuidv4();
type Take = { id: string; lease?: string; hiddenInput?: boolean };
type Probe = { first: number; second?: number; timer: number };
export class Client {
  readonly history = new HistoryQueue();
  readonly diagnostics = new Diagnostics();
  private link?: Link;
  private watchingUsage = false;
  private usage?: DeviceUsage & { at: number };
  private taking = new Map<string, Take>();
  // A local reclaim outlives a tab switch, a new stream, or a network retry
  // in this viewer. A restarted terminal has a different generation.
  readonly reclaimed = new Map<string, string>();
  private seq = 0;
  private pending = new Map<
    number,
    {
      resolve: (v: any) => void;
      reject: (e: Error) => void;
      timeout: number;
      kind: string;
      timing?: { sent?: number };
    }
  >();
  private off: () => void;
  private closed = false;
  private attempt = 0;
  private established = false;
  private waitingForNetwork = false;
  private connecting = false;
  private prior?: { ids: string[]; instance: string };
  private retry?: number;
  private lastSid?: string;
  private phase?: RecoveryPhase;
  readonly inputPauses = new Set<() => void>();
  get recovering() {
    return !!this.phase || !!this.link?.recovering;
  }
  private recovery(phase?: RecoveryPhase) {
    if (phase === this.phase) return;
    const entering = !this.phase && !!phase;
    this.phase = phase;
    if (entering) for (const pause of this.inputPauses) pause();
    this.event({ kind: "link-recovery", phase });
    if (phase) this.stopProbe();
    if (phase === "checking") this.checkPeer();
  }
  private probe?: Probe;
  readonly repaints = new Set<() => void>();
  private leave = () => {
    if (this.established) this.link?.send({ kind: "leave" });
  };
  private online = () => {
    if ((this.retry !== undefined || this.waitingForNetwork) && !this.closed)
      void this.connect();
  };
  private networkUp = () => {
    this.diagnostics.events.record("online");
    this.online();
  };
  private networkDown = () => this.diagnostics.events.record("offline");
  private appError = (event: ErrorEvent | PromiseRejectionEvent) =>
    this.diagnostics.events.record("appError", appFailure(event));
  listeners = new Map<string, (msg: RemoteMessage) => void>();
  constructor(private event: (msg: RemoteMessage) => void) {
    this.diagnostics.events.capture = () => {
      const ageMs = this.usage
        ? Math.round(performance.now() - this.usage.at)
        : Infinity;
      return {
        online: navigator.onLine,
        hidden: document.hidden,
        pending: this.pending.size,
        ...(this.link && { link: this.link.snapshot() }),
        ...(this.usage &&
          ageMs >= 0 &&
          ageMs < 10000 && {
            remoteUsage: {
              cpu: this.usage.cpu,
              memory: this.usage.memory,
              ageMs,
            },
          }),
      };
    };
    window.addEventListener("online", this.networkUp);
    window.addEventListener("offline", this.networkDown);
    window.addEventListener("error", this.appError);
    window.addEventListener("unhandledrejection", this.appError);
    window.addEventListener("beforeunload", this.leave);
    this.off = bridge.listen((msg) => {
      if (
        msg.kind === "system-event" &&
        (msg.code === "suspend" || msg.code === "resume")
      ) {
        this.diagnostics.events.record(msg.code);
        return;
      }
      if (msg.kind === "peer-online") {
        this.online();
        return;
      }
      if (msg.kind === "visible") {
        if (!msg.value && !this.phase) this.stopProbe();
        this.event(msg);
        return;
      }
      if (msg.kind === "viewer-redraw") {
        this.diagnostics.add("recoveries");
        this.event(msg);
        if (msg.check) this.checkPeer();
        return;
      }
      if (msg.kind === "host-stop" && msg.sid === this.lastSid && !this.link) {
        clearTimeout(this.retry);
        this.retry = undefined;
        this.waitingForNetwork = false;
        this.event({ kind: "offline", reason: "접속 종료" });
        return;
      }
      if (msg.sid !== this.link?.sid) return;
      if (msg.kind === "restart") void this.link?.renegotiate(msg);
      if (msg.kind === "local-guide") {
        if (msg.waiting || this.guideLost)
          this.diagnostics.events.record(
            msg.waiting ? "guideLost" : "guideRestored",
          );
        this.guideLost = !!msg.waiting;
        if (this.link) this.link.guideLost = this.guideLost;
        this.event(msg);
      }
      if (msg.kind === "leave") this.leave();
      if (msg.kind === "answer") this.link?.accept(msg.sdp);
      if (msg.kind === "stop") {
        this.link?.close(msg.reason);
        // Replace this specific unanswered offer even on the first open,
        // before the workspace has enabled ordinary outage retries.
        if (msg.reroute) void this.connect();
      }
    });
  }
  private stopProbe() {
    if (!this.probe) return;
    clearTimeout(this.probe.timer);
    this.probe = undefined;
    if (!this.closed) this.event({ kind: "checking", value: false });
  }
  private guideLost = false;
  private nextEventShare = 0;
  private checkPeer() {
    const link = this.link;
    if (!link) return this.online();
    // Wait for the first workspace so retire keeps its reserved first slot.
    if (
      this.closed ||
      this.prior ||
      !this.established ||
      this.probe ||
      link.recovering ||
      (this.phase && this.phase !== "checking")
    )
      return;
    const probe: Probe = {
      first: ++this.seq,
      timer: window.setTimeout(() => {
        if (this.probe !== probe || this.link !== link) return;
        // Only this read-only request can be repeated. Keepalives alone
        // cannot prove that the host can still process workspace actions.
        probe.second = ++this.seq;
        probe.timer = window.setTimeout(() => {
          if (this.probe === probe && this.link === link) {
            console.warn("[Orbit] workspace did not answer either probe");
            link.close(
              "상대 기기 응답 없음 · 다시 연결 중",
              "workspaceTimeouts",
            );
          }
        }, 7000);
        link.send({ kind: "probe", seq: probe.second });
      }, 5000),
    };
    this.probe = probe;
    this.event({ kind: "checking", value: true });
    link.send({ kind: "probe", seq: probe.first });
  }
  private reset(
    reason: string,
    trigger: DisconnectTrigger = "otherCloses",
    receiveGap?: number,
  ) {
    if (this.established && !this.prior && !this.closed)
      this.diagnostics.disconnected(trigger, receiveGap);
    this.stopProbe();
    this.recovery(undefined);
    this.lastSid = this.link?.sid ?? this.lastSid;
    this.link = undefined;
    this.usage = undefined;
    this.watchingUsage = false;
    this.prior = undefined;
    for (const req of this.pending.values()) {
      clearTimeout(req.timeout);
      if (req.timing) this.diagnostics.add("failures");
      req.reject(Error("연결 끊김 · 실행 결과를 확인하세요."));
    }
    this.pending.clear();
    this.taking.clear();
    this.listeners.clear();
    this.history.reset();
    if (this.closed) return;
    const retryable =
      this.established &&
      ![
        "접속 종료",
        "접속 권한이 해제되었습니다.",
        "기기 간 연결 종료",
      ].includes(reason);
    // Stop polling after the bounded schedule. A later OS/guide online
    // event can start a fresh link, never restore the old lease or commands.
    this.waitingForNetwork =
      retryable && this.attempt >= reconnectDelays.length;
    this.event({
      kind: "offline",
      reason: this.waitingForNetwork
        ? "네트워크 복구 대기 중 · " + reason
        : reason,
    });
    if (retryable && !this.waitingForNetwork)
      this.retry = window.setTimeout(
        () => this.connect(),
        reconnectDelays[this.attempt++],
      );
  }
  async connect(manual = false) {
    if (this.link || this.closed || this.connecting) return;
    this.connecting = true;
    this.diagnostics.events.record(this.established ? "retry" : "connecting");
    if (this.waitingForNetwork) this.attempt = 0;
    this.waitingForNetwork = false;
    clearTimeout(this.retry);
    this.retry = undefined;
    this.event({ kind: "offline", reason: "직결 시도 중" });
    try {
      const { sid, name, tab, stun, retired, instance, environment } =
        await bridge.request({
          kind: "open",
          manual,
        });
      if (this.closed) return;
      this.seq = 0;
      this.lastSid = undefined;
      this.diagnostics.environment = environment;
      this.nextEventShare = 0;
      this.prior = { ids: retired, instance };
      this.event({ kind: "name", name, tab });
      const link = (this.link = new Link(
        sid,
        (msg) => {
          if (this.link === link) this.receive(msg);
        },
        (reason, trigger, receiveGap) => {
          if (this.link === link) this.reset(reason, trigger, receiveGap);
        },
        (summary, details) => this.event({ kind: "stats", summary, details }),
        stun,
        undefined,
        this.diagnostics,
        (phase) => {
          if (this.link === link && !this.closed) this.recovery(phase);
        },
      ));
      void link.start();
    } catch (e) {
      this.diagnostics.events.record("ipcFailed");
      this.reset((e as Error).message);
    } finally {
      this.connecting = false;
    }
  }
  private receive(msg: RemoteMessage) {
    if (msg.kind === "device-usage") {
      if (this.prior || !this.established || msg.stream !== undefined) return;
      const usage = deviceUsage.safeParse(msg.value);
      if (usage.success) {
        if (this.watchingUsage)
          this.usage = { ...usage.data, at: performance.now() };
        this.event({ kind: "device-usage", value: usage.data });
      }
      return;
    }
    if (msg.kind === "diagnostic-events") {
      if (
        !this.prior &&
        this.established &&
        performance.now() >= this.nextEventShare &&
        this.diagnostics.events.acceptPeer(msg.events)
      ) {
        this.nextEventShare = performance.now() + 1000;
        this.event({ kind: "diagnostic-received" });
      }
      return;
    }
    if (msg.kind === "guide-expired") {
      this.link?.close("상대 PC의 안내 서버 재연결 대기 중", "guideTimeouts");
      return;
    }
    if (msg.kind === "reply") {
      const req = this.pending.get(msg.seq);
      const probe = this.probe;
      // A 1.5.1 host replies with an unsupported-operation error. That
      // reply, or a reply to a newer request, also proves responsiveness.
      if (
        probe &&
        Number.isSafeInteger(msg.seq) &&
        (msg.seq === probe.first ||
          msg.seq === probe.second ||
          (req && msg.seq > probe.first))
      ) {
        this.stopProbe();
        if (this.phase === "checking") this.recovery(undefined);
      }
      if (!req) return;
      if (msg.error)
        this.diagnostics.events.record(
          "requestFailed",
          requestFailure(req.kind, msg.cause),
        );
      this.pending.delete(msg.seq);
      clearTimeout(req.timeout);
      if (req.timing) {
        if (msg.error) this.diagnostics.add("failures");
        else if (req.timing.sent !== undefined)
          this.diagnostics.reply(
            performance.now() - req.timing.sent,
            msg.hostMs,
            msg,
          );
      }
      if (msg.error) req.reject(Error(String(msg.error)));
      else req.resolve(msg.value);
    } else if (typeof msg.stream === "string") {
      if (!streamEvents.has(msg.kind)) return;
      const take = this.taking.get(msg.stream);
      if (msg.kind === "control" && msg.lease !== undefined) {
        // The host sends the grant before it acknowledges the take request.
        // Only the matching successful request can enable keyboard input.
        if (take && take.id === msg.id && !take.lease) {
          const result = leaseId.safeParse(msg.lease);
          if (result.success) {
            take.lease = result.data;
            take.hiddenInput = msg.hiddenInput === true;
          }
        }
        return;
      }
      if (msg.kind === "hidden-input" && take) {
        if (take.id === msg.id && take.lease && take.lease === msg.lease)
          take.hiddenInput = msg.active === true;
        return;
      }
      if (
        (msg.kind === "control" || msg.kind === "retry") &&
        take?.id === msg.id
      )
        this.taking.delete(msg.stream);
      this.listeners.get(msg.stream)?.(msg);
    } else {
      if (msg.stream !== undefined || !workspaceEvents.has(msg.kind)) return;
      if (msg.kind === "workspace") {
        this.history.refresh(msg.value?.sessions ?? {});
        for (const [id, generation] of this.reclaimed)
          if (msg.value?.sessions?.[id]?.generation !== generation)
            this.reclaimed.delete(id);
        // The first workspace proves that the host has accepted this link.
        // Queue retirement before React mounts panels and requests a watch.
        if (this.prior) {
          this.diagnostics.workspaceReady();
          const prior = this.prior;
          this.prior = undefined;
          void this.call("retire", prior).catch(() => {});
        }
        this.attempt = 0;
        this.established = true;
        if (this.phase === "checking" && !this.probe) this.checkPeer();
      }
      this.event(msg);
    }
  }
  async take(id: string, stream: string) {
    const listener = this.listeners.get(stream);
    if (!listener || this.taking.has(stream)) return;
    const request: Take = { id };
    this.taking.set(stream, request);
    try {
      await this.call("take", { id, stream });
      if (
        this.taking.get(stream) !== request ||
        this.listeners.get(stream) !== listener
      )
        return;
      if (!request.lease) throw Error("조작권을 확인할 수 없습니다.");
      listener({
        kind: "control",
        id,
        stream,
        lease: request.lease,
        ...(request.hiddenInput ? { hiddenInput: true } : {}),
      });
    } finally {
      if (this.taking.get(stream) === request) this.taking.delete(stream);
    }
  }
  call<T = any>(kind: string, input?: unknown, startedAt?: number): Promise<T> {
    if (
      this.recovering &&
      [
        "input",
        "paste",
        "take",
        "image.start",
        "image.part",
        "image.end",
        "connect",
        "add",
        "layout",
        "move",
        "close",
        "files.action",
        "files.connect",
        "share.send",
        "share.approve",
        "share.message",
        "share.deleteMessage",
        "transfer.add",
        "transfer.retry",
      ].includes(kind)
    )
      return Promise.reject(
        Error("연결 복구 중입니다. 요청을 보내지 않았습니다."),
      );
    const seq = ++this.seq;
    return new Promise((resolve, reject) => {
      const timing: { sent?: number } | undefined =
        kind === "input" ? {} : undefined;
      if (!this.link || this.pending.size >= 480) {
        this.diagnostics.events.record(
          "requestFailed",
          requestFailure(kind, this.link ? "queueFull" : "noLink"),
        );
        if (timing) this.diagnostics.add("failures");
        return reject(Error("연결 상태와 입력 대기량을 확인하세요."));
      }
      const timeout = window.setTimeout(() => {
        this.diagnostics.events.record("requestTimeout", requestFailure(kind));
        this.pending.delete(seq);
        if (timing) this.diagnostics.add("failures");
        reject(Error("응답 시간 초과 · 작업 결과를 확인하세요."));
      }, 45000);
      if (kind === "device-usage") {
        this.watchingUsage = input === true;
        this.usage = undefined;
      }
      this.pending.set(seq, { resolve, reject, timeout, timing, kind });
      const packet = {
        seq,
        kind,
        input,
        ...(kind === "retire"
          ? { eventLogV1: true, eventDetailsV1: true, restartIceV1: true }
          : {}),
      };
      if (kind === "input" || kind === "paste") this.history.input();
      if (!timing) this.link.send(packet);
      else {
        const start = startedAt ?? performance.now();
        this.diagnostics.peak("pending", this.pending.size);
        this.link.send(packet, () => {
          timing.sent = performance.now();
          this.diagnostics.add("inputs");
          this.diagnostics.peak("queueMs", timing.sent - start);
        });
      }
    });
  }
  close() {
    this.closed = true;
    this.inputPauses.clear();
    this.history.reset();
    this.stopProbe();
    window.removeEventListener("online", this.networkUp);
    window.removeEventListener("offline", this.networkDown);
    window.removeEventListener("error", this.appError);
    window.removeEventListener("unhandledrejection", this.appError);
    window.removeEventListener("beforeunload", this.leave);
    clearTimeout(this.retry);
    this.off();
    this.link?.close();
    this.diagnostics.events.clear();
  }
  fileChannel() {
    const link = this.link;
    if (!link || this.prior) throw Error("연결이 종료되었습니다.");
    const check = () => {
      if (this.closed || this.link !== link)
        throw Error("연결이 변경되었습니다.");
    };
    return {
      local: async (kind: string, input: object) => {
        check();
        return bridge.request({ ...input, kind, sid: link.sid });
      },
      peer: async (kind: string, input: object) => {
        check();
        return this.call(kind, input);
      },
    };
  }
}
