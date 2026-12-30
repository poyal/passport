import { Terminal } from "@xterm/xterm";
import type { agentBoundary } from "./agent-history";
import { FitAddon } from "@xterm/addon-fit";
import { SerializeAddon } from "@xterm/addon-serialize";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { configureTerminalUnicode, unicodeVersion } from "./terminal-unicode";
import {
  terminalScrollback,
  type ShellId,
  type UnicodeWidth,
} from "../shared/terminal-config";
import { highlightTerminal } from "./highlights";
import {
  shortcutMatch,
  managedTerminalKey,
  macCompositionAction,
  type ShortcutPlatform,
} from "../shared/shortcuts";
import type { PassportDocument, TerminalSnapshot } from "../shared/model";
import { SearchAddon } from "@xterm/addon-search";
import type { Appearance } from "../shared/model";
import { getTheme } from "../shared/themes";
import { api } from "./api";
import { availableFont, terminalFontFamily } from "../shared/fonts";
import { loadTerminalFont } from "./fonts";
import { PasteQueue } from "../shared/paste";
import {
  InputBudget,
  pasteBytes,
  type InputStatus,
} from "../shared/terminal-input";
import { readControlText } from "../shared/terminal-control";
import { resumeScreenLimit, type ResumeScreen } from "../shared/session-resume";
import { bindTerminalMouse } from "./terminal-mouse";
import {
  commitMacComposition,
  orderCompositionInput,
} from "./terminal-composition";
import { bindPromptEditor } from "./prompt-edit";
import { bindReadlineHint } from "./readline-hint";
type Entry = {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  element: HTMLDivElement;
  resize?: ResizeObserver;
  disposeMouse?: () => void;
  editor?: ReturnType<typeof bindPromptEditor>;
  hint?: ReturnType<typeof bindReadlineHint>;
  localShell?: string;
  activeAgent?: "claude" | "codex";
  agentStart?: ReturnType<typeof agentBoundary>;
  connected: boolean;
  connectionRevision: number;
  sessionInstanceId?: string;
  unicodeWidth: UnicodeWidth;
  pasteQueue: PasteQueue;
  inputRequests: Map<string, InputStatus>;
  serialize: SerializeAddon;
  appearance?: Appearance;
  appearanceKey?: string;
  fontReady?: boolean;
  highlights?: ReturnType<typeof highlightTerminal>;
  backspace: "DEL" | "BS";
  physicalKey?: string;
  composing: boolean;
  hydrating?: boolean;
  hydrationRevision?: number;
  checkpointReady?: boolean;
  transferring?: boolean;
};
export const terminals = new Map<string, Entry>();
const pasteBudget = new InputBudget();
export function updateTerminalInput(event: InputStatus) {
  const entry = terminals.get(event.id);
  if (!entry || entry.sessionInstanceId !== event.generation) return;
  if (event.status === "queued" || event.status === "sending")
    entry.inputRequests.set(event.requestId, event);
  else entry.inputRequests.delete(event.requestId);
  window.dispatchEvent(
    new CustomEvent("passport-input-changed", { detail: event.id }),
  );
}
export async function sendTerminalPaste(
  id: string,
  text: string,
  generation?: string,
) {
  const entry = terminals.get(id);
  if (
    !entry?.connected ||
    entry.hydrating ||
    entry.transferring ||
    !entry.sessionInstanceId ||
    (generation && generation !== entry.sessionInstanceId)
  )
    throw new Error("붙여넣기 대상 터미널 연결이 변경되었습니다.");
  const release = pasteBudget.reserve(id, pasteBytes(text));
  entry.hint?.clear();
  try {
    await api.call("session.paste", {
      id,
      text,
      sessionInstanceId: entry.sessionInstanceId,
      bracketedPaste: entry.term.modes.bracketedPasteMode,
    });
  } finally {
    release();
  }
}
let settings: PassportDocument["settings"] | undefined;
let platform: ShortcutPlatform | undefined;
let installedFonts: string[] = [];
const warnedFonts = new Set<string>();
export function setTerminalFonts(fonts: string[]) {
  installedFonts = fonts;
}
let broadcast: string[] = [];
export function setBroadcast(ids: string[]) {
  broadcast = ids;
  for (const id of ids) terminals.get(id)?.hint?.clear();
}
export function setTerminalSettings(
  value: PassportDocument["settings"],
  os: ShortcutPlatform,
) {
  settings = value;
  platform = os;
  for (const [id, e] of terminals)
    if (e.appearance) applyAppearance(id, e.appearance);
}
export function configurePane(id: string, backspace: "DEL" | "BS") {
  ensureTerminal(id).backspace = backspace;
}
let pasteHandler: (
  text: string,
  ids: string[],
  sessionInstanceId?: string,
) => void | Promise<void> = () => {};
let errorHandler: (error: unknown) => void = () => {};
export type TerminalMenuRequest = {
  id: string;
  x: number;
  y: number;
  selection: string;
  canPaste: boolean;
  canClearPrompt: boolean;
  clearPrompt(): void;
  valid(): boolean;
  copy(): void;
  paste(): void;
  focus(): void;
};
let menuHandler: (request: TerminalMenuRequest) => void = () => {};
export function configureTerminals(
  paste: typeof pasteHandler,
  error: typeof errorHandler,
  menu: typeof menuHandler,
) {
  pasteHandler = paste;
  errorHandler = error;
  menuHandler = menu;
}
export function ensureTerminal(id: string) {
  const existing = terminals.get(id);
  if (existing) return existing;
  const openLink = (event: MouseEvent, url: string) => {
    if (event.defaultPrevented) return;
    void api.call("terminal.link", { id, url }).catch(errorHandler);
  };
  const term = new Terminal({
    cursorBlink: false,
    cursorStyle: "block",
    cursorInactiveStyle: "outline",
    fontFamily: '"JetBrains Mono", monospace',
    fontSize: 14,
    lineHeight: 1.2,
    scrollback: terminalScrollback,
    allowProposedApi: true,
    theme: getTheme("mocha").theme,
    convertEol: false,
    linkHandler: {
      activate: openLink,
    },
  });
  configureTerminalUnicode(term);
  const fit = new FitAddon(),
    search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  term.loadAddon(new WebLinksAddon(openLink));
  const serialize = new SerializeAddon();
  term.loadAddon(serialize);
  const element = document.createElement("div");
  element.className = "terminal-surface";
  const entry: Entry = {
    term,
    fit,
    search,
    serialize,
    element,
    connected: false,
    unicodeWidth: "unicode11",
    connectionRevision: 0,
    pasteQueue: new PasteQueue(pasteBudget, id),
    inputRequests: new Map(),
    backspace: "DEL",
    composing: false,
  };
  entry.highlights = highlightTerminal(
    term,
    () => entry.appearance,
    () => settings?.customThemes || [],
  );
  terminals.set(id, entry);
  const sendEdit = (data: string, sessionInstanceId: string) => {
    entry.hint?.clear();
    void api
      .call("session.input", { id, data, sessionInstanceId })
      .catch(errorHandler);
  };
  const editor = (entry.editor = bindPromptEditor(
    term,
    element,
    () => ({
      generation: entry.sessionInstanceId,
      ready:
        entry.connected &&
        !entry.hydrating &&
        !entry.transferring &&
        !entry.composing,
      local: !!entry.localShell,
      shell: entry.localShell,
      agent: entry.activeAgent,
    }),
    sendEdit,
  ));
  if (platform !== "darwin")
    entry.hint = bindReadlineHint(
      term,
      element,
      editor,
      () =>
        platform === "win32" &&
        entry.localShell === "passport-bash" &&
        !broadcast.includes(id),
      (draft, sessionInstanceId) =>
        api.call("session.suggest", { id, draft, sessionInstanceId }),
      sendEdit,
    );
  let compositionEnd: ReturnType<typeof setTimeout> | undefined;
  // The IME can open a composition before it has any text to commit.
  let hasMarkedText = false;
  element.addEventListener(
    "compositionstart",
    (event) => {
      clearTimeout(compositionEnd);
      compositionEnd = undefined;
      hasMarkedText = !!event.data;
      entry.composing = true;
    },
    true,
  );
  element.addEventListener(
    "compositionupdate",
    (event) => {
      hasMarkedText = !!event.data;
    },
    true,
  );
  element.addEventListener(
    "compositionend",
    (event) => {
      hasMarkedText = !!event.data;
      clearTimeout(compositionEnd);
      compositionEnd = setTimeout(() => {
        compositionEnd = undefined;
        hasMarkedText = false;
        entry.composing = false;
      }, 0);
    },
    true,
  );
  term.onKey(({ key }) => {
    entry.physicalKey = key;
  });
  term.onData((data) => {
    if (!data || !entry.connected || entry.hydrating) return;
    if (data === "\x03") entry.pasteQueue.cancel();
    const physicalKey = entry.physicalKey === data;
    entry.physicalKey = undefined;
    if (entry.backspace === "BS" && data === "\x7f") data = "\b";
    // Only a physical key/composition can fan out. Device status reports and paste stay at their source.
    if (
      broadcast.includes(id) &&
      (physicalKey || (entry.composing && !data.includes("\x1b"))) &&
      !data.startsWith("\x1b[200~")
    )
      void api
        .call("session.broadcast", { source: id, ids: broadcast, data })
        .catch(errorHandler);
    else
      void api
        .call("session.input", {
          id,
          data,
        })
        .catch(errorHandler);
  });
  term.onBinary((data) => {
    if (entry.connected && !entry.hydrating)
      void api
        .call("session.input", { id, data, binary: true })
        .catch(errorHandler);
  });
  term.onResize(({ cols, rows }) => {
    if (
      !entry.connected ||
      entry.hydrating ||
      entry.transferring ||
      !entry.sessionInstanceId
    )
      return;
    void api
      .call("session.resize", {
        id,
        cols,
        rows,
        generation: entry.sessionInstanceId,
      })
      .catch(errorHandler);
  });
  const finishComposition = () =>
    platform === "darwin" && entry.composing && hasMarkedText
      ? commitMacComposition(term, compositionEnd === undefined)
      : undefined;
  const readPaste = () => {
    if (!entry.connected || entry.hydrating || entry.transferring) return;
    const revision = entry.connectionRevision;
    const commit = finishComposition();
    void entry.pasteQueue.enqueue(
      async () => {
        const [clipboard] = await Promise.all([
          api.call("clipboard.terminal", { id }),
          commit,
        ]);
        return clipboard;
      },
      () =>
        terminals.get(id) === entry &&
        entry.connected &&
        !entry.hydrating &&
        entry.connectionRevision === revision,
      (value) => {
        if (value.kind !== "empty")
          return pasteHandler(value.text, [id], entry.sessionInstanceId);
      },
      errorHandler,
    );
  };
  const openMenu = (x: number, y: number) => {
    const selection = term.getSelection();
    const revision = entry.connectionRevision;
    const prompt = editor.prompt();
    menuHandler({
      id,
      x,
      y,
      selection,
      canPaste: entry.connected && !entry.hydrating && !entry.transferring,
      canClearPrompt: editor.available(),
      clearPrompt: () => {
        if (entry.connectionRevision === revision && prompt === editor.prompt())
          editor.apply("clearPrompt");
      },
      valid: () =>
        terminals.get(id) === entry &&
        !entry.transferring &&
        entry.connectionRevision === revision &&
        element.isConnected &&
        element.getClientRects().length > 0,
      copy: () => {
        if (selection)
          void api
            .call("clipboard.write", { text: selection })
            .catch(errorHandler);
      },
      paste: readPaste,
      focus: () => term.focus(),
    });
  };
  let suppressNativePaste = false;
  term.attachCustomKeyEventHandler((event) => {
    if (!settings || !platform) return true;
    if (entry.hint?.key(event)) {
      event.preventDefault();
      event.stopPropagation();
      return false;
    }
    const composing =
      event.isComposing || entry.composing || event.keyCode === 229;
    // xterm otherwise finalizes marked text on the Command keydown, before
    // AppKit delivers the shortcut and its own compositionend.
    if (composing && platform === "darwin" && event.key === "Meta")
      return false;
    const imeAction =
      composing && platform === "darwin" && hasMarkedText
        ? macCompositionAction(event, settings.shortcuts.darwin)
        : undefined;
    if (composing && !imeAction) return true;
    if (
      event.key === "ContextMenu" ||
      (event.key === "F10" && event.shiftKey)
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "keydown" && !event.repeat) {
        const rect = element.getBoundingClientRect();
        openMenu(rect.left + 16, rect.top + 16);
      }
      return false;
    }
    const mac = platform === "darwin";
    const keys = settings.shortcuts[platform];
    let action =
      imeAction ??
      (
        [
          "copy",
          "paste",
          "interrupt",
          "eof",
          "suspend",
          "cliImage",
          "newline",
          "deleteToLineStart",
          "clearPrompt",
        ] as const
      ).find((action) => shortcutMatch(event, keys[action], mac));
    if (action === "deleteToLineStart" || action === "clearPrompt") {
      if (!editor.canApply(action)) return true;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "keydown" && !event.repeat) editor.apply(action);
      return false;
    }
    // Windows copy follows the terminal convention: without a selection Ctrl+C
    // interrupts. Keep custom copy keys and explicitly disabled bindings intact.
    if (
      action === "copy" &&
      !mac &&
      !term.hasSelection() &&
      shortcutMatch(event, "Ctrl+C", false)
    )
      action = "interrupt";
    if (action || managedTerminalKey(event, platform)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.type !== "keydown" || event.repeat) return false;
      if (action === "copy" && term.hasSelection()) {
        void api
          .call("clipboard.write", { text: term.getSelection() })
          .catch(errorHandler);
        if (!mac) term.clearSelection();
      } else if (action === "paste") {
        suppressNativePaste = true;
        setTimeout(() => {
          suppressNativePaste = false;
        }, 0);
        readPaste();
      } else if (
        action &&
        action !== "copy" &&
        entry.connected &&
        !entry.hydrating
      ) {
        const data = {
          interrupt: "\x03",
          eof: "\x04",
          suspend: "\x1a",
          cliImage: mac ? "\x16" : "\x1bv",
          newline: "\x1b[13;2u",
        }[action];
        // Control actions and CLI image input belong to this pane, even during broadcast.
        if (data === "\x03") entry.pasteQueue.cancel();
        const sessionInstanceId = entry.sessionInstanceId;
        const write = () =>
          api
            .call("session.input", { id, data, sessionInstanceId })
            .catch(errorHandler);
        const commit = action === "newline" && finishComposition();
        if (commit)
          void commit.then(() => {
            if (
              entry.connected &&
              !entry.hydrating &&
              !entry.transferring &&
              terminals.get(id) === entry &&
              entry.sessionInstanceId === sessionInstanceId
            )
              void write();
          });
        else void write();
      }
      return false;
    }
    return true;
  });
  element.addEventListener(
    "paste",
    (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!suppressNativePaste) readPaste();
    },
    true,
  );
  element.addEventListener(
    "mousedown",
    () => {
      if (platform === "darwin")
        term.options.macOptionClickForcesSelection =
          term.modes.mouseTrackingMode !== "none";
    },
    true,
  );
  entry.disposeMouse = bindTerminalMouse(
    element,
    () => term.modes.mouseTrackingMode !== "none",
    openMenu,
  );
  return entry;
}

export function dropTerminalFiles(id: string, files: File[]) {
  const entry = terminals.get(id);
  if (
    !entry?.connected ||
    entry.hydrating ||
    entry.transferring ||
    !entry.sessionInstanceId
  ) {
    errorHandler(new Error("로컬 터미널에 연결한 뒤 파일·폴더를 드롭하세요."));
    return;
  }
  const revision = entry.connectionRevision;
  const sessionInstanceId = entry.sessionInstanceId;
  // Resolve the File objects synchronously in preload before the drop event ends.
  const prepared = api.prepareTerminalDrop({ id, files, sessionInstanceId });
  void entry.pasteQueue.enqueue(
    () => prepared,
    () =>
      terminals.get(id) === entry &&
      entry.connected &&
      !entry.hydrating &&
      !entry.transferring &&
      entry.connectionRevision === revision &&
      entry.sessionInstanceId === sessionInstanceId &&
      entry.element.isConnected,
    (value) => pasteHandler(value.text, [id], value.sessionInstanceId),
    errorHandler,
    262144,
  );
}
export function setTerminalTransfer(ids: string[], active: boolean) {
  for (const id of ids) {
    const entry = terminals.get(id);
    if (entry) {
      entry.transferring = active;
      entry.hint?.clear();
      entry.connectionRevision++;
      entry.pasteQueue.cancel();
    }
  }
  window.dispatchEvent(
    new CustomEvent("passport-terminal-transfer", { detail: { ids, active } }),
  );
}
export function fitTerminalGrid(entry: Entry) {
  const { element } = entry;
  if (!element.isConnected || entry.hydrating || entry.transferring) return;
  const hidden = !!element.closest(".view[hidden]");
  if (hidden) element.classList.add("measuring");
  try {
    if (element.clientWidth > 50 && element.clientHeight > 50) entry.fit.fit();
  } finally {
    if (hidden) element.classList.remove("measuring");
  }
}

export function attachTerminal(
  id: string,
  container: HTMLElement,
  appearance: Appearance,
) {
  const entry = ensureTerminal(id);
  container.append(entry.element);
  if (!entry.term.element) {
    entry.term.open(entry.element);
    orderCompositionInput(entry.term);
  }
  applyAppearance(id, appearance);
  entry.resize?.disconnect();
  const fit = () => {
    if (
      terminals.get(id) === entry &&
      entry.element.parentElement === container &&
      container.isConnected &&
      container.clientWidth > 50 &&
      container.clientHeight > 50
    ) {
      if (!entry.hydrating) entry.fit.fit();
    }
  };
  entry.resize = new ResizeObserver(fit);
  const observer = entry.resize;
  observer.observe(container);
  const frame = requestAnimationFrame(fit);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    if (entry.element.parentElement === container) entry.element.remove();
  };
}
export function applyAppearance(id: string, a: Appearance) {
  const e = terminals.get(id);
  if (!e) return;
  const theme = getTheme(a.theme, settings?.customThemes).theme;
  const family = availableFont(a.font, installedFonts);
  const appearanceKey = JSON.stringify([a, theme, family]);
  e.appearance = a;
  if (e.appearanceKey === appearanceKey) return;
  e.appearanceKey = appearanceKey;
  e.fontReady = false;
  e.term.options.theme = theme;
  e.term.options.lineHeight = a.lineHeight;
  e.term.options.letterSpacing = a.letterSpacing;
  e.term.options.fontWeight = a.fontWeight;
  e.term.options.cursorStyle = a.cursorStyle;
  e.term.options.cursorBlink = a.cursorBlink;
  e.highlights?.refresh();
  if (
    family.toLowerCase() !== a.font.toLowerCase() &&
    !warnedFonts.has(a.font)
  ) {
    warnedFonts.add(a.font);
    errorHandler(`설치되지 않은 글꼴 ${a.font} 대신 ${family}를 사용합니다.`);
  }
  const applyFont = (loadedFamily: string) => {
    if (terminals.get(id) !== e || e.appearanceKey !== appearanceKey) return;
    const { cols, rows } = e.term;
    const changed = e.term.options.fontSize !== a.fontSize;
    e.term.options.fontFamily = terminalFontFamily(loadedFamily);
    e.term.options.fontSize = a.fontSize;
    e.fontReady = true;
    fitTerminalGrid(e);
    // A simultaneous layout change can leave the cell count unchanged.
    if (changed && cols === e.term.cols && rows === e.term.rows)
      e.element.dispatchEvent(new Event("passport-font-size"));
    e.term.refresh(0, e.term.rows - 1);
  };
  void loadTerminalFont(family, a.fontWeight === "bold")
    .then(() => applyFont(family))
    .catch(() => {
      applyFont("JetBrains Mono");
      if (!warnedFonts.has(family)) {
        warnedFonts.add(family);
        errorHandler(
          new Error(`${family} 글꼴을 불러오지 못해 기본 글꼴을 사용합니다.`),
        );
      }
    });
}
export function disposeMissing(ids: Set<string>) {
  for (const [id, e] of terminals) {
    if (!ids.has(id)) {
      e.pasteQueue.cancel();
      e.resize?.disconnect();
      e.disposeMouse?.();
      e.hint?.dispose();
      e.editor?.dispose();
      e.highlights?.dispose();
      e.term.dispose();
      e.element.remove();
      terminals.delete(id);
    }
  }
}

export async function inspectControlTerminal(
  request: import("../shared/terminal-control").ControlInspectionRequest,
): Promise<import("../shared/terminal-control").ControlInspection> {
  const entry = terminals.get(request.paneId);
  const base = {
    requestId: request.requestId,
    paneId: request.paneId,
    sessionId: request.sessionId,
  };
  if (!entry) return { ...base, error: "NOT_READY" };
  await new Promise<void>((resolve) => entry.term.write("", resolve));
  if (
    terminals.get(request.paneId) !== entry ||
    (entry.sessionInstanceId ?? null) !== request.sessionId
  )
    return { ...base, error: "SESSION_CHANGED" };
  if (entry.hydrating || entry.transferring)
    return { ...base, error: "MOVING" };
  const buffer = entry.term.buffer.active;
  return {
    ...base,
    bracketedPaste: entry.term.modes.bracketedPasteMode,
    backspace: entry.backspace,
    ...(request.lines !== undefined
      ? { ...readControlText(buffer, request.lines), buffer: buffer.type }
      : {}),
  };
}

export async function serializeTerminals(
  ids: string[],
  _appearance?: unknown,
): Promise<TerminalSnapshot[]> {
  return Promise.all(
    ids.map(
      (id) =>
        new Promise<TerminalSnapshot>((resolve) => {
          const e = ensureTerminal(id);
          e.term.write("", () =>
            resolve({
              id,
              sessionInstanceId: e.sessionInstanceId,
              data: e.serialize.serialize({ scrollback: terminalScrollback }),
              cols: e.term.cols,
              rows: e.term.rows,
              appearance: e.appearance,
              unicodeWidth: e.unicodeWidth,
            }),
          );
        }),
    ),
  );
}
export function hydrateTerminals(snapshots: TerminalSnapshot[]) {
  for (const s of snapshots) {
    const e = ensureTerminal(s.id);
    const hydration = (e.hydrationRevision = (e.hydrationRevision ?? 0) + 1);
    e.connected = false;
    e.hydrating = true;
    e.hint?.clear();
    e.editor?.reset();
    e.checkpointReady = false;
    e.sessionInstanceId = s.sessionInstanceId;
    e.term.resize(s.cols, s.rows);
    e.term.reset();
    setTerminalUnicode(s.id, s.unicodeWidth ?? "unicode11");
    e.term.write(s.data, () => {
      if (
        terminals.get(s.id) !== e ||
        e.hydrationRevision !== hydration ||
        e.sessionInstanceId !== s.sessionInstanceId
      )
        return;
      e.hydrating = false;
      e.checkpointReady = true;
      if (e.element.clientWidth > 50 && e.element.clientHeight > 50)
        e.fit.fit();
    });
  }
}

export async function checkpointTerminal(
  id: string,
): Promise<ResumeScreen | undefined> {
  const e = terminals.get(id);
  // A renderer reload creates an empty terminal before reconnecting. It must
  // not replace the saved screen until output or a restored snapshot arrives.
  if (!e || !e.checkpointReady || e.hydrating || e.transferring) return;
  const revision = e.connectionRevision;
  await new Promise<void>((resolve) => e.term.write("", resolve));
  if (
    terminals.get(id) !== e ||
    e.connectionRevision !== revision ||
    e.hydrating ||
    e.transferring
  )
    return;
  const serialize = (lines: number) =>
    e.serialize.serialize({
      scrollback: lines,
      excludeAltBuffer: true,
      excludeModes: true,
    });
  let lines = terminalScrollback,
    data = serialize(lines);
  while (
    new TextEncoder().encode(data).length > resumeScreenLimit &&
    lines > 0
  ) {
    lines = Math.floor(lines / 2);
    data = serialize(lines);
  }
  if (new TextEncoder().encode(data).length > resumeScreenLimit) data = "";
  return {
    id,
    data,
    cols: e.term.cols,
    rows: e.term.rows,
    unicodeWidth: e.unicodeWidth,
  };
}

export async function restoreTerminal(
  screen: ResumeScreen,
  cancelled: () => boolean,
  shell?: ShellId,
) {
  const e = ensureTerminal(screen.id);
  const revision = e.connectionRevision;
  await new Promise<void>((resolve) => e.term.write("", resolve));
  if (
    cancelled() ||
    terminals.get(screen.id) !== e ||
    e.connectionRevision !== revision ||
    e.transferring
  )
    return;
  const hydration = (e.hydrationRevision = (e.hydrationRevision ?? 0) + 1);
  e.connected = false;
  e.hydrating = true;
  e.hint?.clear();
  e.editor?.reset();
  e.checkpointReady = false;
  const { cols, rows } = e.term;
  e.term.reset();
  setTerminalUnicode(screen.id, screen.unicodeWidth ?? "unicode11");
  e.term.resize(screen.cols, screen.rows);
  const current = () =>
    terminals.get(screen.id) === e && e.hydrationRevision === hydration;
  const interrupted = () =>
    cancelled() || e.connectionRevision !== revision || e.transferring;
  const write = (data: string) =>
    new Promise<void>((resolve) => e.term.write(data, resolve));
  const divider = "\x1b[0m\r\n── 이전 세션 출력 · 새 연결 ──\r\n";
  if (shell === "passport-bash") {
    await write(screen.data);
    if (current() && !interrupted()) {
      // ConPTY addresses rows relative to a fresh viewport. Keep
      // even lines below the saved cursor in scrollback before their probes.
      const buffer = e.term.buffer.normal;
      let last = e.term.rows - 1;
      while (
        last > buffer.cursorY &&
        !buffer.getLine(buffer.baseY + last)?.translateToString(true)
      )
        last--;
      await write(
        `\x1b[${last + 1};1H` +
          divider +
          "\n".repeat(e.term.rows - 1) +
          "\x1b[H",
      );
    }
  } else await write(screen.data + divider);
  if (current()) {
    if (interrupted()) {
      e.hydrating = false;
      if (
        !e.transferring &&
        e.element.clientWidth > 50 &&
        e.element.clientHeight > 50
      )
        e.fit.fit();
      return;
    }
    e.term.resize(cols, rows);
    e.hydrating = false;
    e.checkpointReady = true;
    // Layout/font loading may have changed while xterm parsed the snapshot.
    if (e.element.clientWidth > 50 && e.element.clientHeight > 50) e.fit.fit();
  }
}

export function setTerminalUnicode(id: string, mode: UnicodeWidth) {
  const entry = ensureTerminal(id);
  if (entry.unicodeWidth === mode) return;
  // A new width policy cannot safely reuse scrollback parsed with the old one.
  entry.term.reset();
  entry.term.unicode.activeVersion = unicodeVersion(mode);
  entry.unicodeWidth = mode;
}
