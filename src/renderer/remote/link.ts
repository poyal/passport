import { isLanAddress, type RemoteMessage } from "../../shared/remote";
import { trafficLabel, type Diagnostics } from "./diagnostics";
import type { DisconnectTrigger } from "../../shared/remote-diagnostics";
import {
  incidents,
  diagnosticRoute,
  type DiagnosticRoute,
  type EventCode,
  type EventContext,
  type EventDetail,
} from "../../shared/remote-events";
import { channelFailure } from "./error-details";
import { LinkRecovery, type RecoveryPhase } from "./link-recovery";
import { probeLabel, TransportProbes } from "./transport-probes";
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
  private outgoing: {
    part: Uint8Array<ArrayBuffer>;
    sent?: () => void;
    stamp?: () => Uint8Array<ArrayBuffer>;
  }[] = [];
  private probes: TransportProbes;
  private probeAttempted = false;
  private inputs = new Map<number, number>();
  private queued = 0;
  private compact = false;
  private reader = new FrameReader();
  private decoding = new FrameQueue(() =>
    this.close("전송 형식 오류", "frameErrors"),
  );
  private encoding = new FrameQueue(() =>
    this.close("전송 대기 한도 초과", "queueCloses"),
  );
  private history: Uint8Array<ArrayBuffer>[] = [];
  private packingHistory = false;
  private timer?: number;
  private recovery: LinkRecovery;
  private restartSeq = 0;
  private negotiating = false;
  private readGate?: { ready: Promise<void>; release: () => void };
  private nextStats = 0;
  private hostStopped = false;
  guideLost = false;
  private last = Date.now();
  private verified = false;
  private route?: { data: DiagnosticRoute; at: number };
  private version = 0;
  constructor(
    readonly sid: string,
    private receive: (packet: RemoteMessage) => void,
    private ended: (
      reason: string,
      trigger: DisconnectTrigger,
      receiveGap: number,
    ) => void,
    private stats?: (summary: string, details: string) => void,
    private stun?: string,
    localStun?: string,
    private diagnostics?: Diagnostics,
    phase?: (state: RecoveryPhase) => void,
  ) {
    this.recovery = new LinkRecovery(
      (id) => this.send({ kind: "keepalive", recoveryPing: id }),
      (state) => phase?.(state),
      () => {
        if (this.diagnostics) void this.restart();
      },
      (reason) => this.close("상대 기기 응답 없음 · 다시 연결 중", reason),
    );
    this.pc = new RTCPeerConnection({
      iceServers: [localStun, stun].flatMap((urls) => (urls ? [{ urls }] : [])),
    });
    const pc = this.pc;
    pc.oniceconnectionstatechange = () => {
      switch (pc.iceConnectionState) {
        case "checking":
          this.record("iceChecking");
          break;
        case "connected":
        case "completed":
          this.record("iceConnected");
          this.recovery.iceRestored();
          this.tick();
          break;
        case "disconnected":
          this.record("iceDisconnected");
          if (this.established) this.recovery.iceLost();
          break;
        case "failed":
          this.record("iceFailed");
          if (this.established) this.recovery.iceLost("rtcFailures");
          break;
      }
    };
    this.probes = new TransportProbes(
      diagnostics,
      (probe) => {
        if (
          this.open &&
          !this.closed &&
          this.queued < 64 * 1024 &&
          !this.history.length
        )
          this.send({ kind: "keepalive", probe });
      },
      () => this.open && this.allowed(),
    );
    pc.onconnectionstatechange = () => {
      if (this.established && pc.connectionState === "disconnected") {
        this.recovery.lost();
        return;
      }
      if (
        this.established &&
        pc.connectionState === "failed" &&
        pc.iceConnectionState === "failed" &&
        pc.sctp?.transport.state !== "failed" &&
        this.recovery.capable
      ) {
        this.recovery.lost("rtcFailures");
        return;
      }
      if (["failed", "closed", "disconnected"].includes(pc.connectionState))
        return this.close(
          "기기 간 연결 끊김",
          pc.connectionState === "closed" ? "channelCloses" : undefined,
          pc.connectionState === "closed" ? { via: "connection" } : undefined,
        );
      if (pc.connectionState === "connected") {
        this.record("connected");
        const ice = pc.sctp?.transport.iceTransport;
        if (ice)
          ice.onselectedcandidatepairchange = () => {
            this.record("routeChanged");
            this.verified = false;
            this.route = undefined;
            void this.verify()
              .then(() => this.tick())
              .catch(() => this.close());
          };
        void this.verify()
          .then(() => this.tick())
          .catch(() => this.close());
      }
    };
    pc.ondatachannel = ({ channel }) => {
      if (channel.label !== probeLabel) return this.bind(channel);
      if (!this.diagnostics && this.open && this.allowed())
        this.probes.attach(channel);
      else channel.close();
    };
  }
  get recovering() {
    return this.recovery.waiting || (this.established && !this.allowed());
  }
  private get established() {
    return (
      !this.closed &&
      this.open &&
      this.peerReady &&
      this.channel?.readyState === "open"
    );
  }
  private tick() {
    if (!this.established) return;
    const usable = this.allowed();
    if (usable) {
      this.readGate?.release();
      this.readGate = undefined;
      this.flush();
    }
    this.recovery.tick(usable && !this.negotiating);
  }
  // Do not lose a complete frame if ICE changes state while it is being
  // decompressed. FrameQueue holds subsequent bytes in order, with its
  // existing size and item limits.
  private async waitForRoute() {
    while (!this.closed && !this.allowed()) {
      if (!this.readGate) {
        let release!: () => void;
        const ready = new Promise<void>((resolve) => {
          release = resolve;
        });
        this.readGate = { ready, release };
      }
      await this.readGate.ready;
    }
  }
  private currentRoute() {
    if (this.route)
      return {
        ...this.route.data,
        ageMs: Math.min(
          1_000_000,
          Math.max(0, Math.round(performance.now() - this.route.at)),
        ),
      };
    // A fresh data channel may deliver the workspace before getStats()
    // finishes. Use only the current candidate types, never a previous RTT.
    try {
      const pair =
        this.pc.sctp?.transport.iceTransport.getSelectedCandidatePair();
      if (!pair) return;
      const route = diagnosticRoute.safeParse({
        local: pair.local.type,
        remote: pair.remote.type,
        protocol: pair.local.protocol,
      });
      if (route.success) return { ...route.data, ageMs: 0 };
    } catch {
      // ICE may already be gone while processing the close notification.
    }
  }
  snapshot(): EventContext["link"] {
    const bound = (n: number) =>
      Math.min(1_000_000, Math.max(0, Math.round(n)));
    const route = this.currentRoute(),
      lag = this.probes.delay(),
      probe = this.probes.snapshot();
    return {
      rtc: this.pc.connectionState,
      ice: this.pc.iceConnectionState,
      channel: this.channel?.readyState ?? "none",
      sctp: this.pc.sctp?.state ?? "none",
      receiveGapMs: bound(Date.now() - this.last),
      queuedKiB: bound(this.queued / 1024),
      bufferedKiB: bound((this.channel?.bufferedAmount ?? 0) / 1024),
      ...(lag !== undefined && { lagMs: bound(lag) }),
      ...(route && { route }),
      ...(probe && { probe }),
    };
  }
  record(code: EventCode, detail?: EventDetail) {
    if (this.closed) return;
    if (this.diagnostics) this.diagnostics.events.record(code, detail);
    else
      void bridge
        .request({
          kind: "link-event",
          sid: this.sid,
          code,
          ...(detail && { detail }),
          ...(incidents.has(code) && {
            context: {
              online: navigator.onLine,
              hidden: document.hidden,
              link: this.snapshot(),
            },
          }),
        })
        .catch(() => {});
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
      // Never retain the ICE candidate objects, which include addresses.
      const route = diagnosticRoute.safeParse({
        local: local.candidateType,
        remote: remote.candidateType,
        protocol: local.protocol,
        ...(rtt !== undefined && { rttMs: rtt }),
      });
      this.route = route.success
        ? { data: route.data, at: performance.now() }
        : undefined;
      const address =
        remote.address ??
        pc.sctp?.transport.iceTransport.getSelectedCandidatePair()?.remote
          .address;
      this.stats?.(
        [
          ...(isLanAddress(address) ? ["내부망"] : []),
          local.protocol?.toUpperCase(),
          rtt === undefined ? undefined : rtt + " ms",
        ]
          .filter(Boolean)
          .join(" · "),
        [
          local.candidateType + " ↔ " + remote.candidateType,
          trafficLabel(pair.bytesReceived + pair.bytesSent),
        ].join(" · "),
      );
    }
  }
  private allowed() {
    if (this.closed || this.pc.connectionState !== "connected") return false;
    if (
      this.pc.iceConnectionState === "disconnected" ||
      this.pc.iceConnectionState === "failed"
    )
      return false;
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
    dc.onerror = (event) => {
      this.record("channelError", channelFailure(event));
      this.close("통신 채널 오류 · 다시 연결 중", "channelCloses", {
        via: "error",
      });
    };
    dc.onclose = () =>
      this.close(
        this.recovery.capable &&
          !this.hostStopped &&
          this.diagnostics &&
          !this.guideLost
          ? "통신 채널이 닫혔습니다 · 다시 연결 중"
          : "기기 간 연결 종료",
        "channelCloses",
        { via: "channel" },
      );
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
          !(e.data instanceof ArrayBuffer) ||
          e.data.byteLength > chunk
        )
          throw Error();
        this.last = Date.now();
        const received = performance.now();
        const bytes = new Uint8Array(e.data as ArrayBuffer);
        this.diagnostics?.traffic("receivedKiB", bytes.byteLength);
        this.decoding.push(bytes.length, () => {
          const result = this.reader.read(bytes, this.compact);
          if (result instanceof Promise)
            return result.then((plain) => this.deliver(plain, received));
          if (result) return this.deliver(result, received);
        });
      } catch {
        this.close("전송 형식 오류", "frameErrors");
      }
    };
  }
  private deliver(bytes: Uint8Array, received: number): void | Promise<void> {
    if (this.closed) return;
    if (!this.allowed()) {
      if (!this.established) return this.close();
      this.recovery.lost();
      return this.waitForRoute().then(() => this.deliver(bytes, received));
    }
    const packet = JSON.parse(decoder.decode(bytes));
    if (typeof packet?.kind !== "string") throw Error();
    if (packet.kind === "keepalive") {
      if (
        this.recovery.capable &&
        Number.isSafeInteger(packet.recoveryPing) &&
        packet.recoveryPing > 0
      )
        this.send({ kind: "keepalive", recoveryAck: packet.recoveryPing });
      if (packet.recoveryAck !== undefined)
        this.recovery.acknowledged(packet.recoveryAck, !this.negotiating);
      return this.probes.orderedEcho(packet.probe);
    }
    if (
      (this.diagnostics && packet.kind === "workspace") ||
      (!this.diagnostics && packet.kind === "retire" && packet.seq === 1)
    )
      this.recovery.capable = packet.restartIceV1 === true;
    if (this.diagnostics && packet.kind === "host-disconnect") {
      this.hostStopped = true;
      return this.close("접속 종료");
    }
    if (this.diagnostics) {
      if (packet.kind === "reply")
        packet.decodeMs = Math.round(performance.now() - received);
      // Older apps reject a second data channel. Wait for an explicit
      // capability before creating one. A failed probe never drops input.
      if (
        packet.kind === "workspace" &&
        packet.timingV1 === true &&
        !this.probeAttempted
      ) {
        this.probeAttempted = true;
        try {
          this.probes.attach(
            this.pc.createDataChannel(probeLabel, {
              ordered: false,
              maxRetransmits: 0,
            }),
          );
        } catch {
          this.probes.close();
        }
      }
    } else if (
      packet.kind === "input" &&
      packet.timingV1 === true &&
      Number.isSafeInteger(packet.seq) &&
      this.inputs.size < 512
    ) {
      this.inputs.set(packet.seq, received);
    }
    this.receive(packet);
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
          this.nextStats = performance.now() + 5000;
          this.timer = window.setInterval(() => {
            this.tick();
            if (this.closed || performance.now() < this.nextStats) return;
            this.nextStats = performance.now() + 5000;
            if (!this.recovering && Date.now() - this.last > 19000)
              return this.close("상대 기기 응답 없음", "heartbeatTimeouts");
            if (!this.recovery.capable && this.allowed())
              this.send({ kind: "keepalive" });
            void this.verify()
              .then(() => this.tick())
              .catch(() => this.close());
          }, 1000);
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    this.close(
      "직결 실패 · 같은 망이면 양쪽의 로컬 네트워크 권한과 방화벽을, 다른 망이면 UDP 연결을 확인하세요.",
    );
  }
  private async localSdp() {
    const pc = this.pc;
    await pc.setLocalDescription();
    const until = performance.now() + 4500;
    // On ICE restart Chromium can still report "complete" for the previous
    // generation until the first gathering event for this description.
    while (
      !this.closed &&
      performance.now() < until &&
      (pc.iceGatheringState !== "complete" ||
        !pc.localDescription?.sdp.includes("a=candidate:"))
    )
      await new Promise((resolve) => setTimeout(resolve, 40));
    if (this.closed) return;
    const sdp = pc.localDescription?.sdp;
    if (!sdp?.includes("a=candidate:"))
      throw Error("직결 주소를 찾지 못했습니다.");
    return sdp;
  }
  private async restart() {
    if (
      !this.established ||
      this.negotiating ||
      this.guideLost ||
      this.pc.signalingState !== "stable"
    )
      return;
    this.negotiating = true;
    try {
      this.pc.restartIce();
      const sdp = await this.localSdp();
      if (!sdp || this.closed) return;
      await bridge.request({
        kind: "restart",
        sid: this.sid,
        generation: ++this.restartSeq,
        sdp,
      });
    } catch {
      // The previous route may recover even if the guide went away.
      if (this.closed) return;
      this.record("signalFailed");
      if (this.pc.pendingLocalDescription?.type === "offer")
        await this.pc
          .setLocalDescription({ type: "rollback" })
          .catch(() => this.close());
      this.negotiating = false;
    }
  }
  async renegotiate(msg: RemoteMessage) {
    if (!this.established || !this.recovery.capable) return;
    const { generation, sdp } = msg;
    const pc = this.pc;
    try {
      if (this.diagnostics) {
        if (
          !this.negotiating ||
          generation !== this.restartSeq ||
          pc.signalingState !== "have-local-offer"
        )
          return;
        await pc.setRemoteDescription({ type: "answer", sdp });
      } else {
        if (
          this.negotiating ||
          generation !== this.restartSeq + 1 ||
          pc.signalingState !== "stable"
        )
          return;
        this.restartSeq = generation;
        this.negotiating = true;
        this.recovery.lost();
        pc.setConfiguration({
          iceServers: [msg.localStun, this.stun].flatMap((urls) =>
            urls ? [{ urls }] : [],
          ),
        });
        await pc.setRemoteDescription({ type: "offer", sdp });
        const answer = await this.localSdp();
        if (!answer || this.closed) return;
        await bridge.request({
          kind: "restart",
          sid: this.sid,
          generation,
          sdp: answer,
        });
      }
      if (this.closed) return;
      this.negotiating = false;
      await this.verify();
      this.tick();
    } catch {
      this.record("signalFailed");
      this.close("직결 경로 복구 실패 · 다시 연결 중", "rtcFailures");
    }
  }
  async start(offer?: string) {
    try {
      const pc = this.pc;
      if (offer) await pc.setRemoteDescription({ type: "offer", sdp: offer });
      else this.bind(pc.createDataChannel("passport-v1", { ordered: true }));
      const sdp = await this.localSdp();
      if (!sdp || this.closed) return;
      await bridge.request({ kind: "signal", sid: this.sid, sdp });
      await this.activate();
    } catch (e) {
      this.record("signalFailed");
      this.close(e instanceof Error ? e.message : "직결 실패");
    }
  }
  accept(sdp: string) {
    void this.pc.setRemoteDescription({ type: "answer", sdp }).catch(() => {
      this.record("signalFailed");
      this.close();
    });
  }
  send(packet: RemoteMessage, sent?: () => void) {
    if (!this.open || this.closed) {
      this.close();
      return false;
    }
    if (!this.allowed()) {
      if (!this.established) {
        this.close();
        return false;
      }
      this.recovery.lost();
    }
    if (!this.diagnostics && packet.kind === "workspace")
      packet = { ...packet, restartIceV1: true };
    if (
      (!this.diagnostics && packet.kind === "workspace") ||
      (this.diagnostics && packet.kind === "input")
    ) {
      packet = { ...packet, timingV1: true };
      if (this.diagnostics) this.probes.input();
    }
    const bytes = encoder.encode(JSON.stringify(packet));
    const received =
      packet.kind === "reply" ? this.inputs.get(packet.seq) : undefined;
    if (received !== undefined) this.inputs.delete(packet.seq);
    // Time on the host from the final input frame through decoding, IPC,
    // admission and the return queue. No absolute times leave the machine.
    let stamp: (() => Uint8Array<ArrayBuffer>) | undefined;
    if (
      received !== undefined &&
      this.compact &&
      bytes.length <= chunk - 256 &&
      !packet.error
    ) {
      const queued = performance.now();
      stamp = () => {
        const now = performance.now();
        return encoder.encode(
          JSON.stringify({
            ...packet,
            peerMs: Math.round(now - received),
            peerQueueMs: Math.round(now - queued),
            peerBufferedKiB: Math.ceil(
              (this.channel?.bufferedAmount ?? 0) / 1024,
            ),
            peerLagMs: this.probes.delay(),
          }),
        );
      };
    }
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
      this.close("전송 대기 한도 초과", "queueCloses");
      return false;
    }
    this.queued += reserved;
    const enqueue = (value: Uint8Array<ArrayBuffer>) => {
      if (this.closed) return;
      this.queued -= reserved;
      for (const part of frames(value, this.compact)) {
        this.outgoing.push({ part, sent, stamp });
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
      if (!this.allowed()) {
        if (this.established) this.recovery.lost();
        return;
      }
      while (this.outgoing.length && dc.bufferedAmount < 512 * 1024) {
        const { part, sent, stamp } = this.outgoing.shift()!;
        this.queued -= part.length;
        const payload = stamp?.() ?? part;
        dc.send(payload);
        sent?.();
        this.diagnostics?.traffic("sentKiB", payload.byteLength);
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
      this.record("sendFailed");
      this.close();
    }
  }
  close(
    reason = "직결 종료",
    trigger?: DisconnectTrigger,
    detail?: EventDetail,
  ) {
    if (this.closed) return;
    // Sample before pc.close() changes the observed state to "closed".
    trigger ??=
      this.pc.connectionState === "disconnected"
        ? "rtcDisconnects"
        : this.pc.connectionState === "failed"
          ? "rtcFailures"
          : "otherCloses";
    const receiveGap = Date.now() - this.last;
    this.record(trigger, detail);
    this.closed = true;
    this.recovery.stop();
    this.readGate?.release();
    this.readGate = undefined;
    clearInterval(this.timer);
    this.probes.close();
    this.inputs.clear();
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
    this.pc.oniceconnectionstatechange = null;
    const ice = this.pc.sctp?.transport.iceTransport;
    if (ice) ice.onselectedcandidatepairchange = null;
    this.pc.close();
    void bridge.request({ kind: "closed", sid: this.sid }).catch(() => {});
    this.ended(reason, trigger, receiveGap);
  }
}
