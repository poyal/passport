import { Terminal, type IMarker } from "@xterm/xterm";
import { terminalScrollback } from "../../shared/terminal-config";
import type { RemoteMessage } from "../../shared/remote";
import { configureTerminalUnicode } from "../terminal-unicode";
import type { Client } from "./client";
import { prependScrollback } from "./scrollback";
import {
  historyBlockBytes,
  historyWindow,
  type HistoryQueue,
} from "./history-blocks";

export function viewerTerminal() {
  const term = new Terminal({
    allowProposedApi: true,
    disableStdin: true,
    scrollback: terminalScrollback,
    fontFamily: '"JetBrains Mono", monospace',
  });
  configureTerminalUnicode(term);
  return term;
}

type Job = {
  run: string;
  cache: ReturnType<HistoryQueue["open"]>;
  decoder?: Terminal;
  anchor?: { first: IMarker; overlap: number };
  index: number;
  inFlight: number;
  loaded: number;
  total?: number;
  final: boolean;
  writes: Promise<void>;
  nextProgress: number;
};

type Target = {
  term: Terminal;
  busy: () => boolean;
  inserted: (shift: number) => void;
  progress: (text: string) => void;
};

const write = (term: Terminal, data: string) =>
  new Promise<void>((resolve) => term.write(data, resolve));

// Only the active history transfer needs a decoder. It has no DOM, input
// listeners or write access to a PTY. Live output always has a single parser.
export function watchHistory(
  client: Client,
  identity: { id: string; generation: string; stream: string },
  target: Target,
) {
  const { id, generation, stream } = identity;
  const { term } = target;
  const queue = client.history;
  let job: Job | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let visible = false,
    wanted = false,
    disposed = false,
    priority = 0,
    failures = 0;
  const connected = () => !disposed && client.listeners.has(stream);
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    clearTimeout(watchdog);
    const old = job;
    job = undefined;
    if (old) {
      if (connected() && !old.final)
        void client
          .call("history", { ...identity, run: old.run, action: "cancel" })
          .catch(() => {});
      old.anchor?.first.dispose();
      old.decoder?.dispose();
    }
    target.progress("");
    queue.finish(stream);
  };
  const schedule = (ms = 300) => {
    if (job || timer !== undefined || !wanted || !visible || !connected())
      return;
    timer = setTimeout(() => {
      timer = undefined;
      queue.schedule(stream, priority, start);
    }, ms);
  };
  const retry = (current: Job) => {
    if (job !== current) return;
    stop();
    if (!connected()) return;
    if (++failures <= 3) schedule(500 * failures);
    else
      target.progress(
        "이전 출력 수신 중단 · 스크롤하거나 검색하면 다시 시도합니다.",
      );
  };
  const arm = (current: Job) => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => retry(current), 15000);
  };
  const send = (current: Job, data: object) => {
    void client
      .call("history", { ...identity, run: current.run, ...data })
      .catch(() => retry(current));
  };
  function start() {
    if (
      !wanted ||
      !visible ||
      !connected() ||
      term.buffer.active.type !== "normal"
    ) {
      queue.finish(stream);
      return;
    }
    job = {
      run: crypto.randomUUID(),
      cache: queue.open(id, generation, term.cols),
      index: 0,
      inFlight: 0,
      loaded: 0,
      final: false,
      writes: Promise.resolve(),
      nextProgress: performance.now() + 500,
    };
    arm(job);
    send(job, { action: "start", hashes: job.cache.hashes });
  }
  async function finish(current: Job, decoder: Terminal, total: number) {
    await write(term, "");
    while (job === current && connected() && target.busy())
      await new Promise((resolve) => setTimeout(resolve, 32));
    if (job !== current || !connected()) return;
    const anchor = current.anchor;
    if (!anchor) return retry(current);
    // Clear scrollback and ring-buffer eviction both invalidate the first
    // line. Neither should bring old rows back after the user clears them.
    const inserted = anchor.first.isDisposed
      ? 0
      : prependScrollback(term, decoder, anchor.overlap, total);
    wanted = false;
    failures = 0;
    stop();
    if (inserted) target.inserted(inserted);
  }
  const frame = (msg: RemoteMessage) => {
    const current = job;
    if (!current || current.run !== msg.run || !connected()) return;
    if (
      msg.phase === "begin" &&
      !current.decoder &&
      term.cols === msg.cols &&
      term.rows === msg.rows
    ) {
      current.decoder = viewerTerminal();
      current.decoder.resize(msg.cols, msg.rows);
      current.decoder.unicode.activeVersion = term.unicode.activeVersion;
      // Capture inside the write callback. More output can be parsed in the
      // same turn before a promise continuation runs.
      current.writes = new Promise<void>((resolve) => {
        term.write("", () => {
          if (job === current && term.buffer.active.type === "normal") {
            const { baseY, cursorY } = term.buffer.normal;
            const first = term.registerMarker(-baseY - cursorY);
            if (first) current.anchor = { first, overlap: baseY };
          }
          resolve();
        });
      });
      return;
    }
    const next = current.decoder;
    const { index, loaded, total, done, reuse } = msg;
    if (
      msg.phase !== "part" ||
      !next ||
      current.final ||
      current.inFlight >= historyWindow ||
      index !== current.index ||
      !Number.isInteger(total) ||
      total < 0 ||
      total > terminalScrollback ||
      (current.total !== undefined && total !== current.total) ||
      !Number.isInteger(loaded) ||
      loaded < current.loaded ||
      loaded > total ||
      typeof done !== "boolean" ||
      (done && loaded !== total) ||
      typeof reuse !== "boolean" ||
      (!reuse &&
        (typeof msg.data !== "string" ||
          msg.data.length > historyBlockBytes)) ||
      index > 16384
    )
      return retry(current);
    current.total = total;
    current.loaded = loaded;
    current.final = done;
    current.index++;
    current.inFlight++;
    arm(current);
    current.writes = current.writes
      .then(async () => {
        if (job !== current || !connected()) return;
        // Pace both parsing and the host's next credit during typing in any
        // pane. Continuous input must still allow the history to complete.
        if (queue.typing) {
          await new Promise((resolve) => setTimeout(resolve, 40));
          if (job !== current || !connected()) return;
        }
        const data = reuse ? current.cache.read(index) : msg.data;
        await Promise.all([
          write(next, data),
          reuse ? undefined : current.cache.save(index, data),
        ]);
        if (job !== current || !connected()) return;
        current.inFlight--;
        if (performance.now() >= current.nextProgress) {
          current.nextProgress = performance.now() + 200;
          target.progress(
            "이전 출력 불러오는 중 · " +
              loaded.toLocaleString() +
              " / " +
              total.toLocaleString() +
              "줄",
          );
        }
        if (done) await finish(current, next, total);
        else send(current, { action: "ack", index });
      })
      .catch(() => retry(current));
  };
  const need = (more: boolean) => {
    stop();
    failures = 0;
    wanted = more;
    schedule();
  };
  return {
    frame,
    need,
    resize() {
      if (wanted) need(true);
    },
    visible(value: boolean) {
      visible = value;
      if (value) schedule();
      else stop();
    },
    prioritize(value: number) {
      priority = value;
      if (!wanted || !visible || job || !connected()) return;
      if (value === 2) {
        failures = 0;
        clearTimeout(timer);
        timer = undefined;
      }
      if (timer === undefined) queue.schedule(stream, priority, start);
    },
    dispose() {
      stop();
      disposed = true;
    },
  };
}
