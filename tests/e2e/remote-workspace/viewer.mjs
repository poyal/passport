import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import {
  configureTerminalUnicode,
  unicodeVersion,
} from "../../../src/renderer/terminal-unicode";
import { directLink } from "./link.mjs";

const term = new Terminal({
  allowProposedApi: true,
  scrollback: 500,
  disableStdin: true,
});
configureTerminalUnicode(term);
term.open(document.querySelector("main"));
const status = document.querySelector("#status");
let lease = null;
let screen = false;
let sample;
function written() {
  if (sample?.start === undefined) return;
  const buffer = term.buffer.active;
  if (
    buffer.getLine(buffer.viewportY + 2)?.translateToString(true) ===
    "bytes=" + sample.bytes
  ) {
    sample.end = performance.now();
    sample.finish(sample.end - sample.start);
  }
}
const link = directLink(
  (packet) => {
    if (packet.type === "screen") {
      term.resize(packet.cols, packet.rows);
      term.unicode.activeVersion = unicodeVersion(packet.unicode);
      term.write(packet.data, () => {
        screen = true;
      });
      status.textContent = "직결 · 조회 중";
    } else if (packet.type === "output") term.write(packet.data, written);
    else if (packet.type === "size") term.resize(packet.cols, packet.rows);
    else if (packet.type === "control") {
      lease = packet.lease;
      term.options.disableStdin = !lease;
      status.textContent = lease ? "직결 · 조작 중" : "직결 · 조회 중";
      if (lease) term.focus();
    }
  },
  () => {
    lease = null;
    term.options.disableStdin = true;
    status.textContent = "연결 종료";
  },
);
term.onData((data) => {
  if (sample && sample.start === undefined) sample.start = performance.now();
  if (lease && !link.send({ type: "input", lease, data })) link.close();
});
window.addEventListener("pagehide", () => link.close(), { once: true });
window.trialViewer = {
  link,
  term,
  get lease() {
    return lease;
  },
  get screen() {
    return screen;
  },
  measure(bytes) {
    let finish;
    const result = new Promise((resolve) => {
      finish = resolve;
    });
    sample = { bytes, finish, result };
  },
  async measured() {
    if (!sample) throw new Error("No input latency sample");
    let timer;
    try {
      return await Promise.race([
        sample.result,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("No matching PTY echo")),
            6000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      sample = undefined;
    }
  },
  line(row) {
    return term.buffer.active
      .getLine(term.buffer.active.viewportY + row)
      ?.translateToString(true);
  },
};
