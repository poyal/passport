// Raw-mode program with no command execution. Only this PTY is shared.
import fs from "node:fs";
import { randomUUID } from "node:crypto";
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
process.stdin.on("data", (chunk) => {
  fs.appendFileSync(raw, chunk);
  total += chunk.length;
  if (total === Buffer.byteLength("작성 중")) write("작성 중");
  write(`\x1b7\x1b[3;1H\x1b[2Kbytes=${total}\x1b8`);
});
setInterval(() => write(`\x1b7\x1b[2;1H\x1b[2Ktick=${++count}\x1b8`), 150);
