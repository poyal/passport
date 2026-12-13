import type { RemoteMessage } from "../../shared/remote";
import { Link } from "./link";
const bridge = window.remotePassport;
// Recover short route changes quickly and still cover a minute-long outage.
const reconnectDelays = [1000, 2000, 4000, 8000, 12000, 15000, 15000, 15000];
export class Client {
  private link?: Link;
  private seq = 0;
  private pending = new Map<
    number,
    { resolve: (v: any) => void; reject: (e: Error) => void; timeout: number }
  >();
  private off: () => void;
  private closed = false;
  private attempt = 0;
  private established = false;
  private waitingForNetwork = false;
  private connecting = false;
  private prior?: { ids: string[]; instance: string };
  private retry?: number;
  private leave = () => {
    if (this.established) this.link?.send({ kind: "leave" });
  };
  private online = () => {
    if ((this.retry !== undefined || this.waitingForNetwork) && !this.closed)
      void this.connect();
  };
  listeners = new Map<string, (msg: RemoteMessage) => void>();
  constructor(private event: (msg: RemoteMessage) => void) {
    window.addEventListener("online", this.online);
    window.addEventListener("beforeunload", this.leave);
    this.off = bridge.listen((msg) => {
      if (msg.kind === "peer-online") {
        this.online();
        return;
      }
      if (msg.kind === "visible") {
        this.event(msg);
        return;
      }
      if (msg.sid !== this.link?.sid) return;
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
  private reset(reason: string) {
    this.link = undefined;
    this.prior = undefined;
    for (const req of this.pending.values()) {
      clearTimeout(req.timeout);
      req.reject(Error("연결 끊김 · 실행 결과를 확인하세요."));
    }
    this.pending.clear();
    this.listeners.clear();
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
  async connect() {
    if (this.link || this.closed || this.connecting) return;
    this.connecting = true;
    if (this.waitingForNetwork) this.attempt = 0;
    this.waitingForNetwork = false;
    clearTimeout(this.retry);
    this.retry = undefined;
    this.event({ kind: "offline", reason: "직결 시도 중" });
    try {
      const { sid, name, tab, stun, retired, instance } = await bridge.request({
        kind: "open",
      });
      if (this.closed) return;
      this.seq = 0;
      this.prior = { ids: retired, instance };
      this.event({ kind: "name", name, tab });
      const link = (this.link = new Link(
        sid,
        (msg) => this.receive(msg),
        (reason) => this.reset(reason),
        (text) => this.event({ kind: "stats", text }),
        stun,
      ));
      void link.start();
    } catch (e) {
      this.reset((e as Error).message);
    } finally {
      this.connecting = false;
    }
  }
  private receive(msg: RemoteMessage) {
    if (msg.kind === "reply") {
      const req = this.pending.get(msg.seq);
      if (!req) return;
      this.pending.delete(msg.seq);
      clearTimeout(req.timeout);
      if (msg.error) req.reject(Error(String(msg.error)));
      else req.resolve(msg.value);
    } else if (typeof msg.stream === "string")
      this.listeners.get(msg.stream)?.(msg);
    else {
      if (msg.kind === "workspace") {
        // The first workspace proves that the host has accepted this link.
        // Queue retirement before React mounts panels and requests a watch.
        if (this.prior) {
          const prior = this.prior;
          this.prior = undefined;
          void this.call("retire", prior).catch(() => {});
        }
        this.attempt = 0;
        this.established = true;
      }
      this.event(msg);
    }
  }
  call<T = any>(kind: string, input?: unknown): Promise<T> {
    const seq = ++this.seq;
    return new Promise((resolve, reject) => {
      if (!this.link || this.pending.size >= 480)
        return reject(Error("연결 상태와 입력 대기량을 확인하세요."));
      const timeout = window.setTimeout(() => {
        this.pending.delete(seq);
        reject(Error("응답 시간 초과 · 작업 결과를 확인하세요."));
      }, 45000);
      this.pending.set(seq, { resolve, reject, timeout });
      this.link.send({ seq, kind, input });
    });
  }
  close() {
    this.closed = true;
    window.removeEventListener("online", this.online);
    window.removeEventListener("beforeunload", this.leave);
    clearTimeout(this.retry);
    this.off();
    this.link?.close();
  }
  async copyFile(
    id: string,
    path: string,
    name: string | undefined,
    progress: (done: number, total: number) => void,
    signal: AbortSignal,
  ) {
    const sid = this.link?.sid;
    if (!sid) throw Error("연결이 종료되었습니다.");
    const local = (kind: string, input: object) =>
      bridge.request({ kind, ...input, sid });
    const remote = (kind: string, input: object) =>
      sid === this.link?.sid
        ? this.call(kind, { ...input, id, path })
        : Promise.reject(Error("연결이 변경되었습니다."));
    const read = name ? remote : local,
      write = name ? local : remote;
    const source = await read("file.start", { name, write: false });
    if (!source) return;
    let finished = false;
    let target;
    try {
      target = await write("file.start", {
        name: source.name,
        size: source.size,
        write: true,
      });
      if (!target) return;
      let offset = 0;
      while (offset < source.size) {
        if (signal.aborted || sid !== this.link?.sid) throw Error("전송 취소");
        const part = await read("file.part", { token: source.token, offset });
        const ack = await write("file.part", {
          token: target.token,
          offset,
          data: part.data,
        });
        if (ack.offset !== part.offset || part.offset <= offset)
          throw Error("파일 크기가 일치하지 않습니다.");
        offset = part.offset;
        progress(offset, source.size);
      }
      if (signal.aborted || sid !== this.link?.sid) throw Error("전송 취소");
      await read("file.end", { token: source.token, offset });
      finished = true;
      await write("file.end", { token: target.token, offset });
      target = undefined;
    } finally {
      if (target)
        await write("file.abort", { token: target.token }).catch(() => {});
      if (!finished)
        await read("file.abort", { token: source.token }).catch(() => {});
    }
  }
}
