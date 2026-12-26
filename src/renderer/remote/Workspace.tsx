import { useEffect, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import { KeyRound, Terminal as TerminalIcon } from "lucide-react";
import { SearchAddon } from "@xterm/addon-search";
import { Modal } from "../components";
import { defaultShortcuts, shortcutMatch } from "../../shared/shortcuts";
import {
  dragGroupMime,
  dragMime,
  dragNodeMime,
  startLayoutDrag,
  dropEdge,
  type Edge,
} from "../layout-drag";
import { changeLayout } from "./Tabs";
import {
  SplitDirection,
  SplitLayout,
  MovePaneDialog,
  PaneActions,
  TerminalSearch,
} from "../WorkspaceChrome";
import { panes } from "../../shared/layout";
import { unicodeVersion } from "../terminal-unicode";
import {
  commitMacComposition,
  orderCompositionInput,
} from "../terminal-composition";
import { inputBusyMessage, pasteBytes } from "../../shared/terminal-input";
import {
  pasteImageLimit,
  pasteImageSizeMessage,
  sshPasteMessage,
} from "../../shared/paste";
import { getTheme } from "../../shared/themes";
import {
  appearanceFields,
  type Appearance,
  type Layout,
} from "../../shared/model";
import type { RemoteWorkspace } from "../../shared/remote";
import { terminalReport } from "../../shared/remote";
import type { Client } from "./client";
import { RemoteInput, needsControl } from "./input";
import { bindViewerHint } from "./readline-hint";
import { FrameQueue } from "./frames";
import { pasteImage } from "./images";
import {
  fitViewer,
  manualFontSize,
  watchAgentAlignment,
  type FitMode,
  type FitReport,
} from "./fit";
import { viewerTerminal, watchHistory } from "./history";
import { historyView, marginWheel } from "./history-view";
type Props = {
  client: Client;
  state: RemoteWorkspace;
  tab: RemoteWorkspace["tabs"][number];
  error: (e: Error) => void;
  add: (target: string, edge: "right" | "bottom", hostId?: string) => void;
  select: (id: string) => void;
  busy: boolean;
  appearance: Appearance;
  fitMode: FitMode;
  onFit?: (report?: FitReport) => void;
  changeAppearance: (update: Partial<Appearance>) => void;
};
export function Panels(props: Props) {
  const [focused, setFocused] = useState<string>();
  const node = props.tab.root;
  const [active, setActive] = useState(() => panes(node)[0].id);
  const chosen = panes(node).some((p) => p.id === active)
    ? active
    : panes(node)[0].id;
  useEffect(() => {
    const mac = navigator.platform.startsWith("Mac");
    const keys = defaultShortcuts[mac ? "darwin" : "win32"];
    const keydown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector('[role="dialog"],[role="menu"]')
      )
        return;
      const previous = shortcutMatch(e, keys.previousPane, mac);
      if (!previous && !shortcutMatch(e, keys.nextPane, mac)) return;
      e.preventDefault();
      e.stopPropagation();
      const list = panes(node);
      const index = list.findIndex((p) => p.id === chosen);
      const next =
        list[(index + (previous ? -1 : 1) + list.length) % list.length].id;
      setFocused(undefined);
      setActive(next);
      const area = document.querySelector<HTMLElement>(
        '.remote-pane[data-pane="' + CSS.escape(next) + '"]',
      );
      area?.scrollIntoView({ block: "nearest", inline: "nearest" });
      (
        area?.querySelector<HTMLElement>(".xterm-helper-textarea") || area
      )?.focus();
    };
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [node, chosen]);
  const current =
    focused && panes(node).some((p) => p.id === focused) ? focused : undefined;
  return (
    <Branch
      {...props}
      node={node}
      active={chosen}
      activate={setActive}
      focused={current}
      focus={setFocused}
    />
  );
}
type BranchProps = Props & {
  active: string;
  activate: (id: string) => void;
  focused?: string;
  focus: (id?: string) => void;
};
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

  const containsFocus =
    props.focused && panes(node).some((pane) => pane.id === props.focused);
  return (
    <SplitLayout
      className={
        containsFocus ? "remote-split orbit-focus-path" : "remote-split"
      }
      node={node}
      updateRatio={
        props.state.layoutActions
          ? (ratio) => {
              void changeLayout(props.client, props.tab, {
                kind: "resize",
                id: node.id,
                ratio,
              }).catch(props.error);
            }
          : undefined
      }
      first={
        <Branch key={node.children[0].id} node={node.children[0]} {...props} />
      }
      second={
        <Branch key={node.children[1].id} node={node.children[1]} {...props} />
      }
    />
  );
}
function Panel({
  appearance,
  fitMode,
  onFit,
  changeAppearance,
  id,
  tab,
  client,
  state,
  error,
  add,
  select,
  busy,
  active,
  activate,
  focused,
  focus,
}: BranchProps & { id: string }) {
  const pane = panes(tab.root).find((p) => p.id === id)!;
  const host = state.hosts.find((h) => h.id === pane.hostId);

  const [split, setSplit] = useState(false),
    [moving, setMoving] = useState(false),
    [edge, setEdge] = useState<Edge>();
  const tabs = state.tabs.filter((t) => t.window === tab.window);
  const move = async (source: string, target: string, side: Edge) => {
    const from = tabs.find((t) => panes(t.root).some((p) => p.id === source));
    const to = tabs.find((t) => panes(t.root).some((p) => p.id === target));
    if (!from || !to || source === target) return;
    try {
      await changeLayout(client, from, {
        kind: "move",
        id: source,
        target,
        destination: to.id,
        edge: side,
      });
      setMoving(false);
      focus();
      select(to.id);
      activate(source);
    } catch (e) {
      error(e as Error);
    }
  };
  const updateAppearance =
    useRef<
      (settings: Appearance, mode: FitMode, report?: Props["onFit"]) => void
    >(undefined);
  const terminal = useRef<{ term: Terminal; addon: SearchAddon } | undefined>(
    undefined,
  );
  const [search, setSearch] = useState<string | null>(null);
  const [historyStatus, setHistoryStatus] = useState("");
  const historyRef = useRef<ReturnType<typeof watchHistory> | undefined>(
    undefined,
  );
  const display = useRef<ReturnType<typeof historyView> | undefined>(undefined);
  const query = useRef("");
  const [searchResults, setSearchResults] = useState({
    resultIndex: -1,
    resultCount: 0,
  });
  const closeSearch = () => {
    query.current = "";
    setSearch(null);
    terminal.current?.addon.clearDecorations();
    terminal.current?.term.clearSelection();
    terminal.current?.term.focus();
    setSearchResults({ resultIndex: -1, resultCount: 0 });
  };
  const runSearch = (value: string, previous = false, incremental = false) => {
    query.current = value;
    if (value) historyRef.current?.prioritize(2);
    if (!terminal.current) return;
    const { term, addon } = terminal.current;
    const found = addon[previous ? "findPrevious" : "findNext"](value, {
      incremental,
      decorations: {
        matchBackground: "#314963",
        matchOverviewRuler: "#89b4fa",
        activeMatchBackground: "#486b95",
        activeMatchBorder: "#f9e2af",
        activeMatchColorOverviewRuler: "#f9e2af",
      },
    });
    // After a font fit, xterm may still be measuring the scroll track in
    // pixels of the previous font. Correct a relative jump that missed.
    if (found) {
      const line = term.getSelectionPosition()?.start.y;
      const view = term.buffer.active.viewportY;
      if (
        line !== undefined &&
        (line < view - (display.current?.extra ?? 0) ||
          line >= view + term.rows)
      )
        term.scrollToLine(Math.max(0, line - Math.floor(term.rows / 2)));
    }
  };
  useEffect(() => {
    if (active !== id) return;
    const mac = navigator.platform.startsWith("Mac");
    const keys = defaultShortcuts[mac ? "darwin" : "win32"];
    const keydown = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.defaultPrevented ||
        document.querySelector('[role="dialog"],[role="menu"]')
      )
        return;
      const zoom = (["zoomIn", "zoomOut", "zoomReset"] as const).find(
        (action) => shortcutMatch(e, keys[action], mac),
      );
      if (zoom) {
        e.stopPropagation();
        e.preventDefault();
        const current =
          terminal.current?.term.options.fontSize ?? appearance.fontSize;
        // An automatically fitted pane can be smaller than the manual range.
        // Zooming out at that point must not enlarge the font.
        if (zoom === "zoomOut" && current <= 8) return;
        changeAppearance({
          fontSize:
            zoom === "zoomReset"
              ? 14
              : manualFontSize(current, zoom === "zoomIn" ? 1 : -1),
        });
        return;
      }
      if (!shortcutMatch(e, keys.search, mac)) return;
      e.stopPropagation();
      e.preventDefault();
      const field = node.current
        ?.closest(".remote-pane")
        ?.querySelector<HTMLInputElement>(".terminal-search input");
      if (field) {
        field.focus();
        field.select();
      } else setSearch("");
    };
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [active, id, appearance.fontSize, changeAppearance]);
  const s = state.sessions[id],
    node = useRef<HTMLDivElement>(null),
    [hiddenInput, setHiddenInput] = useState(false),
    [inputState, setInputState] = useState<
      "preparing" | "ready" | { paused: string }
    >("preparing"),
    [notice, setNotice] = useState(""),
    [uploading, setUploading] = useState(false),
    [closing, setClosing] = useState(false),
    [attempt, setAttempt] = useState(0);
  const control = inputState === "ready";
  const generation = s?.generation,
    connected = s?.status === "connected";
  const privateInput = connected && control && hiddenInput;
  const resume = useRef(() => {});
  useEffect(() => {
    if (!node.current || !connected || !generation) return;
    const term = viewerTerminal();
    const attachSearch = () => {
      const addon = new SearchAddon();
      term.loadAddon(addon);
      terminal.current = { term, addon };
      addon.onDidChangeResults(setSearchResults);
      return addon;
    };
    let addon = attachSearch();
    const el = node.current;
    term.open(el);
    const range = historyView(term, el);
    display.current = range;
    orderCompositionInput(term);
    // Focus the selected pane on mount, never in response to a delayed
    // control grant. Another pane, search or dialog may own focus by then.
    if (
      el.closest(".remote-pane.focused") &&
      !document.querySelector('[role="dialog"],[role="menu"]') &&
      !document.activeElement?.matches(
        "input, textarea, select, [contenteditable=true]",
      )
    )
      term.focus();
    let fit: (resizing?: boolean) => void = () => {};
    let originalSize: number | undefined;
    updateAppearance.current = (settings, mode, report) => {
      const { theme, cursorBlink, cursorStyle, fontWeight } = settings;
      term.options = {
        theme: getTheme(theme).theme,
        cursorBlink,
        cursorStyle,
        fontWeight,
      };
      // Skip measuring the temporary 80x24 grid before the first screen.
      const measure = fitViewer(el, settings, mode);
      fit = (resizing = false) => {
        if (!receivedScreen) return;
        measure(term, range.hostHeight, originalSize);
        range.fit(resizing);
        hint?.refresh();
        if (mode !== "manual")
          report?.({
            tab: tab.id,
            size: term.options.fontSize ?? settings.fontSize,
            fallback: mode === "original" && originalSize === undefined,
          });
      };
      fit();
    };
    const resize = new ResizeObserver(() => fit(true));
    resize.observe(el);
    const repaint = () => {
      fit();
      term.refresh(0, term.rows - 1);
    };
    client.repaints.add(repaint);
    const stream = crypto.randomUUID(),
      args = { id, stream };
    let lease: string | undefined,
      receivedScreen = false,
      initialControl: Promise<void> | undefined,
      requesting = false,
      disposed = false,
      composing = false,
      dragging = false,
      compositionEnd = 0,
      bs = false;
    const fail = (e: Error) => {
      if (!disposed) error(e);
    };
    let retry: ReturnType<typeof setTimeout> | undefined;
    let noticeTimer: ReturnType<typeof setTimeout> | undefined;
    const clearNotice = () => {
      clearTimeout(noticeTimer);
      setNotice("");
    };
    const reclaimed =
      "원격지에서 조작권을 회수했습니다. ‘입력 재개’를 누르면 다시 요청합니다.";
    const warn = (reason?: string) => {
      if (disposed) return;
      clearTimeout(noticeTimer);
      setNotice(
        reason ??
          (requesting || !receivedScreen
            ? "입력 준비 중입니다. 준비가 끝난 뒤 다시 입력하세요."
            : "보기 전용입니다. ‘입력 재개’를 누른 뒤 다시 입력하세요."),
      );
      noticeTimer = setTimeout(clearNotice, 3500);
    };
    const blockedKey = (e: KeyboardEvent) => {
      if (lease || disposed || e.defaultPrevented || e.repeat) return;
      const inside = e.target === term.textarea;
      if (
        !inside &&
        !(e.target === document.body && el.closest(".remote-pane.focused"))
      )
        return;
      if (document.querySelector('[role="dialog"],[role="menu"]')) return;
      if (
        needsControl(
          e,
          term.hasSelection(),
          navigator.platform.startsWith("Mac"),
        )
      )
        warn();
    };
    window.addEventListener("keydown", blockedKey, true);
    clearNotice();
    // Keep ordinary keys synchronous. An image holds later keys (including
    // Enter) until its path is accepted. Drop them if the upload fails.
    const newQueue = (): FrameQueue =>
      new FrameQueue((reason) => {
        burst.cancel();
        queue = newQueue();
        setUploading(false);
        fail(reason instanceof Error ? reason : Error(inputBusyMessage));
      }, 2 * pasteImageLimit);
    let queue = newQueue();
    const current = (token: string) =>
      !disposed &&
      !client.recovering &&
      lease === token &&
      client.listeners.has(stream);
    let hint: ReturnType<typeof bindViewerHint> | undefined;
    const sendInput = (
      data: string,
      binary: boolean,
      startedAt: number,
      hintToken?: string,
    ) => {
      if (!lease || !current(lease)) return;
      const token = lease;
      queue.push(data.length * 2, () => {
        if (!current(token)) return;
        void client
          .call(
            "input",
            {
              ...args,
              lease: token,
              ...(hint ? { hintVersion: hint.input() } : {}),
              ...(hintToken
                ? { hintToken }
                : { binary, data: bs && data === "\x7f" ? "\b" : data }),
            },
            startedAt,
          )
          .catch(fail);
      });
    };
    const burst = new RemoteInput((data, binary) => {
      sendInput(data, binary, burst.startedAt);
    });
    const pauseInput = () => {
      burst.cancel();
      queue.close();
      queue = newQueue();
      setUploading(false);
      hint?.clear();
    };
    client.inputPauses.add(pauseInput);
    const input = (data: string, binary = false) => {
      if (client.recovering) return;
      if (!data || !lease || disposed || (!binary && terminalReport(data)))
        return;
      hint?.clear();
      burst.push(data, binary);
    };
    el.addEventListener("paste", paste, true);
    function paste(e: ClipboardEvent) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (client.recovering) return;
      if (!lease) return warn();
      if (!e.clipboardData) return;
      const token = lease;
      const file = Array.from(e.clipboardData.files).find((f) =>
        f.type.startsWith("image/"),
      );
      const text = file ? "" : e.clipboardData.getData("text/plain");
      if (!file && !text) return;
      const beforePaste = queue;
      const enqueue = async () => {
        if (composing) await commitMacComposition(term, true);
        if (!current(token) || beforePaste !== queue) return;
        burst.flush();
        const target = { ...args, lease: token };
        const bracketedPaste = term.modes.bracketedPasteMode;
        if (file) {
          if (host) throw Error(sshPasteMessage);
          if (!file.size || file.size > pasteImageLimit)
            throw Error(pasteImageSizeMessage);
          if (!state.imagePaste)
            throw Error(
              "이미지를 붙여넣으려면 원격 기기의 Passport를 업데이트하세요.",
            );
          const owner = queue;
          const valid = () => owner === queue && current(token);
          queue.push(file.size, async () => {
            if (!valid()) return;
            setUploading(true);
            try {
              await pasteImage(client, target, file, bracketedPaste, valid);
            } finally {
              if (valid()) setUploading(false);
            }
          });
        } else {
          queue.push(pasteBytes(text), () => {
            if (current(token))
              void client
                .call("paste", {
                  ...target,
                  text,
                  bracketedPaste,
                  ...(hint ? { hintVersion: hint.input() } : {}),
                })
                .catch(fail);
          });
        }
      };
      void enqueue().catch(fail);
    }
    let draggingSlider = false;
    let requestedTop = false;
    const wheelLines = marginWheel();
    const pointerDown = (event: PointerEvent) => {
      dragging = true;
      draggingSlider =
        event.target instanceof Element &&
        !!event.target.closest(".scrollbar.vertical");
      requestedTop = false;
    };
    const pointerUp = () => {
      if (draggingSlider)
        requestedTop = term.buffer.active.viewportY === range.extra;
      draggingSlider = false;
      dragging = false;
    };
    const scroll = (event: WheelEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        !event.deltaY ||
        Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
        term.buffer.active.type !== "normal" ||
        term.modes.mouseTrackingMode !== "none"
      )
        return;
      requestedTop = event.deltaY < 0;
      if (requestedTop) history?.prioritize(2);
      if (event.target !== el || !term.element) return;
      // An oversized grid has its own outer scroll range. Let the browser
      // pan it to the edge first, even over the padding.
      if (
        event.deltaY < 0
          ? el.scrollTop > 0
          : el.scrollTop + el.clientHeight < el.scrollHeight - 1
      )
        return;
      const lines = wheelLines(
        event.deltaY,
        event.deltaMode,
        term.element.offsetHeight,
        term.rows + range.extra,
      );
      event.preventDefault();
      if (lines) term.scrollLines(lines);
    };
    const history = state.progressiveHistory
      ? watchHistory(
          client,
          { ...args, generation },
          {
            term,
            inserted(shift) {
              // SearchAddon caches lines by absolute row. Rebuild its index
              // from the selection already shifted with the live buffer.
              addon.dispose();
              addon = attachSearch();
              const y = term.buffer.normal.viewportY;
              const selection = term.getSelectionPosition();
              if (query.current) runSearch(query.current, false, true);
              if (selection) term.scrollToLine(y);
              else if (
                requestedTop &&
                y === shift + range.extra &&
                !query.current
              )
                term.scrollToLine(range.extra);
              requestedTop = false;
            },
            busy: () =>
              dragging || composing || performance.now() - compositionEnd < 40,
            progress: setHistoryStatus,
          },
        )
      : undefined;
    historyRef.current = history;
    const visibility =
      history &&
      new IntersectionObserver(([entry]) => {
        history.visible(entry.isIntersecting && entry.intersectionRatio > 0);
      });
    visibility?.observe(el);
    el.addEventListener("pointerdown", pointerDown);
    // xterm consumes wheel events inside the grid before they bubble.
    el.addEventListener("wheel", scroll, { capture: true, passive: false });
    window.addEventListener("pointerup", pointerUp);
    window.addEventListener("pointercancel", pointerUp);
    window.addEventListener("blur", pointerUp);
    term.onData((data) => input(data));
    term.onBinary((data) => input(data, true));
    term.textarea?.addEventListener("compositionstart", () => {
      if (!lease) warn();
      composing = true;
    });
    term.textarea?.addEventListener("compositionend", () => {
      composing = false;
      compositionEnd = performance.now();
    });
    term.buffer.onBufferChange((buffer) => {
      requestedTop = false;
      history?.need(buffer.type === "normal");
    });
    term.onScroll((y) => {
      if (y < term.buffer.active.baseY) history?.prioritize(2);
    });
    term.attachCustomKeyEventHandler((e) => {
      const hintToken = hint?.key(e);
      if (hintToken && lease && !composing) {
        e.preventDefault();
        e.stopPropagation();
        burst.flush();
        sendInput("", false, performance.now(), hintToken);
        return false;
      }
      if (composing && e.key === "Meta") return false;
      if (e.type === "keydown" && e.shiftKey && e.key === "Enter" && lease) {
        const current = lease;
        e.preventDefault();
        if (!composing) {
          input("\x1b\r");
          return false;
        }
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
    const setLease = (next?: string) => {
      if (next !== lease) {
        hint?.reset();
        setHiddenInput(false);
        burst.cancel();
        queue.close();
        queue = newQueue();
        setUploading(false);
      }
      lease = next;
      if (lease) {
        client.reclaimed.delete(id);
        clearNotice();
      }
      term.options.disableStdin = !lease;
      setInputState(lease ? "ready" : "preparing");
    };
    setHiddenInput(false);
    setInputState("preparing");
    clearNotice();
    const acquire = async () => {
      if (disposed || requesting || lease || !client.listeners.has(stream))
        return;
      requesting = true;
      clearNotice();
      setInputState("preparing");
      try {
        await client.take(id, stream);
      } catch (e) {
        if (disposed || !client.listeners.has(stream)) return;
        // Keep a refusal on the affected pane. A global error would linger
        // after a successful retry or hide an interrupted command warning.
        const paused =
          e instanceof Error && e.message
            ? e.message
            : "입력을 시작할 수 없습니다.";
        setInputState({ paused });
        warn(paused);
      } finally {
        requesting = false;
      }
    };
    resume.current = () => {
      if (disposed || !receivedScreen) return;
      term.focus();
      void acquire();
    };
    // Measure parsing plus the next frame opportunity. A write can contain
    // control sequences only and never fire onRender. Don't count idle time.
    let frame: number | undefined;
    let measuring = false;
    const writeOutput = (data: string) => {
      if (measuring || document.hidden) {
        term.write(data);
        return;
      }
      measuring = true;
      const start = performance.now();
      term.write(data, () => {
        if (disposed) return;
        frame = requestAnimationFrame(() => {
          measuring = false;
          if (!disposed && !document.hidden)
            client.diagnostics.peak("renderMs", performance.now() - start);
        });
      });
    };
    client.listeners.set(stream, (msg) => {
      if (disposed || msg.id !== id) return;
      switch (msg.kind) {
        case "screen":
          originalSize = appearanceFields.fontSize.safeParse(msg.fontSize).data;
          requestedTop = false;
          if (msg.readlineHints === true && !host && !hint)
            hint = bindViewerHint(term, el, () =>
              lease && current(lease) && !composing && !dragging
                ? lease
                : undefined,
            );
          // The host marks the watch ready before sending this frame.
          // Overlap the round trip with rendering history, once per stream.
          if (!receivedScreen) {
            receivedScreen = true;
            if (client.reclaimed.get(id) === generation)
              setInputState({ paused: reclaimed });
            else initialControl = acquire();
          }
          range.reset();
          term.resize(msg.cols, msg.rows);
          term.unicode.activeVersion = unicodeVersion(msg.unicode);
          bs = msg.backspace === "BS";
          term.write(msg.data, async () => {
            if (disposed) return;
            range.initial(msg.agent, msg.agentStart);
            fit();
            if (!history || !msg.moreHistory) return;
            // Give the initial control request (including a read-only result)
            // priority over the backfill on a busy multi-pane connection.
            await initialControl;
            if (!disposed && term.buffer.active.type === "normal")
              history.need(true);
          });
          break;
        case "history":
          history?.frame(msg);
          break;
        case "size":
          originalSize = appearanceFields.fontSize.safeParse(msg.fontSize).data;
          if (msg.cols === term.cols && msg.rows === term.rows) {
            fit();
            break;
          }
          hint?.clear();
          history?.resize();
          range.reset();
          term.resize(msg.cols, msg.rows);
          fit();
          break;
        case "output":
          hint?.clear();
          writeOutput(msg.data);
          break;
        case "hint":
          hint?.receive(msg);
          break;
        case "hidden-input":
          if (lease && msg.lease === lease && msg.id === id) {
            setHiddenInput(msg.active === true);
            hint?.clear();
          }
          break;
        case "control":
          setLease(msg.lease);
          setHiddenInput(!!msg.lease && msg.hiddenInput === true);
          if (!msg.lease) {
            client.reclaimed.set(id, generation);
            setInputState({ paused: reclaimed });
            warn(reclaimed);
          }
          break;
        case "retry":
          history?.need(false);
          setLease();
          if (attempt < 8)
            retry ??= setTimeout(() => {
              if (!disposed) setAttempt((n) => n + 1);
            }, 400);
          else
            error(Error("원격 화면이 준비되지 않았습니다. 탭을 다시 여세요."));
      }
    });
    void client
      .call("watch", {
        ...args,
        generation,
        history: true,
        progressive: !!history,
        readlineHints: !host,
      })
      .catch(fail);
    return () => {
      // A voluntary tab switch can drain to the old stream. A lost link
      // clears its listeners before React unmounts and must never replay.
      if (client.listeners.has(stream)) burst.flush();
      else burst.cancel();
      client.inputPauses.delete(pauseInput);
      queue.close();
      clearTimeout(retry);
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(noticeTimer);
      window.removeEventListener("keydown", blockedKey, true);
      disposed = true;
      hint?.dispose();
      visibility?.disconnect();
      history?.dispose();
      historyRef.current = undefined;
      el.removeEventListener("pointerdown", pointerDown);
      el.removeEventListener("wheel", scroll, true);
      window.removeEventListener("pointerup", pointerUp);
      window.removeEventListener("pointercancel", pointerUp);
      window.removeEventListener("blur", pointerUp);
      client.listeners.delete(stream);
      void client.call("unwatch", args).catch(() => {});
      el.removeEventListener("paste", paste, true);
      client.repaints.delete(repaint);
      resize.disconnect();
      updateAppearance.current = undefined;
      terminal.current = undefined;
      display.current = undefined;
      range.dispose();
      term.dispose();
    };
  }, [
    attempt,
    connected,
    generation,
    id,
    client,
    state.imagePaste,
    state.progressiveHistory,
    host?.id,
  ]);
  // Starting or exiting an agent must not reopen the terminal or its stream.
  useEffect(() => {
    const term = terminal.current?.term;
    const range = display.current;
    range?.agent(s?.activeAgent);
    if (s?.activeAgent && node.current && term && range)
      return watchAgentAlignment(node.current, term, range.align);
  }, [
    s?.activeAgent,
    attempt,
    connected,
    generation,
    id,
    client,
    state.imagePaste,
    state.progressiveHistory,
    host?.id,
  ]);
  useEffect(() => {
    historyRef.current?.prioritize(search !== null ? 2 : active === id ? 1 : 0);
  }, [
    active,
    id,
    search,
    attempt,
    connected,
    generation,
    client,
    state.imagePaste,
    state.progressiveHistory,
    host?.id,
  ]);
  useEffect(() => {
    const report = active === id ? onFit : undefined;
    updateAppearance.current?.(appearance, fitMode, report);
    return () => report?.();
  }, [
    appearance,
    fitMode,
    active,
    onFit,
    attempt,
    connected,
    generation,
    id,
    client,
    state.imagePaste,
    state.progressiveHistory,
    host?.id,
  ]);
  const title =
    s?.activeAgent === "claude"
      ? "Claude Code"
      : s?.activeAgent === "codex"
        ? "Codex"
        : host?.name || "로컬";
  const status = s?.status || "disconnected";
  return (
    <section
      data-pane={id}
      style={{ background: getTheme(appearance.theme).theme.background }}
      tabIndex={-1}
      onPointerDown={() => activate(id)}
      onFocus={() => activate(id)}
      onDragOver={(e) => {
        const types = e.dataTransfer.types;
        if (
          !state.layoutActions ||
          !types.includes(dragMime) ||
          types.includes(dragGroupMime) ||
          types.includes(dragNodeMime(id))
        )
          return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setEdge(dropEdge(e));
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node))
          setEdge(undefined);
      }}
      onDrop={(e) => {
        if (!state.layoutActions || !e.dataTransfer.types.includes(dragMime))
          return;
        e.preventDefault();
        setEdge(undefined);
        try {
          const source = JSON.parse(e.dataTransfer.getData(dragMime));
          if (
            tabs.some(
              (t) =>
                t.id === source.workspace &&
                panes(t.root).some((p) => p.id === source.node),
            )
          )
            void move(source.node, id, dropEdge(e));
        } catch {
          /* foreign drag */
        }
      }}
      className={
        "terminal-pane remote-pane" +
        (control ? " controlled" : "") +
        (active === id ? " focused" : "") +
        (focused === id ? " orbit-focused" : "")
      }
    >
      <header className="pane-header">
        <div
          className="pane-title"
          draggable={!!state.layoutActions}
          onDragStart={(e) => startLayoutDrag(e.dataTransfer, tab.id, pane)}
        >
          {privateInput ? (
            <KeyRound size={14} aria-label="숨김 입력" />
          ) : (
            <TerminalIcon size={14} />
          )}
          <strong data-tooltip={title}>
            {uploading ? <span role="status">이미지 전송 중…</span> : title}
          </strong>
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
        {connected && typeof inputState === "object" && (
          <button
            data-tooltip={inputState.paused}
            aria-description={inputState.paused}
            onClick={() => resume.current()}
          >
            입력 재개
          </button>
        )}
        {connected && inputState === "preparing" && (
          <span role="status">입력 준비 중…</span>
        )}
        <PaneActions
          onSearch={
            connected
              ? () => (search === null ? setSearch("") : closeSearch())
              : undefined
          }
          onSplit={() => setSplit(true)}
          onMove={state.layoutActions ? () => setMoving(true) : undefined}
          onDetach={
            tab.root.kind === "split"
              ? () => {
                  void changeLayout(client, tab, { kind: "detach", id })
                    .then((next) => {
                      if (next) select(next);
                    })
                    .catch(error);
                }
              : undefined
          }
          focused={focused === id}
          onFocus={() => focus(focused ? undefined : id)}
          onClose={() => setClosing(true)}
        />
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
      {closing && (
        <Modal title="터미널 닫기" onClose={() => setClosing(false)}>
          <p>원격 기기의 ‘{title}’ 터미널을 닫고 연결을 종료할까요?</p>
          <div className="modal-actions">
            <button onClick={() => setClosing(false)}>취소</button>
            <button
              className="danger filled"
              onClick={() => {
                setClosing(false);
                void client
                  .call("close", { id, generation, workspaceId: tab.id })
                  .catch(error);
              }}
            >
              확인
            </button>
          </div>
        </Modal>
      )}
      {split && (
        <OrbitSplit
          state={state}
          ssh={!!host}
          busy={busy}
          onClose={() => setSplit(false)}
          onSelect={(edge, hostId) => {
            setSplit(false);
            focus();
            add(id, edge, hostId);
          }}
        />
      )}
      {moving && (
        <MovePaneDialog
          pane={pane}
          tabs={tabs}
          hosts={state.hosts}
          onClose={() => setMoving(false)}
          onMove={(target, edge) => move(id, target, edge)}
        />
      )}
      {edge && <div className={"drop-zone " + edge}>여기에 놓아 분할</div>}
      <div
        className="remote-screen"
        ref={node}
        data-hidden-input={privateInput || undefined}
      />
      {historyStatus && !notice && (
        <div className="orbit-history-status" role="status">
          {historyStatus}
        </div>
      )}
      {notice && !control && (
        <div className="orbit-control-notice" role="status" aria-atomic="true">
          {notice}
        </div>
      )}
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
            {status === "connecting" ? "연결 중…" : "연결"}
          </button>
        </div>
      )}
    </section>
  );
}

function OrbitSplit({
  state,
  ssh,
  busy,
  onSelect,
  onClose,
}: {
  state: RemoteWorkspace;
  ssh: boolean;
  busy: boolean;
  onClose: () => void;
  onSelect: (edge: "right" | "bottom", hostId?: string) => void;
}) {
  const [direction, setDirection] = useState<"horizontal" | "vertical">(
      "horizontal",
    ),
    [remote, setRemote] = useState(ssh),
    [query, setQuery] = useState("");
  const hosts = state.hosts.filter(
    (h) =>
      h.protocol === "ssh" &&
      h.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const edge = direction === "horizontal" ? "right" : "bottom";
  return (
    <Modal
      title="터미널 분할"
      className="terminal-chooser-modal"
      onClose={onClose}
    >
      <SplitDirection value={direction} onChange={setDirection} />
      <div className="segmented" role="group" aria-label="터미널 종류">
        <button aria-pressed={!remote} onClick={() => setRemote(false)}>
          로컬
        </button>
        <button aria-pressed={remote} onClick={() => setRemote(true)}>
          SSH
        </button>
      </div>
      {remote ? (
        <>
          <label>
            연결할 호스트 검색
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="이름"
            />
          </label>
          <div className="connection-chooser">
            {hosts.map((h) => (
              <button
                key={h.id}
                disabled={busy}
                onClick={() => onSelect(edge, h.id)}
              >
                <strong>{h.name}</strong>
                <small>SSH</small>
              </button>
            ))}
            {!hosts.length && (
              <p className="hint">
                {query
                  ? "검색 결과가 없습니다."
                  : "원격 기기에 저장된 SSH 호스트가 없습니다."}
              </p>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="hint">
            원격 기기의 기본 셸과 시작 폴더로 터미널을 엽니다.
          </p>
          <div className="modal-actions">
            <button onClick={onClose}>취소</button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => onSelect(edge)}
            >
              로컬 터미널 열기
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
