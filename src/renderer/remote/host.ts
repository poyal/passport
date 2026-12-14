import { api } from "../api";
import { terminals } from "../terminals";
import type { RemoteMessage } from "../../shared/remote";
import { Link } from "./link";
import { remoteScreen } from "./screen";

export function listenForSessions() {
  const links = new Map<string, Link>(),
    streams = new Map<string, () => void>();
  const bridge = window.remotePassport;
  const outputs = new Map<string, Set<(frame: RemoteMessage) => void>>();
  let unsubscribe: (() => void) | undefined;
  function attach({ id, stream, generation, history }: RemoteMessage) {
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
    if (!entry || !valid()) {
      post({ kind: "retry" });
      return;
    }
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
    const resize = entry.term.onResize(({ cols, rows }) =>
      emit({ kind: "size", cols, rows }),
    );
    streams.set(stream, () => {
      closed = true;
      subscriptions.delete(emit);
      if (!subscriptions.size) outputs.delete(id);
      if (!outputs.size) {
        unsubscribe?.();
        unsubscribe = undefined;
      }
      resize.dispose();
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
      post({
        kind: "screen",
        cols: entry.term.cols,
        rows: entry.term.rows,
        unicode: entry.unicodeWidth,
        backspace: entry.backspace,
        data: remoteScreen(
          history === true && entry.term.buffer.active.type === "normal"
            ? entry.term.buffer.normal.baseY
            : 0,
          (scrollback) => entry.serialize.serialize({ scrollback }),
        ),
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
            void bridge
              .request({ kind: "request", sid, data })
              .catch(() => link.close());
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
      case "stop":
        links.get(sid)?.close(msg.reason);
        break;
      case "send":
        links.get(sid)?.send(msg.data);
        break;
      case "attach":
        streams.get(msg.stream)?.();
        attach(msg);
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
