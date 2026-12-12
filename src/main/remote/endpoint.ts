import { connect } from "node:tls";
import { isIP } from "node:net";
import {
  hash,
  random,
  readInvitation,
  readLines,
  send,
  validId,
  type Address,
} from "./protocol";

export function enrollment(text: string): {
  address: Address;
  key: string;
  kind: "create" | "link" | undefined;
} {
  const kind = text.startsWith("passport-create1.")
    ? "create"
    : text.startsWith("passport-link1.")
      ? "link"
      : undefined;
  if (!kind) return { ...readInvitation(text), kind };
  try {
    if (text.length > 1024 || !/^passport-(create|link)1\.[\w-]+$/.test(text))
      throw Error();
    const fields = JSON.parse(
      Buffer.from(text.split(".")[1], "base64url").toString("utf8"),
    );
    if (!Array.isArray(fields) || fields.length !== 5) throw Error();
    const [host, port, pin, key, stun] = fields;
    // The stable account ID isn't part of the ticket. The creator picks
    // a new one. A joining client learns it on the pinned TLS connection.
    const data = readInvitation(
      "passport1." +
        Buffer.from(
          JSON.stringify([host, port, random(), pin, key, stun]),
        ).toString("base64url"),
    );
    return { ...data, kind };
  } catch {
    throw Error("개설키 또는 연결키 형식을 확인하세요.");
  }
}
export function linkKey(a: Address, token: string) {
  return (
    "passport-link1." +
    Buffer.from(
      JSON.stringify([a.host, a.port, a.pin, token, a.stun || ""]),
    ).toString("base64url")
  );
}
export function displayEndpoint(a: Address) {
  return (
    "tls://" + (isIP(a.host) === 6 ? "[" + a.host + "]" : a.host) + ":" + a.port
  );
}
export function parseEndpoint(value: string, a: Address): Address {
  const input = value.trim();
  const m =
    /^(?:(?:tls|https):\/\/)?(\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?\/?$/i.exec(
      input,
    );
  const host = m?.[1].replace(/^\[|\]$/g, "") ?? "",
    port = Number(m?.[2] ?? a.port);
  if (
    !m ||
    host.length > 253 ||
    !(port >= 1 && port <= 65535) ||
    (!isIP(host) &&
      (/^[0-9.]+$/.test(host) ||
        host
          .split(".")
          .some((s) => !/^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/i.test(s))))
  )
    throw Error(
      "서버 주소와 포트를 확인하세요. 경로나 로그인 정보는 입력하지 마세요.",
    );
  const stun =
    a.stun === "stun:" + a.host + ":" + a.port
      ? "stun:" + host + ":" + port
      : a.stun;
  return { ...a, host, port, stun };
}
// No authentication data is sent during a probe. Check both certificate
// pin and account challenge before replacing the saved endpoint.
export async function verifyEndpoint(a: Address) {
  return new Promise<void>((resolve, reject) => {
    const socket = connect({
      host: a.host,
      port: a.port,
      minVersion: "TLSv1.3",
      rejectUnauthorized: false,
    });
    const timer = setTimeout(() => fail("서버 연결 시간 초과"), 8000);
    function fail(reason: string) {
      clearTimeout(timer);
      socket.destroy();
      reject(Error(reason));
    }
    socket.once("error", () => fail("서버에 연결하지 못했습니다."));
    socket.once("close", () => fail("서버에서 계정을 확인하지 못했습니다."));
    socket.once("secureConnect", () => {
      if (hash(socket.getPeerCertificate().raw) !== a.pin)
        return fail("서버 인증서가 일치하지 않습니다.");
      let selected = false;
      readLines(socket, (msg) => {
        if (msg.kind !== "challenge" || !validId(msg.nonce))
          return fail("안내 서버 응답을 확인하세요.");
        if (msg.group !== a.group) {
          if (selected || msg.accounts !== true)
            return fail("서버에 등록한 계정이 없습니다.");
          selected = true;
          send(socket, { kind: "select", group: a.group });
          return;
        }
        clearTimeout(timer);
        resolve();
        socket.destroy();
      });
    });
  });
}
