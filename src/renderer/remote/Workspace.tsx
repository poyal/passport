import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import {
  SplitSquareHorizontal,
  SplitSquareVertical,
  Trash2,
} from "lucide-react";
import { configureTerminalUnicode, unicodeVersion } from "../terminal-unicode";
import {
  commitMacComposition,
  orderCompositionInput,
} from "../terminal-composition";
import { pasteBytes } from "../../shared/terminal-input";
import type { Layout } from "../../shared/model";
import type { RemoteWorkspace } from "../../shared/remote";
import { terminalReport } from "../../shared/remote";
import type { Client } from "./client";
import { RemoteInput } from "./input";
type Props = {
  client: Client;
  state: RemoteWorkspace;
  tab: RemoteWorkspace["tabs"][number];
  error: (e: Error) => void;
  add: (target: string, edge: "right" | "bottom") => void;
};
export function Panels({ node, ...props }: Props & { node: Layout }) {
  if (node.kind === "pane") {
    const s = props.state.sessions[node.id];
    return (
      <Panel
        key={[node.id, props.tab.window, s?.status, s?.generation].join("/")}
        {...props}
        id={node.id}
      />
    );
  }
  const axis =
    node.direction === "horizontal"
      ? "gridTemplateColumns"
      : "gridTemplateRows";
  return (
    <div
      className="remote-split"
      style={{
        [axis]:
          "minmax(0," + node.ratio + "fr) minmax(0," + (1 - node.ratio) + "fr)",
      }}
    >
      {node.children.map((n) => (
        <Panels key={n.id} node={n} {...props} />
      ))}
    </div>
  );
}
function Panel({ id, tab, client, state, error, add }: Props & { id: string }) {
  const s = state.sessions[id],
    node = useRef<HTMLDivElement>(null),
    [ready, setReady] = useState(false),
    [control, setControl] = useState(false),
    [closing, setClosing] = useState(false),
    [attempt, setAttempt] = useState(0);
  const generation = s?.generation,
    connected = s?.status === "connected";
  const toggle = useRef(() => {});
  useEffect(() => {
    if (!node.current || !connected || !generation) return;
    const term = new Terminal({
      allowProposedApi: true,
      disableStdin: true,
      scrollback: 1500,
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: 14,
      theme: { background: "#13181e", foreground: "#e1e7ee" },
      cursorBlink: true,
    });
    configureTerminalUnicode(term);
    const el = node.current;
    term.open(el);
    orderCompositionInput(term);
    // Fit the local drawing only. Never send a PTY resize from a viewer.
    const fit = () => {
      const area = term.element;
      if (!area || !area.offsetWidth || !area.offsetHeight) return;
      area.style.zoom = String(
        Math.max(
          0.5,
          Math.min(
            1,
            (el.clientWidth - 16) / area.offsetWidth,
            (el.clientHeight - 16) / area.offsetHeight,
          ),
        ),
      );
    };
    const resize = new ResizeObserver(fit);
    resize.observe(el);
    const stream = crypto.randomUUID(),
      args = { id, stream };
    let lease: string | undefined,
      disposed = false,
      composing = false,
      bs = false;
    const fail = (e: Error) => {
      if (!disposed) error(e);
    };
    let retry: ReturnType<typeof setTimeout> | undefined;
    const burst = new RemoteInput((data, binary) => {
      if (!lease || disposed || !client.listeners.has(stream)) return;
      void client
        .call("input", {
          ...args,
          lease,
          binary,
          data: bs && data === "\x7f" ? "\b" : data,
        })
        .catch(fail);
    });
    const input = (data: string, binary = false) => {
      if (!lease || disposed || (!binary && terminalReport(data))) return;
      burst.push(data, binary);
    };
    term.onData((data) => input(data));
    term.onBinary((data) => input(data, true));
    term.textarea?.addEventListener("compositionstart", () => {
      composing = true;
    });
    term.textarea?.addEventListener("compositionend", () => {
      composing = false;
    });
    el.addEventListener("paste", paste, true);
    function paste(e: ClipboardEvent) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!lease) return;
      const text = e.clipboardData?.getData("text/plain"),
        current = lease;
      if (!text) return;
      void (composing ? commitMacComposition(term, true) : Promise.resolve())
        .then(async () => {
          if (disposed || lease !== current) return;
          pasteBytes(text);
          burst.flush();
          await client.call("paste", {
            ...args,
            lease,
            text,
            bracketedPaste: term.modes.bracketedPasteMode,
          });
        })
        .catch(fail);
    }
    term.attachCustomKeyEventHandler((e) => {
      if (composing && e.key === "Meta") return false;
      if (e.type === "keydown" && e.shiftKey && e.key === "Enter" && lease) {
        const current = lease;
        e.preventDefault();
        void commitMacComposition(term, composing).then(() => {
          if (lease === current) input("\x1b\r");
        });
        return false;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        ((e.code === "KeyC" && term.hasSelection()) || e.code === "KeyV")
      )
        return false;
      return true;
    });
    toggle.current = () => {
      burst.flush();
      void client
        .call(lease ? "release" : "take", { ...args, lease })
        .catch(fail);
    };
    client.listeners.set(stream, (msg) => {
      if (disposed || msg.id !== id) return;
      switch (msg.kind) {
        case "screen":
          term.resize(msg.cols, msg.rows);
          term.unicode.activeVersion = unicodeVersion(msg.unicode);
          bs = msg.backspace === "BS";
          term.write(msg.data, () => {
            if (!disposed) {
              fit();
              setReady(true);
            }
          });
          break;
        case "size":
          term.resize(msg.cols, msg.rows);
          fit();
          break;
        case "output":
          term.write(msg.data);
          break;
        case "control":
          if (msg.lease !== lease) burst.cancel();
          lease = msg.lease;
          term.options.disableStdin = !lease;
          setControl(!!lease);
          if (lease) term.focus();
          break;
        case "retry":
          burst.cancel();
          lease = undefined;
          term.options.disableStdin = true;
          setControl(false);
          setReady(false);
          if (attempt < 8)
            retry ??= setTimeout(() => {
              if (!disposed) setAttempt((n) => n + 1);
            }, 400);
          else
            error(Error("원격 화면이 준비되지 않았습니다. 탭을 다시 여세요."));
      }
    });
    void client.call("watch", { ...args, generation }).catch(fail);
    return () => {
      // A voluntary tab switch can drain to the old stream. A lost link
      // clears its listeners before React unmounts and must never replay.
      if (client.listeners.has(stream)) burst.flush();
      else burst.cancel();
      clearTimeout(retry);
      disposed = true;
      client.listeners.delete(stream);
      void client.call("unwatch", args).catch(() => {});
      el.removeEventListener("paste", paste, true);
      resize.disconnect();
      term.dispose();
    };
  }, [attempt, connected, generation, id, client]);
  return (
    <section className={"remote-pane" + (control ? " controlled" : "")}>
      <div className="remote-tools">
        <strong>{s?.activeAgent || tab.name}</strong>
        {connected ? (
          <button
            className={control ? "primary" : ""}
            disabled={!ready}
            onClick={() => toggle.current()}
          >
            {control ? "조작 중 · 반납" : "조작하기"}
          </button>
        ) : (
          <button
            disabled={s?.status === "connecting"}
            onClick={() => client.call("connect", { id }).catch(error)}
          >
            {s?.status === "connecting" ? "연결 중" : "터미널 연결"}
          </button>
        )}
        <button
          title="좌우 분할"
          aria-label="좌우 분할"
          onClick={() => add(id, "right")}
        >
          <SplitSquareHorizontal size={15} />
        </button>
        <button
          title="상하 분할"
          aria-label="상하 분할"
          onClick={() => add(id, "bottom")}
        >
          <SplitSquareVertical size={15} />
        </button>
        <button
          className="danger"
          aria-label={closing ? "종료 확인" : "패널 종료"}
          title="원격지의 터미널 종료"
          onClick={() =>
            closing
              ? client
                  .call("close", { id, generation, workspaceId: tab.id })
                  .catch(error)
              : setClosing(true)
          }
        >
          {closing ? "종료 확인" : <Trash2 size={14} />}
        </button>
        {closing && <button onClick={() => setClosing(false)}>취소</button>}
      </div>
      <div className="remote-screen" ref={node} />
    </section>
  );
}
