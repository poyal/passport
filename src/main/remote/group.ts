import {
  displayEndpoint,
  enrollment,
  linkKey,
  parseEndpoint,
  verifyEndpoint,
} from "./endpoint";
import { connect, type TLSSocket } from "node:tls";
import { basicEvents } from "../../shared/remote-events";
import {
  compatibleReport,
  type DiagnosticReport,
} from "../../shared/remote-diagnostics";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import {
  hash,
  random,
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
  accountName?: string;
  enrolling?: "create" | "link";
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
  private invitation?: { digest: string; done: (valid: boolean) => void };
  private lastOnline?: number;
  private inviteUntil?: number;
  private socket?: TLSSocket;
  private retry?: NodeJS.Timeout;
  private failures = 0;
  private timer?: NodeJS.Timeout;
  private probe?: NodeJS.Timeout;
  private reportsSupported = false;
  private detailedReports = false;
  private disconnectReports = false;
  private eventReports = false;
  private eventDetails = false;
  private report?: {
    request: string;
    done: (status?: string, id?: string) => void;
  };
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
    return this.connected && this.active(id) && this.online.has(id);
  }
  // The offer is addressed to their challenge, the reply to ours. Only
  // compare routes after a verified sync has restored both online entries.
  route(id: string) {
    if (!this.available(id)) return;
    const local = this.online.get(this.id!);
    if (local) return local + ":" + this.online.get(id);
  }
  // destroy() happens before the close event clears the cached roster.
  // Do not offer a route through that socket during the gap.
  private get connected() {
    return !!this.socket?.writable && !this.socket.destroyed;
  }
  get verified() {
    return (
      this.connected &&
      this.status === "온라인" &&
      !!this.id &&
      this.online.has(this.id)
    );
  }
  snapshot() {
    const { status, id, requests } = this;
    return {
      id,
      status,
      accountName: this.data?.accountName,
      server: this.data ? displayEndpoint(this.data.address) : undefined,
      serverOnline:
        this.connected &&
        (status === "온라인" || status === "기존 기기에서 승인 대기"),
      lastOnline: this.lastOnline,
      inviteUntil: this.inviteUntil,
      requests,
      registered: !!this.data || existsSync(this.file),
      name: this.data?.name,
      receiving: this.data?.receiving,
      power: this.power,
      devices: [...this.members.values()].map((m) => ({
        ...m,
        online: this.connected && this.online.has(m.id),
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
  join(text: string, name: string, accountName?: string) {
    if (this.data || existsSync(this.file))
      throw Error("이미 등록된 기기입니다.");
    if (!validName(name)) throw Error("기기 이름을 확인하세요.");
    const { address, key, kind } = enrollment(text);
    if (kind === "create" ? !validName(accountName) : accountName !== undefined)
      throw Error(
        "계정 만들기는 개설키와 계정 이름이 필요합니다. 연결키는 기기 추가에서 입력하세요.",
      );
    this.save({
      address,
      token: key,
      enrolling: kind,
      accountName: accountName?.trim().normalize("NFC"),
      ...generateDevice(),
      name,
      log: [],
      receiving: true,
      power: initialPower(true),
    });
    this.open();
  }
  async setServer(value: string, checkOnly = false) {
    const d = this.data;
    if (!d?.log.length) throw Error("등록된 계정이 필요합니다.");
    const address = parseEndpoint(value, d.address);
    await verifyEndpoint(address);
    if (d !== this.data)
      throw Error("기기 정보가 바뀌었습니다. 다시 확인하세요.");
    if (!checkOnly) {
      this.save({ ...d, address });
      this.open();
    }
  }
  reconnect() {
    if (!this.data) throw Error("기기를 먼저 등록하세요.");
    this.open();
  }
  invite() {
    const d = this.data,
      socket = this.socket;
    if (
      !d ||
      !socket ||
      !this.connected ||
      !this.online.has(d.id) ||
      this.invitation
    )
      throw Error("안내 서버 연결 상태를 확인하세요.");
    const token = random(),
      digest = hash(token);
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => done(false), 7000);
      const done = (valid: boolean) => {
        clearTimeout(timer);
        this.invitation = undefined;
        if (valid) resolve(linkKey(d.address, token));
        else
          reject(
            Error("연결키 발급을 확인하지 못했습니다. 다시 발급해 주세요."),
          );
      };
      this.invitation = { digest, done };
      send(socket, { kind: "invite", digest });
    });
  }
  cancelInvite() {
    const socket = this.socket;
    if (
      !socket ||
      !this.connected ||
      !this.id ||
      !this.online.has(this.id) ||
      this.invitation
    )
      throw Error("서버 연결을 확인하세요.");
    const digest = random();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => done(false), 7000);
      const done = (ok: boolean) => {
        clearTimeout(timer);
        this.invitation = undefined;
        if (ok) resolve();
        else reject(Error("연결키 취소를 확인하지 못했습니다."));
      };
      this.invitation = { digest, done };
      send(socket, { kind: "cancelInvite", request: digest });
    });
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
    this.lastOnline = undefined;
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
    if (!d || !this.socket || !this.connected || !this.online.has(d.id))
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
  sendDiagnostics(report: DiagnosticReport) {
    const socket = this.socket;
    if (!socket || !this.connected || !this.id || !this.online.has(this.id))
      throw Error("안내 서버에 연결한 후 다시 시도하세요.");
    if (!this.reportsSupported)
      throw Error(
        "안내 서버를 업데이트해야 합니다. 파일로 저장할 수 있습니다.",
      );
    if (this.report) throw Error("이미 진단 기록을 보내고 있습니다.");
    const detailed = this.detailedReports;
    const disconnects = detailed && this.disconnectReports;
    const events = disconnects && this.eventReports;
    const details = events && this.eventDetails;
    if (!details && report.events) {
      if (!events && !report.samples.length)
        throw Error(
          "안내 서버가 오류·연결 기록을 지원하지 않습니다. 파일로 저장하세요.",
        );
      const { environment, events: rows, ...stats } = report;
      report = events ? { ...stats, events: basicEvents(rows) } : stats;
    }
    if (!disconnects)
      report = compatibleReport(report, detailed ? "stages" : "basic");
    const request = random();
    return new Promise<{
      id: string;
      detailed: boolean;
      disconnects: boolean;
      events: boolean;
      details: boolean;
    }>((resolve, reject) => {
      const done = (status?: string, id?: string) => {
        clearTimeout(timer);
        this.report = undefined;
        if (
          status === "saved" &&
          typeof id === "string" &&
          /^[a-f0-9]{12}$/.test(id)
        )
          resolve({ id, detailed, disconnects, events, details });
        else
          reject(
            Error(
              status === "busy"
                ? "전송 간격은 30초입니다. 잠시 후 다시 시도하세요."
                : status === "failed"
                  ? "서버에서 진단 기록을 저장하지 못했습니다."
                  : "서버 수신 여부를 확인하지 못했습니다. 관리자 화면을 확인하세요.",
            ),
          );
      };
      const timer = setTimeout(() => done(), 10000);
      this.report = { request, done };
      send(socket, { kind: "diagnostics", request, report });
    });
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
    }, 2000);
    send(socket, { kind: "ping" });
  }
  private setStatus(status: string) {
    this.status = status;
    if (status === "온라인") this.lastOnline = Date.now();
    this.changed();
  }
  stop() {
    this.invitation?.done(false);
    this.report?.done();
    this.reportsSupported = false;
    this.detailedReports = false;
    this.disconnectReports = false;
    this.eventReports = false;
    this.eventDetails = false;
    this.inviteUntil = undefined;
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
    let d = this.data!;
    const { host, port, pin } = d.address;
    let group = d.address.group,
      selected = false;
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
    socket.setTimeout(15000, () => socket.destroy());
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
      // Recover a lost route quickly, then back off if the guide stays down.
      // Only an authenticated response resets the backoff.
      const delay = [1000, 2000, 4000, 8000, 12000][
        Math.min(4, this.failures++)
      ];
      this.retry = setTimeout(
        () => this.open(),
        delay + Math.floor(Math.random() * 250),
      );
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
          if (msg.kind === "denied" && d.enrolling) {
            this.stop();
            this.setStatus(
              "키 만료·사용 또는 계정 이름 중복 · 이 기기 초기화 후 다시 시도하세요.",
            );
            return;
          }
          if (
            msg.kind !== "challenge" ||
            !validId(msg.nonce) ||
            !validId(msg.group)
          )
            throw Error();
          if (!selected && d.enrolling) {
            if (msg.accounts !== true || !d.token) {
              this.stop();
              this.setStatus("안내 서버 업데이트가 필요합니다.");
              return;
            }
            selected = true;
            const { id, secret, token, name, enrolling: mode } = d;
            const label = d.accountName ?? "";
            send(socket, {
              kind: "enroll",
              mode,
              token,
              id,
              name,
              group,
              label,
              first:
                mode === "create"
                  ? endorse(group, [], id, secret, d)
                  : undefined,
              sig: signature(
                secret,
                "enroll",
                msg.nonce,
                mode,
                hash(token),
                id,
                name,
                group,
                label,
              ),
            });
            return;
          }
          if (msg.group !== group) {
            if (!selected && msg.accounts === true) {
              selected = true;
              send(socket, { kind: "select", group });
              return;
            }
            if (!selected || d.enrolling !== "link" || d.log.length)
              throw Error();
            group = msg.group;
            d = { ...this.data!, address: { ...this.data!.address, group } };
            this.save(d);
          }
          challenge = msg.nonce;
          problem = "기기 서명 확인 실패 · 재시도 중";
          const { id, name, secret, token } = d;
          send(socket, {
            kind: "hello",
            id,
            name,
            token: d.enrolling ? undefined : token,
            first:
              token && !d.enrolling
                ? endorse(group, [], id, secret, d)
                : undefined,
            sig: signature(secret, "hello", group, challenge, id, name),
          });
          this.timer = setInterval(() => {
            // TCP writes can keep the idle timer alive on a half-open link.
            if (Date.now() - lastResponse >= 12000) socket.destroy();
            else send(socket, { kind: "ping" });
          }, 4000);
          return;
        }
        if (
          (msg.kind === "invited" || msg.kind === "cancelled") &&
          this.invitation &&
          this.invitation.digest === msg.digest
        ) {
          this.invitation.done(true);
          return;
        }
        if (
          msg.kind === "diagnostics.result" &&
          this.report &&
          msg.request === this.report.request
        ) {
          this.report.done(msg.status, msg.id);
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
          this.failures = 0;
          if (validName(msg.accountName) && this.data)
            this.data.accountName = msg.accountName;
          this.setStatus("기존 기기에서 승인 대기");
          return;
        }
        if (msg.kind === "sync") {
          problem = "등록 이력 확인 실패 · 재시도 중";
          const current = this.data!,
            log: Entry[] = msg.log;
          if (!Array.isArray(log) || !log.length) throw Error();
          const accountName = validName(msg.accountName)
            ? msg.accountName
            : current.accountName;
          if (
            // A displaced connection clears its in-memory privileges. A
            // manual retry can receive exactly the same signed roster.
            !this.members.has(current.id) ||
            accountName !== current.accountName ||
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
              this.save({
                ...current,
                accountName,
                enrolling: undefined,
                token: undefined,
                log,
                targets,
              });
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
          this.reportsSupported = msg.diagnostics === 1;
          this.detailedReports = msg.diagnosticDetails === 1;
          this.disconnectReports = msg.diagnosticDisconnects === 1;
          this.eventReports = msg.diagnosticEvents === 1;
          this.eventDetails = msg.diagnosticEventDetails === 1;
          this.inviteUntil = Number.isSafeInteger(msg.inviteUntil)
            ? msg.inviteUntil
            : undefined;
          this.requests = msg.requests.filter(
            (m: Member) =>
              validId(m.id) && validName(m.name) && !this.members.has(m.id),
          );
          problem = "안내 서버 연결 끊김 · 재시도 중";
          this.failures = 0;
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
