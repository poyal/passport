import {
  createHash,
  createPublicKey,
  randomBytes,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import type { TLSSocket } from "node:tls";
export const random = () => randomBytes(32).toString("base64url");
export const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("base64url");
export const validId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[\w-]{43}$/.test(value) &&
  Buffer.from(value, "base64url").toString("base64url") === value;
export const validName = (value: unknown): value is string =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.length <= 48 &&
  !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value);
export type Address = {
  host: string;
  port: number;
  group: string;
  pin: string;
  stun?: string;
};
export function invitation(address: Address, key: string) {
  return (
    "passport1." +
    Buffer.from(
      JSON.stringify([
        address.host,
        address.port,
        address.group,
        address.pin,
        key,
        address.stun || "",
      ]),
    ).toString("base64url")
  );
}
export function readInvitation(text: string) {
  const fail = () => {
    throw new Error("등록키 형식을 확인해 주세요.");
  };
  if (text.length > 1024 || !/^passport1\.[\w-]+$/.test(text)) return fail();
  let fields;
  try {
    fields = JSON.parse(Buffer.from(text.slice(10), "base64url").toString());
  } catch {
    return fail();
  }
  if (!Array.isArray(fields) || fields.length !== 6) return fail();
  const [host, port, group, pin, key, stun] = fields;
  if (
    typeof stun !== "string" ||
    (stun && !/^stun:[\w.-]{1,253}:\d{1,5}$/.test(stun))
  )
    return fail();
  if (
    typeof host !== "string" ||
    !/^[-\w.:]{1,253}$/.test(host) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    ![group, pin, key].every(validId)
  )
    return fail();
  return {
    address: { host, port, group, pin, stun } as Address,
    key: key as string,
  };
}
export function generateDevice() {
  const pair = generateKeyPairSync("ed25519");
  return {
    id: pair.publicKey
      .export({ type: "spki", format: "der" })
      .subarray(-32)
      .toString("base64url"),
    secret: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}
export function signature(secret: string | KeyObject, ...fields: unknown[]) {
  return sign(
    null,
    Buffer.from(JSON.stringify(["Passport-v1", ...fields])),
    secret,
  ).toString("base64url");
}
export function check(id: string, sig: string, ...fields: unknown[]) {
  if (!validId(id) || typeof sig !== "string" || !/^[\w-]{86}$/.test(sig))
    return false;
  try {
    const key = createPublicKey({
      key: Buffer.concat([
        Buffer.from("302a300506032b6570032100", "hex"),
        Buffer.from(id, "base64url"),
      ]),
      format: "der",
      type: "spki",
    });
    return verify(
      null,
      Buffer.from(JSON.stringify(["Passport-v1", ...fields])),
      key,
      Buffer.from(sig, "base64url"),
    );
  } catch {
    return false;
  }
}
export type Entry = {
  by: string;
  id: string;
  name: string;
  remove: boolean;
  sig: string;
};
export type Member = { id: string; name: string };
export const head = (group: string, log: Entry[]) => log.at(-1)?.sig ?? group;
export function endorse(
  group: string,
  log: Entry[],
  by: string,
  secret: string,
  who: Member,
  remove = false,
): Entry {
  const { id, name } = who;
  return {
    by,
    id,
    name,
    remove,
    sig: signature(
      secret,
      "member",
      group,
      head(group, log),
      by,
      id,
      name,
      remove,
    ),
  };
}
export function roster(group: string, log: Entry[], previous: Entry[] = []) {
  const members = new Map<string, Member>(),
    used = new Set<string>();
  const fail = () => {
    throw new Error("그룹 서명 또는 등록 이력이 일치하지 않습니다.");
  };
  if (!Array.isArray(log) || log.length > 1024 || log.length < previous.length)
    return fail();
  let last = group;
  for (const [index, { by, id, name, remove, sig }] of log.entries()) {
    if (
      !validId(id) ||
      !validName(name) ||
      typeof remove !== "boolean" ||
      (index === 0 ? by !== id || remove : !members.has(by)) ||
      (remove
        ? members.get(id)?.name !== name || members.size === 1
        : used.has(id)) ||
      (previous[index] && previous[index].sig !== sig) ||
      !check(by, sig, "member", group, last, by, id, name, remove)
    )
      return fail();
    if (remove) members.delete(id);
    else {
      used.add(id);
      members.set(id, { id, name });
    }
    last = sig;
  }
  return members;
}
export type Signal = {
  from: string;
  to: string;
  sid: string;
  type: "offer" | "answer" | "close";
  sdp: string;
  sig: string;
  nonce: string;
};
export const evidence = (group: string, s: Omit<Signal, "sig">) => [
  "rtc",
  group,
  s.from,
  s.to,
  s.sid,
  s.type,
  s.nonce,
  s.sdp,
];
export function validSignal(group: string, s: Signal) {
  return (
    s &&
    validId(s.to) &&
    validId(s.sid) &&
    validId(s.nonce) &&
    (s.type === "close"
      ? s.sdp === ""
      : (s.type === "offer" || s.type === "answer") &&
        typeof s.sdp === "string" &&
        s.sdp.length <= 49152 &&
        !/ typ relay\b/i.test(s.sdp) &&
        /^m=application /m.test(s.sdp) &&
        !/^m=(?!application )/m.test(s.sdp)) &&
    check(s.from, s.sig, ...evidence(group, s))
  );
}
export function send(socket: TLSSocket, packet: unknown) {
  if (socket.destroyed || socket.writableLength > 1024 * 1024) {
    socket.destroy();
    return;
  }
  socket.write(JSON.stringify(packet) + "\n");
}
export function readLines(socket: TLSSocket, receive: (msg: any) => void) {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("data", (part: string) => {
    try {
      buffer += part;
      for (let n = buffer.indexOf("\n"); n >= 0; n = buffer.indexOf("\n")) {
        if (n > 512 * 1024) throw Error();
        const msg = JSON.parse(buffer.slice(0, n));
        buffer = buffer.slice(n + 1);
        if (!msg || typeof msg.kind !== "string") throw Error();
        receive(msg);
        if (socket.destroyed) return;
      }
      if (buffer.length > 512 * 1024) throw Error();
    } catch {
      socket.destroy();
    }
  });
}
