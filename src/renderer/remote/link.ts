import { isLanAddress, type RemoteMessage } from "../../shared/remote";
import type { Diagnostics } from "./diagnostics";
import { historyWindow } from "./history-blocks";
import {
  chunk,
  limit,
  frames,
  FrameReader,
  FrameQueue,
  pack,
  worthPacking,
} from "./frames";
const bridge = window.remotePassport;
const direct = (type?: string) =>
  type === "host" || type === "prflx" || type === "srflx";
const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
export class Link {
  private pc: RTCPeerConnection;
  private channel?: RTCDataChannel;
  private closed = false;
  private open = false;
  private peerReady = false;
  private outgoing: { part: Uint8Array<ArrayBuffer>; sent?: () => void }[] = [];
  private queued = 0;
  private compact = false;
  private reader = new FrameReader();
  private decoding = new FrameQueue(() => this.close("전송 형식 오류"));
  private encoding = new FrameQueue(() => this.close("전송 대기 한도 초과"));
  private history: Uint8Array<ArrayBuffer>[] = [];
  private packingHistory = false;
  private timer?: number;
  private last = Date.now();
  private verified = false;
  private version = 0;
  constructor(
    readonly sid: string,
    private receive: (packet: RemoteMessage) => void,
    private ended: (reason: string) => void,
    private stats?: (text: string) => void,
    stun?: string,
    localStun?: string,
    private diagnostics?: Diagnostics,
  ) {
    this.pc = new RTCPeerConnection({
      iceServers: [localStun, stun].flatMap((urls) => (urls ? [{ urls }] : [])),
    });
    const pc = this.pc;
    pc.onconnectionstatechange = () => {
      if (["failed", "closed", "disconnected"].includes(pc.connectionState))
        this.close("기기 간 연결 끊김");
      if (pc.connectionState === "connected") {
        const ice = pc.sctp?.transport.iceTransport;
        if (ice)
          ice.onselectedcandidatepairchange = () => {
            this.verified = false;
            void this.verify().catch(() => this.close());
          };
        void this.verify().catch(() => this.close());
      }
    };
    pc.ondatachannel = (e) => this.bind(e.channel);
  }
  private async verify() {
    const n = ++this.version,
      pc = this.pc;
    const reports = await pc.getStats();
    if (n !== this.version || this.closed) return;
    const transport = [...reports.values()].find(
      (s) => s.type === "transport" && s.selectedCandidatePairId,
    );
    const pair = reports.get(transport?.selectedCandidatePairId),
      local = reports.get(pair?.localCandidateId),
      remote = reports.get(pair?.remoteCandidateId);
    if (
      pair?.state === "succeeded" &&
      direct(local?.candidateType) &&
      direct(remote?.candidateType)
    ) {
      this.verified = true;
      const rtt =
        typeof pair.currentRoundTripTime === "number"
          ? Math.round(pair.currentRoundTripTime * 1000)
          : undefined;
      this.diagnostics?.peak("rttMs", rtt);
      const address =
        remote.address ??
        pc.sctp?.transport.iceTransport.getSelectedCandidatePair()?.remote
          .address;
      this.stats?.(
        [
          ...(isLanAddress(address) ? ["내부망"] : []),
          local.protocol?.toUpperCase(),
          local.candidateType + " ↔ " + remote.candidateType,
          rtt === undefined ? undefined : rtt + " ms",
          Math.ceil((pair.bytesReceived + pair.bytesSent) / 1024) + " KiB",
        ].join(" · "),
      );
    }
  }
  private allowed() {
    if (this.closed || this.pc.connectionState !== "connected") return false;
    const pair =
      this.pc.sctp?.transport.iceTransport.getSelectedCandidatePair();
    if (pair?.local.type && pair.remote.type)
      return direct(pair.local.type) && direct(pair.remote.type);
    return this.verified;
  }
  private bind(dc: RTCDataChannel) {
    if (
      this.channel ||
      dc.label !== "passport-v1" ||
      !dc.ordered ||
      dc.maxRetransmits !== null ||
      dc.maxPacketLifeTime !== null
    )
      return this.close();
    this.channel = dc;
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = 128 * 1024;
    dc.onbufferedamountlow = () => this.flush();
    dc.onerror = dc.onclose = () => this.close("기기 간 연결 종료");
    dc.onmessage = (e) => {
      try {
        if (
          !this.peerReady &&
          e.data instanceof ArrayBuffer &&
          e.data.byteLength === 1
        ) {
          // Older peers treat any one-byte hello as ready and respond with 1.
          this.compact = new Uint8Array(e.data)[0] === 2;
          this.peerReady = true;
          return;
        }
        if (
          !this.open ||
          !this.allowed() ||
          !(e.data instanceof ArrayBuffer) ||
          e.data.byteLength > chunk
        )
          throw Error();
        this.last = Date.now();
        const bytes = new Uint8Array(e.data as ArrayBuffer);
        this.diagnostics?.traffic("receivedKiB", bytes.byteLength);
        this.decoding.push(bytes.length, () => {
          const result = this.reader.read(bytes, this.compact);
          if (result instanceof Promise)
            return result.then((plain) => this.deliver(plain));
          if (result) this.deliver(result);
        });
      } catch {
        this.close("전송 형식 오류");
      }
    };
  }
  private deliver(bytes: Uint8Array) {
    if (this.closed) return;
    if (!this.allowed()) return this.close();
    const packet = JSON.parse(decoder.decode(bytes));
    if (typeof packet?.kind !== "string") throw Error();
    if (packet.kind !== "keepalive") this.receive(packet);
  }
  private async activate() {
    const until = Date.now() + 15000;
    while (!this.closed && Date.now() < until) {
      if (
        this.channel?.readyState === "open" &&
        this.pc.connectionState === "connected"
      ) {
        await this.verify();
        if (this.allowed()) {
          this.open = true;
          this.last = Date.now();
          this.channel.send(new Uint8Array([2]));
          while (!this.closed && !this.peerReady && Date.now() < until)
            await new Promise((resolve) => setTimeout(resolve, 10));
          if (!this.peerReady || this.closed) return this.close();
          await bridge.request({ kind: "connected", sid: this.sid });
          if (this.closed) return;
          this.timer = window.setInterval(() => {
            if (Date.now() - this.last > 19000)
              return this.close("상대 기기 응답 없음");
            this.send({ kind: "keepalive" });
            void this.verify().catch(() => this.close());
          }, 5000);
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    this.close(
      "직결 실패 · 같은 망이면 양쪽의 로컬 네트워크 권한과 방화벽을, 다른 망이면 UDP 연결을 확인하세요.",
    );
  }
  async start(offer?: string) {
    try {
      const pc = this.pc;
      if (offer) await pc.setRemoteDescription({ type: "offer", sdp: offer });
      else this.bind(pc.createDataChannel("passport-v1", { ordered: true }));
      await pc.setLocalDescription();
      const until = Date.now() + 4500;
      while (
        !this.closed &&
        pc.iceGatheringState !== "complete" &&
        Date.now() < until
      )
        await new Promise((resolve) => setTimeout(resolve, 40));
      if (this.closed) return;
      const sdp = pc.localDescription?.sdp;
      if (!sdp?.includes("a=candidate:"))
        throw Error("직결 주소를 찾지 못했습니다.");
      await bridge.request({ kind: "signal", sid: this.sid, sdp });
      await this.activate();
    } catch (e) {
      this.close(e instanceof Error ? e.message : "직결 실패");
    }
  }
  accept(sdp: string) {
    void this.pc
      .setRemoteDescription({ type: "answer", sdp })
      .catch(() => this.close());
  }
  send(packet: RemoteMessage, sent?: () => void) {
    if (!this.open || !this.allowed()) {
      this.close();
      return false;
    }
    const bytes = encoder.encode(JSON.stringify(packet));
    if (packet.kind === "history") {
      if (packet.phase === "part") {
        // A single credited history job per connection. A fresh begin
        // supersedes a cancelled job, including any outstanding compression.
        if (this.history.length < historyWindow) this.history.push(bytes);
        this.flush();
        return true;
      }
      if (packet.phase === "begin" || packet.phase === "invalid")
        this.history = [];
    }
    const reserved = bytes.length + 4;
    if (reserved + this.queued > limit) {
      this.close("전송 대기 한도 초과");
      return false;
    }
    this.queued += reserved;
    const enqueue = (value: Uint8Array<ArrayBuffer>) => {
      if (this.closed) return;
      this.queued -= reserved;
      for (const part of frames(value, this.compact)) {
        this.outgoing.push({ part, sent });
        sent = undefined;
        this.queued += part.length;
      }
      this.flush();
    };
    this.encoding.push(reserved, () => {
      if (this.compact && worthPacking(packet.kind, bytes.length))
        return pack(bytes).then(enqueue, () => enqueue(bytes));
      enqueue(bytes);
    });
    return !this.closed;
  }
  private flush() {
    const dc = this.channel;
    if (!dc || this.closed) return;
    try {
      while (this.outgoing.length && dc.bufferedAmount < 512 * 1024) {
        if (!this.allowed()) return this.close();
        const { part, sent } = this.outgoing.shift()!;
        this.queued -= part.length;
        dc.send(part);
        sent?.();
        this.diagnostics?.traffic("sentKiB", part.byteLength);
        this.diagnostics?.peak(
          "bufferedKiB",
          Math.ceil(dc.bufferedAmount / 1024),
        );
      }
      const first = this.history[0];
      if (
        first &&
        !this.packingHistory &&
        !this.queued &&
        dc.bufferedAmount <= dc.bufferedAmountLowThreshold
      ) {
        this.packingHistory = true;
        // Compression must never hold up input, control, or live output.
        const data =
          this.compact && worthPacking("history", first.length)
            ? pack(first).catch(() => first)
            : Promise.resolve(first);
        void data.then((value) => {
          this.packingHistory = false;
          if (this.closed) return;
          if (this.history[0] === first) {
            this.history.shift();
            for (const part of frames(value, this.compact)) {
              this.outgoing.push({ part });
              this.queued += part.length;
            }
          }
          this.flush();
        });
      }
    } catch {
      this.close();
    }
  }
  close(reason = "직결 종료") {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    this.outgoing = [];
    this.history = [];
    this.encoding.close();
    this.decoding.close();
    this.reader = new FrameReader();
    const dc = this.channel;
    if (dc) {
      dc.onbufferedamountlow = dc.onerror = dc.onclose = dc.onmessage = null;
      dc.close();
    }
    this.channel = undefined;
    this.pc.onconnectionstatechange = this.pc.ondatachannel = null;
    const ice = this.pc.sctp?.transport.iceTransport;
    if (ice) ice.onselectedcandidatepairchange = null;
    this.pc.close();
    void bridge.request({ kind: "closed", sid: this.sid }).catch(() => {});
    this.ended(reason);
  }
}
