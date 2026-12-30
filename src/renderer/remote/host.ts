import { api } from "../api";
import { fitTerminalGrid, terminals } from "../terminals";
import type { RemoteMessage } from "../../shared/remote";
import { Link } from "./link";
import { appFailure } from "./error-details";
import { remoteScreen, serveHistory } from "./screen";

export function listenForSessions() {
  const links = new Map<string, Link>(),
    streams = new Map<string, () => void>();
  const bridge = window.remotePassport;
  const note = (code: "online" | "offline") => {
    for (const link of links.values()) link.record(code);
  };
  window.addEventListener("online", () => note("online"));
  window.addEventListener("offline", () => note("offline"));
  const onError = (event: ErrorEvent | PromiseRejectionEvent) => {
    if (!links.size) return;
    const detail = appFailure(event);
    for (const link of links.values()) link.record("appError", detail);
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onError);
  const outputs = new Map<string, Set<(frame: RemoteMessage) => void>>();
  const histories = new Map<string, (msg: RemoteMessage) => void>();
  const hintControls = new Map<string, (msg: RemoteMessage) => void>();
  let unsubscribe: (() => void) | undefined;
  function attach({
    id,
    stream,
    generation,
    history,
    progressive,
  }: RemoteMessage) {
    let initialized = false,
      closed = false,
      queued = 0;
    const waiting: RemoteMessage[] = [];
    const entry = terminals.get(id);
    const valid = () =>
      entry &&
      entry === terminals.get(id) &&
      entry.connected &&
      !entry.hydrating &&
      !entry.transferring &&
      entry.sessionInstanceId === generation;
    const post = (frame: RemoteMessage) =>
      void bridge
        .request({ kind: "frame", id, stream, frame })
        .catch(() => streams.get(stream)?.());
    if (!entry?.fontReady || !valid()) {
      post({ kind: "retry" });
      return;
    }
    // A background tab can have been resized since its last visible layout.
    // Fit before subscribing so the first snapshot already has the real grid.
    entry.element.classList.add("orbit-watched");
    fitTerminalGrid(entry);
    let stopHints: (() => void) | undefined;
    if (entry.hint)
      hintControls.set(stream, (msg) => {
        if (msg.id !== id || msg.generation !== generation) return;
        stopHints?.();
        stopHints = undefined;
        if (!msg.lease || !valid()) return;
        stopHints = entry.hint?.forwardTo((hint) => {
          if (!closed && initialized && valid())
            post({ kind: "hint", lease: msg.lease, ...hint });
        });
      });
    function emit(frame: RemoteMessage) {
      if (closed) return;
      if (frame.kind === "output" && frame.generation !== generation) return;
      if (!valid()) {
        post({ kind: "retry" });
        streams.get(stream)?.();
        return;
      }
      if (initialized) {
        post(frame);
        return;
      }
      queued += frame.data?.length ?? 1;
      if (queued > 512 * 1024) {
        post({ kind: "retry" });
        streams.get(stream)?.();
        return;
      }
      waiting.push(frame);
    }
    const subscriptions = outputs.get(id) ?? new Set();
    subscriptions.add(emit);
    outputs.set(id, subscriptions);
    unsubscribe ??= api.onEvent((e) => {
      if (e.kind === "output")
        outputs
          .get(e.id)
          ?.forEach((push) =>
            push({ kind: "output", data: e.data, generation: e.generation }),
          );
    });
    const source = progressive
      ? serveHistory(
          entry.term,
          entry.serialize,
          () => !!valid() && !closed,
          post,
        )
      : undefined;
    if (source)
      histories.set(stream, (msg) => {
        if (
          msg.id === id &&
          msg.generation === generation &&
          valid() &&
          initialized
        )
          source.request(msg);
      });
    const buffer = entry.term.buffer.onBufferChange(() => source?.invalidate());
    const sendSize = () => {
      const { cols, rows, options } = entry.term;
      emit({ kind: "size", cols, rows, fontSize: options.fontSize });
    };
    entry.element.addEventListener("passport-font-size", sendSize);
    const resize = entry.term.onResize(() => {
      source?.invalidate();
      sendSize();
    });
    streams.set(stream, () => {
      closed = true;
      subscriptions.delete(emit);
      if (!subscriptions.size) {
        outputs.delete(id);
        entry.element.classList.remove("orbit-watched");
      }
      if (!outputs.size) {
        unsubscribe?.();
        unsubscribe = undefined;
      }
      resize.dispose();
      entry.element.removeEventListener("passport-font-size", sendSize);
      buffer.dispose();
      source?.cancel();
      stopHints?.();
      hintControls.delete(stream);
      histories.delete(stream);
      streams.delete(stream);
    });
    // Use the xterm parser queue as a fence. Deltas start after this snapshot.
    entry.term.write("", () => {
      if (closed) return;
      if (!valid()) {
        post({ kind: "retry" });
        streams.get(stream)?.();
        return;
      }
      const available =
        history === true && entry.term.buffer.active.type === "normal"
          ? entry.term.buffer.normal.baseY
          : 0;
      let included = 0;
      const data = remoteScreen(
        available,
        (scrollback) => {
          included = scrollback;
          return entry.serialize.serialize({ scrollback });
        },
        progressive,
      );
      post({
        kind: "screen",
        cols: entry.term.cols,
        rows: entry.term.rows,
        fontSize: entry.term.options.fontSize,
        unicode: entry.unicodeWidth,
        backspace: entry.backspace,
        data,
        ...(entry.activeAgent &&
        entry.agentStart &&
        !entry.agentStart.isDisposed &&
        entry.term.buffer.active.type === "normal"
          ? {
              agent: entry.activeAgent,
              agentStart: Math.max(
                -included,
                entry.agentStart.line - entry.term.buffer.normal.baseY,
              ),
            }
          : {}),
        moreHistory: progressive && available > included,
      });
      initialized = true;
      for (const item of waiting) post(item);
      waiting.length = 0;
    });
  }
  bridge.listen((msg) => {
    const { sid } = msg;
    switch (msg.kind) {
      case "offer": {
        const link = new Link(
          sid,
          (data) => {
            if (data.kind === "leave")
              return link.close("상대 원격 창이 닫혔습니다.");
            void bridge.request({ kind: "request", sid, data }).catch(() => {
              link.record("ipcFailed");
              link.close();
            });
          },
          () => links.delete(sid),
          undefined,
          msg.stun,
          msg.localStun,
        );
        links.set(sid, link);
        void link.start(msg.sdp);
        break;
      }
      case "restart":
        void links.get(sid)?.renegotiate(msg);
        break;
      case "stop":
        if (
          msg.reason === "접속 종료" ||
          msg.reason === "접속 권한이 해제되었습니다."
        )
          links.get(sid)?.send({ kind: "host-disconnect" });
        links.get(sid)?.close(msg.reason);
        break;
      case "send":
        links.get(sid)?.send(msg.data);
        break;
      case "attach":
        streams.get(msg.stream)?.();
        attach(msg);
        break;
      case "history":
        histories.get(msg.stream)?.(msg);
        break;
      case "hint-control":
        hintControls.get(msg.stream)?.(msg);
        break;
      case "detach":
        streams.get(msg.stream)?.();
        break;
    }
  });
  window.addEventListener(
    "pagehide",
    () => {
      for (const link of links.values()) link.close();
    },
    { once: true },
  );
}
