import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import {
  Columns2,
  Rows2,
  Maximize2,
  Minimize2,
  Search,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import { SearchAddon } from "@xterm/addon-search";
import { IconButton } from "../components";
import { minimum, TerminalSearch } from "../WorkspaceChrome";
import { panes } from "../../shared/layout";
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
export function Panels(props: Props) {
  const [focused, setFocused] = useState<string>();
  const node = props.tab.root;
  const current =
    focused && panes(node).some((p) => p.id === focused) ? focused : undefined;
  return <Branch {...props} node={node} focused={current} focus={setFocused} />;
}
type BranchProps = Props & { focused?: string; focus: (id?: string) => void };
function Branch({ node, ...props }: BranchProps & { node: Layout }) {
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
  const horizontal = node.direction === "horizontal";
  const [minWidth, minHeight] = minimum(node);
  const axis = horizontal ? "gridTemplateColumns" : "gridTemplateRows";
  const [a, b] = node.children.map((n) => minimum(n)[horizontal ? 0 : 1]);
  return (
    <div
      className="remote-split split-layout"
      style={{
        minWidth,
        minHeight,
        [axis]: `minmax(${a}px, ${node.ratio}fr) minmax(${b}px, ${1 - node.ratio}fr)`,
      }}
    >
      {node.children.map((n) => (
        <Branch key={n.id} node={n} {...props} />
      ))}
    </div>
  );
}

function Panel({
  id,
  tab,
  client,
  state,
  error,
  add,
  focused,
  focus,
}: BranchProps & { id: string }) {
  const pane = panes(tab.root).find((p) => p.id === id)!;
  const host = state.hosts.find((h) => h.id === pane.hostId);
  const terminal = useRef<{ term: Terminal; addon: SearchAddon } | undefined>(
    undefined,
  );
  const [search, setSearch] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState({
    resultIndex: -1,
    resultCount: 0,
  });
  const closeSearch = () => {
    setSearch(null);
    terminal.current?.addon.clearDecorations();
    terminal.current?.term.clearSelection();
    terminal.current?.term.focus();
    setSearchResults({ resultIndex: -1, resultCount: 0 });
  };
  const runSearch = (value: string, previous = false, incremental = false) => {
    terminal.current?.addon[previous ? "findPrevious" : "findNext"](value, {
      incremental,
      decorations: {
        matchBackground: "#314963",
        matchOverviewRuler: "#89b4fa",
        activeMatchBackground: "#486b95",
        activeMatchBorder: "#f9e2af",
        activeMatchColorOverviewRuler: "#f9e2af",
      },
    });
  };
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
    const addon = new SearchAddon();
    term.loadAddon(addon);
    terminal.current = { term, addon };
    const listener = addon.onDidChangeResults(setSearchResults);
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
      listener.dispose();
      terminal.current = undefined;
      term.dispose();
    };
  }, [attempt, connected, generation, id, client]);
  const title =
    s?.activeAgent === "claude"
      ? "Claude Code"
      : s?.activeAgent === "codex"
        ? "Codex"
        : host?.name || "로컬";
  const status = s?.status || "disconnected";
  return (
    <section
      className={
        "terminal-pane remote-pane" +
        (control ? " controlled focused" : "") +
        (focused === id ? " orbit-focused" : "")
      }
    >
      <header className="pane-header">
        <div className="pane-title">
          <TerminalIcon size={14} />
          <strong data-tooltip={title}>{title}</strong>
        </div>
        <span
          className={"dot " + status}
          data-tooltip={
            connected
              ? "연결됨"
              : status === "connecting"
                ? "연결 중"
                : "연결 끊김"
          }
        />
        {closing ? (
          <>
            <button
              className="danger filled"
              onClick={() =>
                client
                  .call("close", { id, generation, workspaceId: tab.id })
                  .catch(error)
              }
            >
              종료 확인
            </button>
            <button onClick={() => setClosing(false)}>취소</button>
          </>
        ) : (
          <>
            {connected && (
              <button
                className={control ? "primary" : ""}
                disabled={!ready}
                onClick={() => toggle.current()}
              >
                {control ? "조작 중 · 반납" : "조작하기"}
              </button>
            )}
            {connected && (
              <IconButton
                label="터미널 검색"
                onClick={() =>
                  search === null ? setSearch("") : closeSearch()
                }
              >
                <Search size={14} />
              </IconButton>
            )}
            <IconButton
              label="좌우 분할"
              onClick={() => {
                focus();
                add(id, "right");
              }}
            >
              <Columns2 size={14} />
            </IconButton>
            <IconButton
              label="상하 분할"
              onClick={() => {
                focus();
                add(id, "bottom");
              }}
            >
              <Rows2 size={14} />
            </IconButton>
            {tab.root.kind === "split" && (
              <IconButton
                label={focused ? "분할 복원" : "집중 보기"}
                onClick={() => focus(focused ? undefined : id)}
              >
                {focused ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </IconButton>
            )}
            <IconButton
              label="패널 종료"
              data-tooltip="원격지의 터미널 종료"
              onClick={() => setClosing(true)}
            >
              <X size={14} />
            </IconButton>
          </>
        )}
      </header>
      {search !== null && (
        <TerminalSearch
          search={search}
          setSearch={setSearch}
          searchResults={searchResults}
          runSearch={runSearch}
          closeSearch={closeSearch}
        />
      )}
      <div className="remote-screen" ref={node} />
      {!connected && (
        <div className="connection-banner">
          <span className={"dot " + status} />
          <span>
            {status === "connecting"
              ? "연결 중…"
              : status === "error"
                ? "연결 실패 · 원격 기기의 인증과 연결 상태를 확인하세요."
                : "원격 터미널이 연결되지 않았습니다."}
          </span>
          <button
            disabled={status === "connecting"}
            onClick={() => client.call("connect", { id }).catch(error)}
          >
            {status === "connecting" ? "연결 중…" : "터미널 연결"}
          </button>
        </div>
      )}
    </section>
  );
}
