// Imported into the real Passport renderer only by the trial build.
import { terminals } from "../../../src/renderer/terminals";
import { directLink } from "./link.mjs";

let sharing;
window.startTrialHost = (id, generation) => {
  sharing?.close();
  const entry = terminals.get(id);
  const matches = () =>
    entry &&
    terminals.get(id) === entry &&
    entry.connected &&
    !entry.transferring &&
    !entry.hydrating &&
    entry.sessionInstanceId === generation;
  if (!matches()) throw new Error("The selected terminal has changed");
  let lease = null;
  let attached = false;
  let initialized = false;
  let pending = [];
  let pendingBytes = 0;
  let off = () => {};
  let dimensions;
  const button = document.createElement("button");
  button.textContent = "조작권 부여";
  button.style.cssText = "position:fixed;top:5px;right:10px;z-index:99999";
  button.onclick = () => grant(!lease);
  document.body.append(button);
  function grant(enabled) {
    lease = enabled && initialized && matches() ? crypto.randomUUID() : null;
    button.textContent = lease ? "조작권 회수" : "조작권 부여";
    link.send({ type: "control", lease });
  }
  function emit(packet) {
    if (!attached) return;
    if (initialized) {
      if (!link.send(packet)) link.close();
      return;
    }
    pendingBytes += packet.data?.length ?? 1;
    if (pendingBytes > 256 * 1024) return link.close();
    pending.push(packet);
  }
  const link = directLink(
    (packet) => {
      if (!matches()) return link.close();
      if (packet.type === "attach" && !attached) {
        // The empty write is a boundary in xterm's parser queue. Events received
        // after it are held until the snapshot of the preceding writes is sent.
        attached = true;
        entry.term.write("", () => {
          if (!attached || !matches()) return link.close();
          const ok = link.send({
            type: "screen",
            data: entry.serialize.serialize({ scrollback: 0 }),
            cols: entry.term.cols,
            rows: entry.term.rows,
            unicode: entry.unicodeWidth,
          });
          if (!ok) return link.close();
          initialized = true;
          for (const item of pending) if (!link.send(item)) return link.close();
          pending = [];
        });
      } else if (
        packet.type === "input" &&
        lease &&
        packet.lease === lease &&
        typeof packet.data === "string" &&
        packet.data.length <= 32768
      ) {
        // Main rechecks pane ownership and the generation immediately before PTY write.
        window.passport
          .call("session.input", {
            id,
            sessionInstanceId: generation,
            data: packet.data,
          })
          .catch(() => link.close());
      }
    },
    () => {
      lease = null;
      attached = false;
      pending = [];
      off();
      dimensions?.dispose();
      button.remove();
    },
  );
  off = window.passport.onEvent((event) => {
    if (
      event.kind === "session" &&
      event.state.id === id &&
      (event.state.status !== "connected" ||
        event.state.generation !== generation)
    )
      return link.close();
    if (
      event.kind === "output" &&
      event.id === id &&
      event.generation === generation
    )
      emit({ type: "output", data: event.data });
  });
  dimensions = entry.term.onResize(({ cols, rows }) =>
    emit({ type: "size", cols, rows }),
  );
  sharing = link;
  window.trialHost = sharing;
};

window.trialScreen = (id) => {
  const e = terminals.get(id);
  if (!e?.connected) return null;
  const b = e.term.buffer.active;
  return {
    cols: e.term.cols,
    rows: e.term.rows,
    x: b.cursorX,
    y: b.cursorY,
    lines: Array.from({ length: 4 }, (_, i) =>
      b.getLine(b.viewportY + i)?.translateToString(true),
    ),
    generation: e.sessionInstanceId,
  };
};
