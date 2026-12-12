import { connect, type TLSSocket } from "node:tls";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import {
  hash,
  check,
  validId,
  validName,
  generateDevice,
  endorse,
  evidence,
  roster,
  signature,
  readInvitation,
  readLines,
  send,
  validSignal,
  type Address,
  type Member,
  type Entry,
  type Signal,
} from "./protocol";
import { initialPower, powerSettings } from "./power";
import { normalizeMac, wakeNetworks } from "./wake";
import type { PowerSettings, WakeTarget } from "../../shared/remote";
type Registration = {
  address: Address;
  token?: string;
  id: string;
  secret: string;
  name: string;
  log: Entry[];
  receiving: boolean;
  power: PowerSettings;
  targets?: Record<string, WakeTarget>;
};
type Vault = {
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
  isEncryptionAvailable(): boolean;
};
export class Group {
  private data?: Registration;
  private socket?: TLSSocket;
  private retry?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;
  private probe?: NodeJS.Timeout;
  private members = new Map<string, Member>();
  private online = new Map<string, string>();
  private requests: Member[] = [];
  private status = "등록 전";
  private seen = new Set<string>();
  constructor(
    private file: string,
    private vault: Vault,
    private changed: () => void,
    private incoming: (s: Signal) => void,
  ) {}
  get id() {
    return this.data?.id;
  }
  get stun() {
    return this.data?.address.stun;
  }
  get localAddress() {
    return this.socket?.localAddress?.replace(/^::ffff:/i, "");
  }
  get receiving() {
    return !!this.data?.receiving && this.members.has(this.id!);
  }
  get power() {
    return this.data?.power;
  }
  member(id: string) {
    return this.members.get(id);
  }
  active(id: string) {
    return (
      !!this.id &&
      this.members.has(this.id) &&
      this.members.has(id) &&
      id !== this.id
    );
  }
  available(id: string) {
    return this.active(id) && this.online.has(id);
  }
  snapshot() {
    const { status, id, requests } = this;
    return {
      id,
      status,
      requests,
      registered: !!this.data || existsSync(this.file),
      name: this.data?.name,
      receiving: this.data?.receiving,
      power: this.power,
      devices: [...this.members.values()].map((m) => ({
        ...m,
        online: this.online.has(m.id),
        wakeTarget: this.power?.wake ? this.data?.targets?.[m.id] : undefined,
      })),
    };
  }
  private save(data: Registration) {
    if (!this.vault.isEncryptionAvailable())
      throw Error("OS 보안 저장소를 잠금 해제하세요.");
    writeFileSync(
      this.file + ".new",
      this.vault.encryptString(JSON.stringify(data)),
      { mode: 0o600, flush: true },
    );
    renameSync(this.file + ".new", this.file);
    this.data = data;
  }
  start() {
    if (!existsSync(this.file)) return;
    try {
      const data: Registration & { awake?: boolean } = JSON.parse(
        this.vault.decryptString(readFileSync(this.file)),
      );
      if (!check(data.id, signature(data.secret, "identity"), "identity"))
        throw Error();
      data.power =
        data.power === undefined
          ? initialPower(data.awake === true)
          : powerSettings(data.power);
      delete data.awake;
      this.members = roster(data.address.group, data.log);
      this.data = data;
      this.open();
    } catch {
      this.setStatus("기기 키를 읽지 못했습니다. OS 보안 저장소를 확인하세요.");
    }
  }
  join(text: string, name: string) {
    if (this.data || existsSync(this.file))
      throw Error("이미 등록된 기기입니다.");
    if (!validName(name)) throw Error("기기 이름을 확인하세요.");
    const { address, key } = readInvitation(text);
    this.save({
      address,
      token: key,
      ...generateDevice(),
      name,
      log: [],
      receiving: true,
      power: initialPower(true),
    });
    this.open();
  }
  relocate(text: string) {
    const { address, key } = readInvitation(text);
    const d = this.data;
    if (
      !d ||
      address.pin !== d.address.pin ||
      address.group !== d.address.group
    )
      throw Error(
        "기존 그룹과 서버 인증서가 같은 등록키만 사용할 수 있습니다.",
      );
    this.save({ ...d, address, token: d.log.length ? undefined : key });
    this.open();
  }
  forget() {
    this.stop();
    if (existsSync(this.file)) unlinkSync(this.file);
    this.data = undefined;
    this.members.clear();
    this.setStatus("등록 전");
  }
  setOptions(receiving: boolean, settings: unknown) {
    if (!this.data || typeof receiving !== "boolean")
      throw Error("기기 설정을 확인하세요.");
    this.save({ ...this.data, receiving, power: powerSettings(settings) });
    this.changed();
  }
  setTarget(id: string, mac: unknown, network: unknown) {
    const d = this.data;
    if (!d?.power.wake || !this.active(id))
      throw Error("등록 기기와 깨우기 설정을 확인하세요.");
    const targets = { ...d.targets };
    if (mac === null) delete targets[id];
    else {
      if (
        typeof network !== "string" ||
        !wakeNetworks().some((n) => n.id === network)
      )
        throw Error("현재 연결된 LAN을 선택하세요.");
      targets[id] = { mac: normalizeMac(mac), network };
    }
    this.save({ ...d, targets });
    this.changed();
  }
  wakeTarget(id: string) {
    const target = this.data?.targets?.[id];
    if (!this.power?.wake || !this.active(id) || !target || this.available(id))
      throw Error("깨우기 설정과 기기 상태를 확인하세요.");
    return target;
  }
  manage(action: "approve" | "reject" | "remove", id: string) {
    const d = this.data;
    if (!d || !this.socket || !this.online.has(d.id))
      throw Error("안내 서버 연결을 확인하세요.");
    const remove = action === "remove",
      target = remove
        ? this.members.get(id)
        : this.requests.find((m) => m.id === id);
    if (!target || id === d.id) throw Error("목록이 바뀌었습니다.");
    if (action === "reject") send(this.socket, { kind: "reject", id });
    else
      send(this.socket, {
        kind: "change",
        entry: endorse(d.address.group, d.log, d.id, d.secret, target, remove),
      });
  }
  signal(to: string, sid: string, type: Signal["type"], sdp: string) {
    const d = this.data,
      nonce = this.online.get(to);
    if (!d || !this.socket || !nonce || !this.available(to))
      throw Error("상대 기기가 오프라인입니다.");
    const body = { from: d.id, to, sid, type, sdp, nonce };
    const signal = {
      ...body,
      sig: signature(d.secret, ...evidence(d.address.group, body)),
    };
    if (!validSignal(d.address.group, signal))
      throw Error("잘못된 접속 정보입니다.");
    send(this.socket, { kind: "signal", signal });
  }
  result(status: "connected" | "failed" | "closed") {
    if (this.socket && this.online.size)
      send(this.socket, { kind: "result", status });
  }
  // Losing WebRTC can be the first sign of a route change. A write to the
  // old TCP socket can succeed for several heartbeats without a reply.
  checkAfterDisconnect() {
    const socket = this.socket;
    if (!socket || socket.destroyed || !this.online.size || this.probe) return;
    this.probe = setTimeout(() => {
      if (this.socket === socket) socket.destroy();
    }, 3000);
    send(socket, { kind: "ping" });
  }
  private setStatus(status: string) {
    this.status = status;
    this.changed();
  }
  stop() {
    clearTimeout(this.retry);
    clearInterval(this.timer);
    clearTimeout(this.probe);
    this.probe = undefined;
    this.socket?.destroy();
    this.socket = undefined;
    this.requests = [];
    this.online.clear();
    this.seen.clear();
  }
  private open() {
    this.stop();
    const d = this.data!;
    const { host, port, pin, group } = d.address;
    this.setStatus("연결 중");
    // A self-signed server is trusted only after matching the invite's certificate pin.
    const socket = (this.socket = connect({
      host,
      port,
      rejectUnauthorized: false,
      minVersion: "TLSv1.3",
    }));
    let lastResponse = Date.now(),
      challenge = "",
      problem = "안내 서버 TLS 연결 끊김 · 재시도 중";
    socket.setTimeout(35000, () => socket.destroy());
    socket.on("error", (e: NodeJS.ErrnoException) => {
      const detail =
        e.code === "EHOSTUNREACH" || e.code === "EACCES"
          ? " · 로컬 네트워크 권한과 네트워크 경로를 확인하세요"
          : "";
      problem =
        "안내 서버 연결 오류 · " + (e.code || "TLS") + detail + " · 재시도 중";
    });
    socket.on("close", () => {
      if (this.socket !== socket) return;
      this.stop();
      this.setStatus(problem);
      this.retry = setTimeout(() => this.open(), 5000);
    });
    socket.once("secureConnect", () => {
      if (this.socket !== socket) return;
      if (hash(socket.getPeerCertificate().raw) !== pin) {
        problem = "서버 인증서 불일치";
        socket.destroy();
        return;
      }
      problem = "안내 서버 그룹 확인 실패 · 재시도 중";
      readLines(socket, (msg) => {
        if (this.socket !== socket) return;
        lastResponse = Date.now();
        if (!challenge) {
          if (
            msg.kind !== "challenge" ||
            msg.group !== group ||
            !validId(msg.nonce)
          )
            throw Error();
          challenge = msg.nonce;
          problem = "기기 서명 확인 실패 · 재시도 중";
          const { id, name, secret, token } = d;
          send(socket, {
            kind: "hello",
            id,
            name,
            token,
            first: token ? endorse(group, [], id, secret, d) : undefined,
            sig: signature(secret, "hello", group, challenge, id, name),
          });
          this.timer = setInterval(() => {
            // TCP writes can keep the idle timer alive on a half-open link.
            if (Date.now() - lastResponse >= 36000) socket.destroy();
            else send(socket, { kind: "ping" });
          }, 12000);
          return;
        }
        if (msg.kind === "pong") {
          clearTimeout(this.probe);
          this.probe = undefined;
          return;
        }
        if (msg.kind === "denied") {
          this.stop();
          this.members.clear();
          this.setStatus(String(msg.message).slice(0, 120));
          return;
        }
        if (msg.kind === "waiting") {
          this.setStatus("기존 기기에서 승인 대기");
          return;
        }
        if (msg.kind === "sync") {
          problem = "등록 이력 확인 실패 · 재시도 중";
          const current = this.data!,
            log: Entry[] = msg.log;
          if (!Array.isArray(log) || !log.length) throw Error();
          if (
            log.length !== current.log.length ||
            log.at(-1)?.sig !== current.log.at(-1)?.sig
          ) {
            const next = roster(group, log, current.log);
            if (!next.has(current.id)) throw Error();
            const targets = Object.fromEntries(
              Object.entries(current.targets ?? {}).filter(([id]) =>
                next.has(id),
              ),
            );
            try {
              this.save({ ...current, token: undefined, log, targets });
            } catch {
              // A verified revocation closes existing WebRTC peers even if
              // the vault is locked. New privileges wait for a durable save.
              for (const id of this.members.keys())
                if (!next.has(id)) this.members.delete(id);
              this.online.clear();
              this.requests = [];
              problem =
                "그룹 정보 저장 실패 · OS 보안 저장소 확인 후 자동 재시도";
              this.setStatus(problem);
              socket.destroy();
              return;
            }
            this.members = next;
          }
          this.online.clear();
          for (const p of msg.online)
            if (this.members.has(p.id) && validId(p.nonce))
              this.online.set(p.id, p.nonce);
          if (this.online.get(current.id) !== challenge) throw Error();
          this.requests = msg.requests.filter(
            (m: Member) =>
              validId(m.id) && validName(m.name) && !this.members.has(m.id),
          );
          problem = "안내 서버 연결 끊김 · 재시도 중";
          this.setStatus("온라인");
          return;
        }
        if (msg.kind === "signal") {
          const s: Signal = msg.signal;
          if (
            !s ||
            s.to !== d.id ||
            s.nonce !== challenge ||
            !this.available(s.from) ||
            !validSignal(group, s) ||
            this.seen.has(s.sig)
          )
            return;
          if (this.seen.size >= 4096) throw Error();
          this.seen.add(s.sig);
          this.incoming(s);
        }
      });
    });
  }
}
