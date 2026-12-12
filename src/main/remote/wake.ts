import { createHash } from "node:crypto";
import { createSocket } from "node:dgram";
import { isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import type { WakeTarget } from "../../shared/remote";

export function normalizeMac(input: unknown) {
  if (
    typeof input === "string" &&
    /^[\da-f]{2}([:-]?)[\da-f]{2}(?:\1[\da-f]{2}){4}$/i.test(input)
  ) {
    const raw = Buffer.from(input.replace(/[:-]/g, ""), "hex");
    if ((raw[0] & 1) === 0 && raw.some((b) => b !== 0))
      return raw.toString("hex").match(/../g)!.join(":");
  }
  throw Error("깨울 기기의 올바른 MAC 주소를 입력하세요.");
}

export function wakeNetworks(interfaces = networkInterfaces()) {
  return Object.entries(interfaces).flatMap(([name, items]) =>
    (items ?? []).flatMap((n) => {
      if (
        n.family !== "IPv4" ||
        n.internal ||
        !isIPv4(n.address) ||
        !isIPv4(n.netmask)
      )
        return [];
      const ip = n.address.split(".").map(Number);
      const mask = n.netmask.split(".").map(Number);
      const bits = mask.map((b) => b.toString(2).padStart(8, "0")).join("");
      const prefix = bits.indexOf("0");
      const minPrefix =
        ip[0] === 10
          ? 8
          : ip[0] === 172 && ip[1] >= 16 && ip[1] <= 31
            ? 12
            : ip[0] === 192 && ip[1] === 168
              ? 16
              : 32;
      if (prefix < minPrefix || prefix > 30 || !/^1+0+$/.test(bits)) return [];
      const subnet = ip.map((b, i) => b & mask[i]).join(".") + "/" + prefix;
      const broadcast = ip.map((b, i) => b | (255 - mask[i])).join(".");
      const id = createHash("sha256")
        .update(JSON.stringify([name, n.mac, subnet]))
        .digest("hex");
      return [
        { id, name: `${name} · ${subnet}`, address: n.address, broadcast },
      ];
    }),
  );
}

export function magicPacket(mac: string) {
  const bytes = Buffer.from(normalizeMac(mac).replaceAll(":", ""), "hex");
  return Buffer.concat([Buffer.alloc(6, 255), ...Array(16).fill(bytes)]);
}

// The renderer can only select a saved peer. Never use a remote-provided
// address, port or payload, and re-check the local network before each send.
export function sendWake(target: WakeTarget) {
  const network = wakeNetworks().find((n) => n.id === target.network);
  if (!network)
    throw Error("저장한 LAN에 연결하거나 깨우기 네트워크를 다시 선택하세요.");
  const packet = magicPacket(target.mac);
  return new Promise<void>((resolve, reject) => {
    const socket = createSocket("udp4");
    let closed = false;
    const finish = (err?: Error | null) => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      socket.close();
      if (err)
        reject(
          Error("깨우기 신호를 보내지 못했습니다. LAN 연결을 확인하세요."),
        );
      else resolve();
    };
    const timer = setTimeout(() => finish(Error()), 3000);
    socket.on("error", finish);
    socket.bind(0, network.address, () => {
      if (closed) return;
      try {
        socket.setBroadcast(true);
        socket.setTTL(1);
        socket.send(packet, 9, network.broadcast, finish);
      } catch {
        finish(Error());
      }
    });
  });
}
