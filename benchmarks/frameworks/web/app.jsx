import { probeSchedule } from "../schedule.mjs";
import { isNativeKoreanComposition } from "../korean-input.mjs";
import { pastePayload, pasteBytes } from "../payload.mjs";
import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Terminal } from "@xterm/xterm";
import { call } from "./bridge";
import "./style.css";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  enc = new TextEncoder();
const root = createRoot(document.getElementById("root"));
const sessions = new Map();
let seq = 0,
  pendingFailure,
  config;
const fail = new Promise((_, reject) => (pendingFailure = reject));
fail.catch(() => {});
const report = (event, values = {}) =>
  call("report", JSON.stringify({ event, ...values, at: Date.now() }));
function layout(n) {
  flushSync(() =>
    root.render(
      <main>
        <header>
          Passport · {config.stack} · {config.scenario}
        </header>
        <div
          id="grid"
          style={{
            gridTemplateColumns: n > 1 ? "repeat(4,1fr)" : "1fr",
            gridTemplateRows: n > 1 ? "repeat(4,1fr)" : "1fr",
          }}
        >
          {Array.from({ length: n }, (_, i) => (
            <div className="pane" key={i} id={"pane" + i} />
          ))}
        </div>
      </main>,
    ),
  );
}
async function open(id, kind) {
  const el = document.getElementById("pane" + id);
  const term = new Terminal({
    fontFamily: '"JetBrains Mono",monospace',
    fontSize: config.panes === 16 ? 10 : 13,
    cols: config.panes === 16 ? 48 : 80,
    rows: config.panes === 16 ? 10 : 24,
    scrollback: 10000,
    theme: { background: "#101117" },
  });
  term.open(el);
  const s = {
    id,
    kind,
    el,
    term,
    bytes: 0,
    milestones: new Map(),
    input: Promise.resolve(),
    tail: "",
    listeners: new Set(),
    closed: false,
  };
  sessions.set(id, s);
  await call("open", id, kind);
  term.onData((text) => {
    s.input = s.input.then(async () => {
      for (let start = 0; start < text.length;) {
        let end = Math.min(start + 8192, text.length);
        if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
        await call("write", id, text.slice(start, end));
        start = end;
      }
    });
    s.input.catch(pendingFailure);
  });
  void (async () => {
    const decoder = new TextDecoder();
    while (!s.closed) {
      const str = await call("read", id);
      if (s.closed) return;
      if (!str) throw Error("unexpected EOF on " + id);
      const raw = Uint8Array.from(atob(str), (v) => v.charCodeAt(0));
      s.bytes += raw.length;
      const decoded = decoder.decode(raw, { stream: true });
      if (s.milestones.size) {
        const scan = s.tail.slice(-64) + decoded;
        for (const match of scan.matchAll(/\x1b\]787;(s\d+:\d+)\x07/g)) {
          const ready = s.milestones.get(match[1]);
          if (ready) {
            s.milestones.delete(match[1]);
            ready(performance.now());
          }
        }
      }
      s.tail = s.tail.slice(-8192) + decoded;
      for (const fn of Array.from(s.listeners)) fn();
      await new Promise((r) => term.write(raw, r));
    }
  })().catch((e) => {
    if (!s.closed) pendingFailure(e);
  });
  if (kind === "ssh") await seen(s, "LAB_READY");
  return s;
}
function waitFor(s, read, timeout = 30000) {
  return new Promise((resolve, reject) => {
    function check() {
      const v = read();
      if (v !== undefined) {
        cleanup();
        resolve(v);
      }
    }
    function cleanup() {
      clearTimeout(timer);
      s.listeners.delete(check);
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(Error("terminal response timed out on " + s.id));
    }, timeout);
    s.listeners.add(check);
    check();
  });
}
const seen = (s, m, timeout) =>
  waitFor(
    s,
    () => (s.tail.includes(m) ? performance.now() : undefined),
    timeout,
  );
async function close(s) {
  s.closed = true;
  await call("close", s.id);
  s.term.dispose();
  sessions.delete(s.id);
}
async function probe(s, number, row, due) {
  const marker = "p" + number + "!",
    start = performance.now();
  const received = seen(s, marker, 60000);
  const surface = s.el.querySelector(".xterm-rows");
  if (!surface) throw Error("missing rendered rows");
  const displayed = new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (surface.textContent.includes(marker)) {
        observer.disconnect();
        requestAnimationFrame(() => {
          clearTimeout(timer);
          resolve(performance.now());
        });
      }
    });
    const timer = setTimeout(() => {
      observer.disconnect();
      reject(Error("render timeout"));
    }, 60000);
    observer.observe(surface, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  const [, ipc, frame] = await Promise.all([
    call("write", s.id, "P " + marker.slice(0, -1) + " " + row + "\n"),
    received,
    displayed,
  ]);
  return [ipc - due, frame - due, start - due, start];
}
async function exact(s) {
  const tail = await (async () => {
    s.tail = "";
    const p = waitFor(s, () =>
      /WIRE_(\d+)!\r\n/.test(s.tail) ? s.tail : undefined,
    );
    await call("write", s.id, "COUNT\n");
    return p;
  })();
  const m = /WIRE_(\d+)!\r\n/.exec(tail);
  if (s.bytes !== Number(m[1]) + enc.encode(m[0]).length)
    throw Error("output byte count mismatch on " + s.id);
}
async function output(group, total, rate, stage) {
  const tag = "s" + stage,
    received = group.map((s) =>
      seen(
        s,
        "END_" + tag + "_" + total,
        Math.max(180000, rate ? (1000 * total) / rate + 90000 : 1800000),
      ),
    );
  const t = performance.now(),
    schedule = probeSchedule(total, rate);
  const probes = schedule.map((at, i) => {
    const s = group[i % group.length],
      number = ++seq,
      row = 1 + (Math.floor(i / group.length) % 4);
    const ready = rate
      ? sleep(Math.max(0, t + at - performance.now())).then(() => t + at)
      : new Promise((resolve) => s.milestones.set(tag + ":" + i, resolve));
    return ready.then((due) => probe(s, number, row, due));
  });
  const send = Promise.all(
    group.map((s) =>
      call("write", s.id, "F " + total + " " + rate + " " + tag + "\n"),
    ),
  );
  const [end, samples] = await Promise.all([
    Promise.all([send, ...received]).then(() => {
      if (group.some((s) => s.milestones.size))
        throw Error("missing output milestones");
      return performance.now();
    }),
    Promise.all(probes),
  ]);
  for (const s of group) {
    await new Promise((r) => s.term.write("", r));
    const endMarker = "END_" + tag + "_" + total;
    const until = performance.now() + 5000;
    while (!s.el.querySelector(".xterm-rows").textContent.includes(endMarker)) {
      if (performance.now() > until)
        throw Error("missing final displayed marker on " + s.id);
      await new Promise(requestAnimationFrame);
    }
    await exact(s);
  }
  await report("output", {
    stage,
    total,
    panes: group.length,
    rate,
    elapsedMs: end - t,
    samples,
    probeCount: schedule.length,
    probeBasis: rate ? "milliseconds" : "payload bytes",
    lateDispatches: samples.filter((x) => x[3] >= end).length,
    visible: document.visibilityState,
    wireVerified: true,
  });
}
async function resizeConnection(id) {
  const test = await open(id, "interactive");
  await seen(test, "LAB_READY");
  await call("resize", id, 73, 19);
  test.term.resize(73, 19);
  await seen(test, "SIZE_73x19!");
  await close(test);
}
async function correctness(s) {
  const data = pastePayload(),
    count = pasteBytes,
    digest = config.pasteSha256;
  await call("write", s.id, "HASH " + count + "\n");
  s.term.paste(data);
  await s.input;
  await seen(s, "HASH_" + digest);
  await exact(s);
  await report("paste", { bytes: count, sha256: digest });
}
async function main() {
  for (let i = 0; i < 200; i++) {
    try {
      config = JSON.parse(await call("config"));
      break;
    } catch {
      await sleep(20);
    }
  }
  if (!config) throw Error("missing native bridge");
  layout(config.panes);
  await document.fonts.load('13px "JetBrains Mono"');
  const rect = document.querySelector("#grid").getBoundingClientRect();
  if (
    rect.width !== 1200 ||
    rect.height !== 640 ||
    rect.right > innerWidth + 1 ||
    rect.bottom > innerHeight + 1
  )
    throw Error("terminal comparison geometry differs");
  await report("window", {
    gridWidth: rect.width,
    gridHeight: rect.height,
    width: innerWidth,
    height: innerHeight,
    visible: document.visibilityState,
    userAgent: navigator.userAgent,
  });
  if (document.visibilityState !== "visible") throw Error("window is hidden");
  if (config.scenario === "idle") {
    await sleep(10000);
    return;
  }
  if (["startup", "ime", "local-idle"].includes(config.scenario)) {
    const s = await open(0, "local");
    await call("resize", 0, 80, 24);
    // The echoed command never contains the complete response marker.
    const command = config.windows
      ? "echo LOCAL^_READY\r"
      : "printf 'LOCAL%sREADY\\n' _\r";
    const response = "LOCAL_READY";
    await call("write", 0, command);
    await seen(s, response);
    await report("shell-ready");
    if (config.scenario === "local-idle") await sleep(10000);
    if (config.scenario === "ime") {
      document.querySelector("header").textContent =
        "한글 입력기로 ‘확인한글자’를 입력하고 마지막 글자를 지운 뒤 🙂를 붙여넣어 주세요.";
      let composed = false,
        deleted = false;
      const observeComposition = (event) => {
        if (isNativeKoreanComposition(event)) composed = true;
      };
      for (const name of ["compositionupdate", "compositionend", "beforeinput"])
        s.el.addEventListener(name, observeComposition, true);
      s.el.addEventListener("keydown", (e) => {
        if (e.isTrusted && e.key === "Backspace") deleted = true;
      });
      s.term.focus();
      await report("ime-ready");
      const limit = performance.now() + 300000;
      while (
        !s.el.querySelector(".xterm-rows").textContent.includes("확인한글🙂")
      ) {
        if (performance.now() > limit) throw Error("IME input pending");
        await sleep(100);
      }
      if (!composed || !deleted)
        throw Error("native Korean composition or deletion was not observed");
      await report("ime-text-observed", { composed, deleted });
    }
    return;
  }
  if (["check", "smoke"].includes(config.scenario)) await resizeConnection(0);
  const group = await Promise.all(
    Array.from({ length: config.panes }, (_, i) => open(i, "ssh")),
  );
  if (config.scenario === "check") {
    await correctness(group[0]);
    await output(group, 102400, 102400, 1);
    return;
  }
  if (config.scenario === "burst") {
    for (const [i, mib] of [16, 64, 256, 1024].entries())
      await output(group, mib * 2 ** 20, 0, i);
    return;
  }
  if (config.scenario === "smoke") {
    await correctness(group[0]);
    await output(group, 102400, 102400, 1);
    await output(group, 2 * 1024 ** 2, 0, 2);
    return;
  }
  if (config.scenario === "sustained") {
    await output(group, 600 * 102400, 102400, 1);
    return;
  }
  if (config.scenario === "single") {
    await output(group, 30 * 102400, 102400, 1);
    return;
  }
  if (config.scenario === "soak") {
    for (let j = 0; j < 6; j++) {
      await output(group, 300 * 102400, 102400, j);
      if (j < 5) {
        for (const s of group) {
          s.term.resize(47, 9);
          await close(s);
        }
        await resizeConnection(0);
        for (let i = 0; i < 16; i++) group[i] = await open(i, "ssh");
      }
    }
    return;
  }
  throw Error("unknown scenario");
}
Promise.race([main(), fail])
  .then(async () => {
    for (const s of Array.from(sessions.values())) await close(s);
    await report("passed");
    await call("quit");
  })
  .catch(async (e) => {
    try {
      await report("failed", { reason: String(e?.stack || e) });
      await call("quit");
    } catch {
      document.body.textContent = String(e);
    }
  });
