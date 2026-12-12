// Signaling is supplied out of band by the two-device test. This channel
// accepts one ordered stream. ICE may learn a peer-reflexive address during
// direct checks even though both endpoints offered only host candidates.
export function directLink(onPacket, onClose) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  let channel;
  let closed = false;
  let verified,
    ice,
    revision = 0;
  const direct = (type) => type === "host" || type === "prflx";
  function pair() {
    if (pc.connectionState !== "connected") return;
    const selected = ice?.getSelectedCandidatePair();
    if (selected?.local.type && selected.remote.type) {
      if (!direct(selected.local.type) || !direct(selected.remote.type)) return;
      return {
        local: selected.local.type,
        remote: selected.remote.type,
        protocol: selected.local.protocol,
      };
    }
    return verified;
  }
  async function refreshPair() {
    verified = undefined;
    const current = ++revision;
    const stats = await pc.getStats();
    const transport = [...stats.values()].find(
      (r) => r.type === "transport" && r.selectedCandidatePairId,
    );
    const selected = stats.get(transport?.selectedCandidatePairId);
    const local = stats.get(selected?.localCandidateId),
      remote = stats.get(selected?.remoteCandidateId);
    if (
      current === revision &&
      selected?.state === "succeeded" &&
      direct(local?.candidateType) &&
      direct(remote?.candidateType)
    ) {
      verified = {
        local: local.candidateType,
        remote: remote.candidateType,
        protocol: local.protocol,
      };
    }
  }
  function close() {
    if (closed) return;
    closed = true;
    channel?.close();
    pc.close();
    onClose();
  }
  function bind(dc) {
    if (channel || dc.label !== "passport-lan-test" || !dc.ordered)
      return close();
    channel = dc;
    dc.onclose = close;
    dc.onerror = close;
    dc.onmessage = ({ data }) => {
      if (!pair() || typeof data !== "string" || data.length > 65536)
        return close();
      try {
        onPacket(JSON.parse(data));
      } catch {
        close();
      }
    };
  }
  pc.ondatachannel = ({ channel: dc }) => bind(dc);
  pc.onconnectionstatechange = () => {
    if (["failed", "disconnected", "closed"].includes(pc.connectionState))
      close();
    if (pc.connectionState === "connected") {
      ice = pc.sctp.transport.iceTransport;
      ice.onselectedcandidatepairchange = () => {
        void refreshPair().catch(close);
      };
      void refreshPair().catch(close);
    }
  };
  async function describe() {
    await pc.setLocalDescription();
    if (pc.iceGatheringState !== "complete") {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("ICE gathering timed out")),
          10000,
        );
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") {
            clearTimeout(timer);
            resolve();
          }
        };
      });
    }
    return pc.localDescription.toJSON();
  }
  return {
    close,
    pair,
    async diagnose() {
      const reports = [...(await pc.getStats()).values()];
      return {
        ice: pc.iceConnectionState,
        connection: pc.connectionState,
        channel: channel?.readyState,
        chosen: pair(),
        candidates: reports
          .filter((s) => s.type.endsWith("-candidate"))
          .map((s) => ({
            side: s.type,
            type: s.candidateType,
            protocol: s.protocol,
            addressType: s.address?.endsWith(".local")
              ? "mdns"
              : s.address?.includes(":")
                ? "IPv6"
                : s.address
                  ? "IPv4"
                  : "hidden",
          })),
        checks: reports
          .filter((s) => s.type === "candidate-pair")
          .map((s) => [s.state, s.nominated]),
      };
    },
    async offer() {
      bind(pc.createDataChannel("passport-lan-test"));
      return describe();
    },
    async answer(offer) {
      await pc.setRemoteDescription(offer);
      return describe();
    },
    accept(answer) {
      return pc.setRemoteDescription(answer);
    },
    ready() {
      return !closed && channel?.readyState === "open" && !!pair();
    },
    send(packet) {
      if (!this.ready()) return false;
      const text = JSON.stringify(packet);
      if (
        new TextEncoder().encode(text).length > 65536 ||
        channel.bufferedAmount > 512 * 1024
      ) {
        close(); // A slow viewer can reattach from a fresh screen.
        return false;
      }
      channel.send(text);
      return true;
    },
    async stats() {
      const reports = [...(await pc.getStats()).values()];
      const transport = reports.find(
        (r) => r.type === "transport" && r.selectedCandidatePairId,
      );
      const selected = reports.find(
        (r) => r.id === transport?.selectedCandidatePairId,
      );
      return {
        ...pair(),
        sent: selected?.bytesSent,
        received: selected?.bytesReceived,
      };
    },
  };
}
