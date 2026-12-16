// Raw-mode program with no command execution. Only this PTY is shared.
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { createConnection } from "node:net";
import path from "node:path";
const dir = process.argv[2];
const identity = randomUUID();
const raw = path.join(dir, "received");
fs.writeFileSync(raw, "");
fs.writeFileSync(
  path.join(dir, "identity"),
  JSON.stringify({ identity, pid: process.pid }),
);
let count = 0;
let transcript = false;
let total = 0;
const write = (text) => process.stdout.write(text);
process.stdin.setRawMode(true);
if (process.argv.includes("--history")) {
  const dense = process.argv.includes("--dense");
  const suffix = dense
    ? Array.from(
        { length: 16 },
        (_, i) => "\x1b[38;2;" + (101 + i) + ";120;200m한",
      ).join("") + "\x1b[0m"
    : "한글";
  write("\x1b[2J\x1b[H\x1b[3J");
  write(
    Array.from(
      { length: dense ? 9900 : 2400 },
      (_, i) =>
        "ORBIT-HISTORY-" + String(i).padStart(4, "0") + " " + suffix + "\r\n",
    ).join(""),
  );
  write("\r\n".repeat(process.stdout.rows || 60));
} else {
  write("\x1b[?1049h");
}
write("\x1b[?2004h\x1b[2J\x1b[H" + identity + "\x1b[4;1H");
// Exercise the host's normal activity channel in the disposable selection
// fixture, without installing an agent or contacting a model provider.
if (process.argv.includes("--agent")) {
  let source;
  const notify = (event) => {
    const socket = createConnection(process.env.PASSPORT_ENDPOINT);
    socket.on("connect", () =>
      socket.end(
        JSON.stringify({
          token: process.env.PASSPORT_TOKEN,
          generation: process.env.PASSPORT_GENERATION,
          source,
          event,
          run: identity,
        }) + "\n",
      ),
    );
    socket.resume();
  };
  process.stdin.on("data", (chunk) => {
    const key = chunk.toString();
    if (key === "h") {
      transcript = true;
      const lines = Array.from(
        { length: 220 },
        (_, i) =>
          "Orbit-" + String(i + 1).padStart(3, "0") + " \x1b[32m한글\x1b[0m",
      );
      write(
        "\x1b[2J\x1b[H" +
          lines.join("\r\n") +
          "\r\n> 하단 입력 \r\n\r\nSTATUS READY\x1b[2F\x1b[12G",
      );
    }
    if (key === "a")
      write("\x1b[?1049h\x1b[2J\x1b[HONLY ALTERNATE\x1b[999;1HALT END");
    if (key === "n") write("\x1b[?1049l");
    if (key === "m") write("\x1b[?1000h");
    if (key === "u") write("\x1b[?1000l");
    if (key === "p") write("\x1b7\x1b[999;1H\x1b[2Kping " + ++count + "\x1b8");
    if (key === "r")
      setTimeout(() => {
        write(
          "\x1b[999;1H\r\n\x1b[3F\x1b[JOrbit-221 한글\r\n> 하단 입력 \r\n\r\nSTATUS READY\x1b[2F\x1b[12G",
        );
      }, 800);
    if (key === "z") write("\x1b[3J\x1b[2J\x1b[HCLEARED\x1b[999;1HEND");
    if (key === "c" || key === "d") {
      source = key === "c" ? "claude" : "codex";
      notify("run-start");
    } else if (key === "x") notify("run-end");
    else if (key === "f")
      write("\x1b[999;1H\x1b[2KSTATUS READY\x1b[2F> 하단 입력 ");
    else if (key === "t") write("\x1b[5;1H\x1b[J");
  });
}
process.stdin.on("data", (chunk) => {
  fs.appendFileSync(raw, chunk);
  total += chunk.length;
  if (total === Buffer.byteLength("작성 중")) write("작성 중");
  if (!transcript) write(`\x1b7\x1b[3;1H\x1b[2Kbytes=${total}\x1b8`);
});
setInterval(() => {
  if (!transcript) write(`\x1b7\x1b[2;1H\x1b[2Ktick=${++count}\x1b8`);
}, 150);
