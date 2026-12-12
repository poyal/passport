import { isLanAddress, type RemoteMessage } from "../../shared/remote";
const bridge = window.remotePassport;
const direct = (type?: string) =>
  type === "host" || type === "prflx" || type === "srflx";
const limit = 12 * 1024 * 1024,
  chunk = 16 * 1024;
const encoder = new TextEncoder();
export class Link {
  private pc: RTCPeerConnection;
  private channel?: RTCDataChannel;
  private closed = false;
  private open = false;
  private peerReady = false;
  private outgoing: Uint8Array[] = [];
  private queued = 0;
  private incoming?: Uint8Array;
  private offset = 0;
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
      const rtt = Math.round((pair.currentRoundTripTime ?? 0) * 1000);
      const address =
        remote.address ??
        pc.sctp?.transport.iceTransport.getSelectedCandidatePair()?.remote
          .address;
      this.stats?.(
        [
          ...(isLanAddress(address) ? ["내부망"] : []),
          local.protocol?.toUpperCase(),
          local.candidateType + " ↔ " + remote.candidateType,
          rtt + " ms",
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
        if (!this.incoming) {
          if (e.data.byteLength !== 4) throw Error();
          const size = new DataView(e.data).getUint32(0);
          if (!size || size > limit) throw Error();
          this.incoming = new Uint8Array(size);
          this.offset = 0;
          return;
        }
        this.incoming.set(new Uint8Array(e.data), this.offset);
        this.offset += e.data.byteLength;
        if (this.offset === this.incoming.length) {
          const packet = JSON.parse(new TextDecoder().decode(this.incoming));
          this.incoming = undefined;
          if (packet.kind !== "keepalive") this.receive(packet);
        }
      } catch {
        this.close("전송 형식 오류");
      }
    };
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
          this.channel.send(new Uint8Array([1]));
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
  send(packet: RemoteMessage) {
    if (!this.open || !this.allowed()) {
      this.close();
      return false;
    }
    const bytes = encoder.encode(JSON.stringify(packet));
    if (bytes.length + this.queued > limit) {
      this.close("전송 대기 한도 초과");
      return false;
    }
    const prefix = new Uint8Array(4);
    new DataView(prefix.buffer).setUint32(0, bytes.length);
    this.queued += bytes.length + 4;
    this.outgoing.push(prefix);
    for (let i = 0; i < bytes.length; i += chunk)
      this.outgoing.push(bytes.subarray(i, i + chunk));
    this.flush();
    return !this.closed;
  }
  private flush() {
    const dc = this.channel;
    if (!dc || this.closed) return;
    try {
      while (this.outgoing.length && dc.bufferedAmount < 512 * 1024) {
        if (!this.allowed()) return this.close();
        const part = this.outgoing.shift()!;
        this.queued -= part.length;
        dc.send(part as Uint8Array<ArrayBuffer>);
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
    this.incoming = undefined;
    this.channel?.close();
    this.pc.close();
    void bridge.request({ kind: "closed", sid: this.sid }).catch(() => {});
    this.ended(reason);
  }
}
