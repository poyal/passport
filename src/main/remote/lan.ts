import { createSocket, type RemoteInfo } from "node:dgram";
import { isIPv4 } from "node:net";
import { isLanAddress } from "../../shared/remote";

// Only consider IPv4 reflexive addresses already gathered by WebRTC. A
// matching address is a routing hint, never a device identity or permission.
function reflexive(sdp: string) {
  const ips = new Set<string>();
  for (const line of sdp.split("\n")) {
    const m = /^a=candidate:\S+ 1 udp \d+ ([\d.]+) \d+ typ srflx\b/i.exec(line);
    if (!m || !isIPv4(m[1]) || isLanAddress(m[1])) continue;
    const [a, b] = m[1].split(".").map(Number);
    if (
      a === 0 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254)
    )
      continue;
    ips.add(m[1]);
  }
  return ips;
}

export function lanAnswer(offer: string, answer: string, address: string) {
  const peers = reflexive(offer);
  if ([...reflexive(answer)].some((ip) => peers.has(ip))) return answer;
  // Suppress the additional local address before the answer is signed.
  // ICE can also select it as the default connection address.
  return answer
    .split("\n")
    .filter((line) => {
      if (!line.startsWith("a=candidate:")) return true;
      return line.split(/\s+/)[4] !== address;
    })
    .map((line) => {
      if (line.trimEnd() === "c=IN IP4 " + address)
        return line.replace(address, "0.0.0.0");
      return line.replace(
        " raddr " + address + " rport ",
        " raddr 0.0.0.0 rport ",
      );
    })
    .join("\n");
}

// RFC 8489 IPv4 Binding. This responder is transient, bound to the address
// of the authenticated guide connection and answers this machine only.
export function bindingReply(
  address: string,
  peer: Pick<RemoteInfo, "address" | "port">,
  request: Buffer,
) {
  if (
    peer.address !== address ||
    peer.port < 1024 ||
    request.length < 20 ||
    request.length > 512 ||
    request.length % 4 ||
    request.readUInt16BE(0) !== 1 ||
    request.readUInt16BE(2) !== request.length - 20 ||
    request.readUInt32BE(4) !== 0x2112a442
  )
    return;
  for (let i = 20; i < request.length;) {
    if (request.readUInt16BE(i) < 0x8000) return;
    i += 4 + Math.ceil(request.readUInt16BE(i + 2) / 4) * 4;
    if (i > request.length) return;
  }
  const reply = Buffer.alloc(32);
  reply.writeUInt16BE(0x0101);
  reply.writeUInt16BE(12, 2);
  request.copy(reply, 4, 4, 20);
  reply.writeUInt16BE(0x0020, 20);
  reply.writeUInt16BE(8, 22);
  reply[25] = 1;
  reply.writeUInt16BE(peer.port ^ 0x2112, 26);
  address
    .split(".")
    .forEach((v, i) => (reply[28 + i] = Number(v) ^ request[4 + i]));
  return reply;
}

export type LocalBinding = {
  url: string;
  close: () => void;
  answer: (sdp: string) => string;
};

export async function localBinding(address: string | undefined, offer: string) {
  if (!address || !isLanAddress(address) || !reflexive(offer).size) return;
  return new Promise<LocalBinding | undefined>((resolve) => {
    const socket = createSocket("udp4");
    let closed = false,
      remaining = 8;
    let timeout = setTimeout(close, 350);
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(timeout);
      resolve(undefined);
      try {
        socket.close();
      } catch {
        /* The OS could not bind this interface. */
      }
    }
    socket.unref();
    socket.on("error", close);
    socket.on("message", (packet, peer) => {
      if (closed || remaining === 0) return;
      const reply = bindingReply(address, peer, packet);
      if (!reply) return;
      remaining--;
      socket.send(reply, peer.port, address, () => {});
    });
    try {
      socket.bind({ port: 0, address, exclusive: true }, () => {
        if (closed) return;
        clearTimeout(timeout);
        timeout = setTimeout(close, 6500);
        resolve({
          url: "stun:" + address + ":" + socket.address().port,
          close,
          answer: (sdp) => lanAnswer(offer, sdp, address),
        });
      });
    } catch {
      close();
    }
  });
}
