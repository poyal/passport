import {
  SplitDirection,
  SplitLayout,
  MovePaneDialog,
  PaneActions,
  WorkspaceConnections,
  TerminalSearch,
} from "./WorkspaceChrome";
import { shortcutMatch, shortcutPlatform } from "../shared/shortcuts";
import { FontPicker } from "./FontPicker";
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type CSSProperties,
} from "react";
import {
  Terminal as TerminalIcon,
  KeyRound,
  X,
  Unplug,
  Search,
  Palette,
  Braces,
  Plus,
  Copy,
  Trash2,
  Wrench,
  Save,
  FilePlus2,
  Ban,
} from "lucide-react";
import type {
  Appearance,
  Layout,
  Pane,
  Snippet,
  Workspace,
} from "../shared/model";
import {
  panes,
  replaceNode,
  removeNode,
  insertSplit,
  moveLayout,
} from "../shared/layout";
import { paneHost, effectiveHost } from "../shared/advanced";
import { WorkspaceOperations, ExecuteCommand } from "./Advanced";
import { configurePane, dropTerminalFiles } from "./terminals";
import { sshFileDropMessage } from "../shared/paste";
import { TerminalDisplayFields, TerminalThemeList } from "./TerminalDisplay";
import { getTheme } from "../shared/themes";
import { useApp } from "./context";
import { api, uuid } from "./api";
import { attachTerminal, applyAppearance, terminals } from "./terminals";
import { TerminalChooser, type TerminalChoice } from "./TerminalSetup";
import { IconButton, Modal, Empty, ToggleField } from "./components";
import {
  dragMime,
  dragGroupMime,
  dragNodeMime,
  startLayoutDrag,
  dropEdge,
  type Edge,
} from "./layout-drag";
function TerminalInputProgress({ id }: { id: string }) {
  const [, changed] = useState(0);
  useEffect(() => {
    const listener = (event: Event) => {
      if ((event as CustomEvent<string>).detail === id)
        changed((value) => value + 1);
    };
    window.addEventListener("passport-input-changed", listener);
    return () => window.removeEventListener("passport-input-changed", listener);
  }, [id]);
  const requests = [...(terminals.get(id)?.inputRequests.values() ?? [])];
  if (!requests.length) return null;
  const active = requests.find((request) => request.status === "sending");
  return (
    <div className="connection-banner terminal-input-progress" role="status">
      <span>
        {active
          ? `붙여넣기 전송 중 · ${Math.floor((active.bytes / Math.max(1, active.total)) * 100)}%`
          : "붙여넣기 대기 중"}
        {requests.length > 1 && ` · ${requests.length - 1}개 대기`} · Ctrl+C로
        취소
      </span>
    </div>
  );
}
function Leaf({
  pane,
  workspace,
  maximized,
  setMaximized,
}: {
  pane: Pane;
  workspace: Workspace;
  maximized: string | null;
  setMaximized: (id: string | null) => void;
}) {
  const app = useApp(),
    host = paneHost(app.document, pane, app.boot.profiles);
  const container = useRef<HTMLDivElement>(null);
  const dropBody = useRef<HTMLDivElement>(null);
  const [fileHover, setFileHover] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [edge, setEdge] = useState<Edge | null>(null),
    [search, setSearch] = useState<string | null>(null),
    [searchResults, setSearchResults] = useState({
      resultIndex: -1,
      resultCount: 0,
    }),
    [split, setSplit] = useState(false),
    [environment, setEnvironment] = useState(false),
    [reconfigure, setReconfigure] = useState(false),
    [splitDirection, setSplitDirection] = useState<"horizontal" | "vertical">(
      "horizontal",
    ),
    [moving, setMoving] = useState(false);
  const status = app.sessionStates[pane.id]?.status ?? "disconnected";
  const localPath = pane.local
    ? app.sessionStates[pane.id]?.currentCwd ||
      app.sessionStates[pane.id]?.environment?.cwd ||
      pane.local.cwd ||
      app.document.settings.terminal.cwd ||
      app.boot.home
    : undefined;
  const hiddenInput =
    status === "connected" && app.sessionStates[pane.id]?.hiddenInput === true;
  const dropError = !pane.local
    ? sshFileDropMessage
    : moving || transferring || terminals.get(pane.id)?.hydrating
      ? "패널 이동을 마친 뒤 파일·폴더를 드롭하세요."
      : status !== "connected"
        ? "로컬 터미널에 연결한 뒤 파일·폴더를 드롭하세요."
        : null;
  const isFileDrag = (event: DragEvent) =>
    !event.dataTransfer.types.includes(dragMime) &&
    event.dataTransfer.types.includes("Files");
  useEffect(() => {
    const transfer = (event: Event) => {
      const { ids, active } = (
        event as CustomEvent<{ ids: string[]; active: boolean }>
      ).detail;
      if (ids.includes(pane.id)) {
        setTransferring(active);
        setFileHover(false);
      }
    };
    window.addEventListener("passport-terminal-transfer", transfer);
    return () =>
      window.removeEventListener("passport-terminal-transfer", transfer);
  }, [pane.id]);
  useEffect(() => {
    const clear = () => {
      setFileHover(false);
      setEdge(null);
    };
    const over = (event: globalThis.DragEvent) => {
      if (
        !(event.target instanceof Node) ||
        !dropBody.current?.contains(event.target)
      )
        clear();
    };
    const leave = (event: globalThis.DragEvent) => {
      if (event.relatedTarget instanceof Node) {
        if (!dropBody.current?.contains(event.relatedTarget)) clear();
        return;
      }
      // Native drags may omit relatedTarget when crossing xterm children.
      const rect = dropBody.current?.getBoundingClientRect();
      if (
        !rect ||
        event.clientX < rect.left ||
        event.clientX >= rect.right ||
        event.clientY < rect.top ||
        event.clientY >= rect.bottom
      )
        clear();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") clear();
    };
    window.addEventListener("blur", clear);
    window.addEventListener("dragend", clear, true);
    window.addEventListener("drop", clear, true);
    window.addEventListener("dragover", over, true);
    window.addEventListener("dragleave", leave);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("blur", clear);
      window.removeEventListener("dragend", clear, true);
      window.removeEventListener("drop", clear, true);
      window.removeEventListener("dragover", over, true);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("keydown", key, true);
    };
  }, []);
  useEffect(() => {
    const handler = (e: Event) => {
      if ((e as CustomEvent).detail === pane.id) setSearch("");
    };
    window.addEventListener("passport-search", handler);
    return () => window.removeEventListener("passport-search", handler);
  }, [pane.id]);
  const appearance: Appearance = {
    ...app.document.settings.appearance,
    ...host.appearance,
    ...app.sessionAppearance[pane.id],
  };
  const searchPalette = getTheme(
    appearance.theme,
    app.document.settings.customThemes,
  ).theme;
  useEffect(
    () =>
      container.current
        ? attachTerminal(pane.id, container.current, appearance)
        : undefined,
    [pane.id],
  );
  useEffect(() => {
    applyAppearance(pane.id, appearance);
    configurePane(pane.id, host.backspace);
  }, [pane.id, JSON.stringify(appearance), host.backspace]);
  useEffect(() => {
    const addon = terminals.get(pane.id)?.search;
    const listener = addon?.onDidChangeResults(setSearchResults);
    return () => {
      listener?.dispose();
      addon?.clearDecorations();
    };
  }, [pane.id]);
  const runSearch = (value: string, previous = false, incremental = false) => {
    const entry = terminals.get(pane.id);
    if (!entry) return;
    const palette = searchPalette;
    const blend = (color: string | undefined, ratio: number) => {
      const background = palette.background || "#1e1e2e",
        foreground = color || "#89b4fa";
      return (
        "#" +
        [1, 3, 5]
          .map((start) =>
            Math.round(
              parseInt(background.slice(start, start + 2), 16) * (1 - ratio) +
                parseInt(foreground.slice(start, start + 2), 16) * ratio,
            )
              .toString(16)
              .padStart(2, "0"),
          )
          .join("")
      );
    };
    entry.search[previous ? "findPrevious" : "findNext"](value, {
      incremental,
      decorations: {
        matchBackground: blend(palette.blue, 0.32),
        matchBorder: palette.blue,
        matchOverviewRuler: palette.blue || "#89b4fa",
        activeMatchBackground: blend(palette.blue, 0.62),
        activeMatchBorder: palette.yellow,
        activeMatchColorOverviewRuler: palette.yellow || "#f9e2af",
      },
    });
  };
  const closeSearch = () => {
    setSearch(null);
    terminals.get(pane.id)?.search.clearDecorations();
    terminals.get(pane.id)?.term.clearSelection();
    setSearchResults({ resultIndex: -1, resultCount: 0 });
    terminals.get(pane.id)?.term.focus();
  };
  useEffect(() => {
    if (search !== null) {
      // Refresh all match colors while retaining the currently selected result.
      terminals.get(pane.id)?.search.clearDecorations();
      runSearch(search, false, true);
    }
  }, [JSON.stringify(searchPalette), search === null]);
  const close = async () => {
    if (
      status === "connected" &&
      !(await app.confirm("터미널 닫기", `${host.name}의 연결을 종료할까요?`))
    )
      return;
    await app.update((d) => ({
      ...d,
      workspaces: d.workspaces.flatMap((w) => {
        if (w.id !== workspace.id) return [w];
        const root = removeNode(w.root, pane.id);
        return root ? [{ ...w, root }] : [];
      }),
    }));
  };
  const detach = async () => {
    if (workspace.root.kind === "pane") return;
    const id = uuid();
    const ok = await app.update((d) => ({
      ...d,
      workspaces: [
        ...d.workspaces.flatMap((w) => {
          if (w.id !== workspace.id) return [w];
          const root = removeNode(w.root, pane.id);
          return root ? [{ ...w, root }] : [];
        }),
        {
          id,
          name: host.name,
          root: pane,
        },
      ],
    }));
    if (ok) {
      app.setActive(id);
      setMaximized(null);
    }
  };
  const handleDrop = async (event: DragEvent) => {
    if (!event.dataTransfer.types.includes(dragMime)) return;
    event.preventDefault();
    const side = dropEdge(event);
    setEdge(null);
    try {
      const source = JSON.parse(event.dataTransfer.getData(dragMime)) as {
        workspace: string;
        node: string;
      };
      if (source.node === pane.id) return;
      const sourceWorkspace = app.document.workspaces.find(
        (w) => w.id === source.workspace,
      );
      if (
        !sourceWorkspace ||
        !panes(sourceWorkspace.root).some((p) => p.id === source.node)
      ) {
        app.notify(
          "묶인 탭 전체는 다른 탭 안으로 옮길 수 없습니다. 개별 패널을 이동해 주세요.",
        );
        return;
      }
      const r = event.currentTarget.getBoundingClientRect();
      if (side === "left" || side === "right" ? r.width < 645 : r.height < 365)
        throw new Error("분할할 공간이 부족합니다. 창을 확대해 주세요.");
      await app.update((d) => ({
        ...d,
        workspaces: moveLayout(
          d.workspaces,
          source.workspace,
          source.node,
          workspace.id,
          pane.id,
          side,
          uuid(),
        ),
      }));
    } catch (error) {
      app.notify(error);
    }
  };
  const addSplit = async (
    direction: "horizontal" | "vertical",
    choice: TerminalChoice,
  ) => {
    if (app.document.workspaces.flatMap((w) => panes(w.root)).length >= 32) {
      app.notify("최대 32개의 터미널을 열 수 있습니다.");
      return;
    }
    const rect = container.current?.parentElement?.getBoundingClientRect();
    if (
      rect &&
      (direction === "horizontal" ? rect.width < 645 : rect.height < 365)
    ) {
      app.notify("분할할 공간이 부족합니다. 창을 확대해 주세요.");
      return;
    }
    const p: Pane = { kind: "pane", id: uuid(), ...choice };
    const ok = await app.update((d) => ({
      ...d,
      workspaces: d.workspaces.map((w) =>
        w.id === workspace.id
          ? {
              ...w,
              root: insertSplit(
                w.root,
                pane.id,
                p,
                direction === "horizontal" ? "right" : "bottom",
                uuid(),
              ),
            }
          : w,
      ),
    }));
    if (ok) {
      setSplit(false);
      setMaximized(null);
      app.setActivePane(p.id);
      await app.connectPane(p.id, p.hostId);
    }
  };
  return (
    <section
      className={`terminal-pane ${app.activePane === pane.id ? "focused" : ""} ${fileHover ? `file-drop-target ${dropError ? "file-drop-blocked" : ""}` : ""} ${app.activities.some((a) => a.paneId === pane.id && ["permission", "input", "failed"].includes(a.kind) && !a.resolved && a.available) ? "needs-input" : ""}`}
      data-pane-id={pane.id}
      onMouseDown={() => app.setActivePane(pane.id)}
      onFocusCapture={() => app.setActivePane(pane.id)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(dragMime)) {
          if (
            e.dataTransfer.types.includes(dragGroupMime) ||
            e.dataTransfer.types.includes(dragNodeMime(pane.id))
          ) {
            e.dataTransfer.dropEffect = "none";
            setEdge(null);
            return;
          }
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setEdge(dropEdge(e));
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setEdge(null);
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      <header className="pane-header">
        <div
          className="pane-title"
          draggable
          onDragStart={(e) =>
            startLayoutDrag(e.dataTransfer, workspace.id, pane)
          }
        >
          {hiddenInput ? (
            <KeyRound size={14} aria-label="숨김 입력" />
          ) : (
            <TerminalIcon size={14} />
          )}
          <strong>
            {pane.local
              ? pane.local.agent === "claude"
                ? "Claude Code"
                : pane.local.agent === "codex"
                  ? "Codex"
                  : "로컬"
              : host.name}
          </strong>
          <span title={localPath}>
            {localPath ?? `${host.username}@${host.address}`}
          </span>
        </div>
        <span
          className={`dot ${status}`}
          title={
            status === "connected"
              ? "연결됨"
              : status === "connecting"
                ? "연결 중"
                : "연결 끊김"
          }
        />
        {app.activities.some((a) => a.paneId === pane.id && !a.read) && (
          <button
            className="unread-dot"
            aria-label="이 터미널의 알림"
            onClick={() => app.setActive("activity")}
          />
        )}
        {pane.local && (
          <IconButton label="실행 환경" onClick={() => setEnvironment(true)}>
            <Wrench size={14} />
          </IconButton>
        )}
        <PaneActions
          onSearch={() => (search === null ? setSearch("") : closeSearch())}
          onSplit={() => setSplit(!split)}
          onMove={() => setMoving(true)}
          onDetach={
            workspace.root.kind === "pane" ? undefined : () => void detach()
          }
          focused={!!maximized}
          onFocus={() => setMaximized(maximized ? null : pane.id)}
          onClose={() => void close()}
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
      {split && (
        <TerminalChooser
          title="터미널 분할"
          initial={pane.local ? "local" : "ssh"}
          workspaceId={workspace.id}
          onClose={() => setSplit(false)}
          onSelect={(choice) => addSplit(splitDirection, choice)}
        >
          <SplitDirection value={splitDirection} onChange={setSplitDirection} />
        </TerminalChooser>
      )}
      {environment && (
        <Modal title="실행 환경" onClose={() => setEnvironment(false)}>
          <p>
            {pane.local?.shell} · {status}
          </p>
          {app.sessionStates[pane.id]?.environment ? (
            <>
              <p className="path-caption">
                {app.sessionStates[pane.id].environment!.executable}
              </p>
              <p className="path-caption">
                {app.sessionStates[pane.id].environment!.cwd}
              </p>
              <p>
                프로파일 초기화:{" "}
                {app.sessionStates[pane.id].environment!.status}
              </p>
              {app.sessionStates[pane.id].environment!.profiles.map((p) => (
                <p key={p.id}>
                  {p.name} · v{p.revision}
                </p>
              ))}
              <details open>
                <summary>적용 기록</summary>
                {app.sessionStates[pane.id].environment!.results.map((r, i) => (
                  <p className="hint" key={i}>
                    {r}
                  </p>
                ))}
              </details>
            </>
          ) : (
            <p className="hint">실행 중인 세션이 없습니다.</p>
          )}
          <p className="hint">
            이 기록은 실행 시점의 설정입니다. 기본값을 바꿔도 실행 중인 셸에는
            다시 주입하지 않습니다.
          </p>
          <button
            onClick={() => {
              setEnvironment(false);
              setReconfigure(true);
            }}
          >
            셸·폴더·프로파일 변경
          </button>
        </Modal>
      )}
      {reconfigure && (
        <TerminalChooser
          title="로컬 터미널 설정"
          initialLocal={pane.local}
          workspaceId={workspace.id}
          onClose={() => setReconfigure(false)}
          onSelect={async (choice) => {
            setReconfigure(false);
            if (
              status === "connected" &&
              !(await app.confirm(
                "터미널 새로 시작",
                "이 패널의 실행 중인 프로세스를 종료하고 선택한 설정으로 시작할까요?",
              ))
            )
              return;
            const ok = await app.update((d) => ({
              ...d,
              workspaces: d.workspaces.map((w) =>
                w.id === workspace.id
                  ? {
                      ...w,
                      root: replaceNode(w.root, pane.id, {
                        ...pane,
                        ...choice,
                        local: choice.local,
                      }),
                    }
                  : w,
              ),
            }));
            if (ok) await app.connectPane(pane.id, choice.hostId);
          }}
        />
      )}
      <div
        className="terminal-body"
        ref={dropBody}
        onDragEnter={(e) => {
          if (!isFileDrag(e)) return;
          e.preventDefault();
          e.stopPropagation();
          setEdge(null);
          setFileHover(true);
        }}
        onDragOver={(e) => {
          if (!isFileDrag(e)) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = dropError ? "none" : "copy";
          setEdge(null);
          setFileHover(true);
        }}
        onDrop={(e) => {
          if (!isFileDrag(e)) return;
          e.preventDefault();
          e.stopPropagation();
          setFileHover(false);
          if (dropError) {
            app.notify(dropError);
            return;
          }
          app.setActivePane(pane.id);
          terminals.get(pane.id)?.term.focus();
          dropTerminalFiles(pane.id, Array.from(e.dataTransfer.files));
        }}
      >
        <div
          className="terminal-mount"
          data-hidden-input={hiddenInput || undefined}
          ref={container}
          style={{
            background: getTheme(
              appearance.theme,
              app.document.settings.customThemes,
            ).theme.background,
          }}
          onKeyDownCapture={(e) => {
            const keys =
              app.document.settings.shortcuts[
                shortcutPlatform(app.boot.platform)
              ];
            const action = (["zoomIn", "zoomOut", "zoomReset"] as const).find(
              (action) =>
                shortcutMatch(
                  e.nativeEvent,
                  keys[action],
                  app.boot.platform === "darwin",
                ),
            );
            if (!action) return;
            e.preventDefault();
            e.stopPropagation();
            app.setSessionAppearance(pane.id, {
              ...app.sessionAppearance[pane.id],
              fontSize:
                action === "zoomReset"
                  ? 14
                  : Math.max(
                      8,
                      Math.min(
                        36,
                        appearance.fontSize + (action === "zoomOut" ? -1 : 1),
                      ),
                    ),
            });
          }}
        />
        <TerminalInputProgress id={pane.id} />
        {fileHover && (
          <div className="file-drop-overlay" role="status">
            {dropError ? (
              <Ban size={28} aria-hidden="true" />
            ) : (
              <FilePlus2 size={28} aria-hidden="true" />
            )}
            <strong>{dropError || "이 터미널에 파일·폴더 경로 추가"}</strong>
            <span className="file-drop-name">
              {workspace.name} · {host.name} ·{" "}
              {panes(workspace.root).findIndex((p) => p.id === pane.id) + 1}번
              패널
            </span>
            {!dropError && <span>놓은 뒤 직접 전송하세요</span>}
          </div>
        )}
      </div>
      {app.sessionStates[pane.id]?.resumeMessage && (
        <div className="connection-banner" role="status">
          <span>{app.sessionStates[pane.id]?.resumeMessage}</span>
          {app.sessionStates[pane.id]?.resumeNeedsReconnect && (
            <button
              onClick={async () => {
                if (
                  await app.confirm(
                    "복원 적용을 위해 다시 연결",
                    "이 터미널의 실행 중인 프로그램이 종료됩니다. 아직 추적되지 않은 AI 대화는 자동으로 이어지지 않습니다. 다시 연결한 뒤 AI를 실행해 주세요.",
                  )
                )
                  await app.connectPane(pane.id, host.id);
              }}
            >
              복원 적용
            </button>
          )}
        </div>
      )}
      {status !== "connected" && (
        <div className="connection-banner">
          <span className={`dot ${status}`} />
          <span>
            {app.sessionStates[pane.id]?.message ??
              "연결 전 · 저장된 배치를 복원했습니다."}
          </span>
          <button
            disabled={status === "connecting"}
            onClick={() => void app.connectPane(pane.id, host.id)}
          >
            {status === "connecting" ? "연결 중…" : "연결"}
          </button>
          {status === "connecting" && (
            <IconButton
              label="연결 취소"
              onClick={() =>
                void api
                  .call("session.close", { id: pane.id })
                  .catch(app.notify)
              }
            >
              <X size={14} />
            </IconButton>
          )}
        </div>
      )}
      {edge && <div className={`drop-zone ${edge}`}>여기에 놓아 분할</div>}
      {moving && (
        <MovePaneDialog
          pane={pane}
          tabs={app.document.workspaces}
          hosts={app.document.hosts}
          onClose={() => setMoving(false)}
          onMove={async (moveTarget, moveEdge) => {
            const destination = app.document.workspaces.find((w) =>
              panes(w.root).some((p) => p.id === moveTarget),
            );
            if (!destination) return;
            const ok = await app.update((d) => ({
              ...d,
              workspaces: moveLayout(
                d.workspaces,
                workspace.id,
                pane.id,
                destination.id,
                moveTarget,
                moveEdge,
                uuid(),
              ),
            }));
            if (ok) {
              setMoving(false);
              setMaximized(null);
              app.setActive(destination.id);
              app.setActivePane(pane.id);
            }
          }}
        />
      )}
    </section>
  );
}
function Branch({
  node,
  workspace,
  maximized,
  setMaximized,
}: {
  node: Layout;
  workspace: Workspace;
  maximized: string | null;
  setMaximized: (id: string | null) => void;
}) {
  const app = useApp();
  if (node.kind === "pane")
    return (
      <Leaf
        pane={node}
        workspace={workspace}
        maximized={maximized}
        setMaximized={setMaximized}
      />
    );
  const updateRatio = (value: number) =>
    void app.update((d) => ({
      ...d,
      workspaces: d.workspaces.map((w) =>
        w.id === workspace.id
          ? {
              ...w,
              root: replaceNode(w.root, node.id, { ...node, ratio: value }),
            }
          : w,
      ),
    }));
  return (
    <SplitLayout
      node={node}
      updateRatio={updateRatio}
      first={
        <Branch
          node={node.children[0]}
          workspace={workspace}
          maximized={maximized}
          setMaximized={setMaximized}
        />
      }
      second={
        <Branch
          node={node.children[1]}
          workspace={workspace}
          maximized={maximized}
          setMaximized={setMaximized}
        />
      }
    />
  );
}
export function WorkspaceView({
  workspace,
  onEdit,
}: {
  workspace: Workspace;
  onEdit: () => void;
}) {
  const app = useApp(),
    [maximized, setMaximized] = useState<string | null>(null),
    [tool, setTool] = useState<"snippets" | "appearance" | "operations" | null>(
      null,
    );
  useEffect(() => {
    const activate = (event: Event) => {
      if (
        panes(workspace.root).some(
          (p) => p.id === (event as CustomEvent).detail,
        )
      )
        setMaximized(null);
    };
    window.addEventListener("passport-activate", activate);
    return () => window.removeEventListener("passport-activate", activate);
  }, [workspace.root]);
  const focused = maximized
    ? panes(workspace.root).find((p) => p.id === maximized)
    : undefined;
  const ids = panes(workspace.root).map((p) => p.id),
    connected = ids.filter(
      (id) => app.sessionStates[id]?.status === "connected",
    );
  useEffect(() => {
    if (app.active === workspace.id && !ids.includes(app.activePane))
      app.setActivePane(ids[0]);
  }, [app.active, app.activePane, workspace.id, ids.join(",")]);
  return (
    <div className="workspace-view">
      <div
        className={`workspace-bar ${workspace.color ? "colored" : ""}`}
        style={
          workspace.color
            ? ({ "--tab-color": workspace.color } as CSSProperties)
            : undefined
        }
      >
        <div className="row">
          <strong>{workspace.name}</strong>
          <button onClick={onEdit}>탭 설정</button>
          <WorkspaceConnections
            root={workspace.root}
            sessions={app.sessionStates}
            connect={(pane) => app.connectPane(pane.id, pane.hostId, true)}
          />
        </div>
        <div className="row">
          <IconButton
            label="템플릿 저장"
            disabled={app.document.workspaceTemplates.length >= 100}
            onClick={() => app.saveTemplate(workspace.id)}
          >
            <Save size={17} />
          </IconButton>
          <IconButton
            label="현재 탭 연결 종료"
            onClick={() =>
              void (async () => {
                if (
                  await app.confirm(
                    "현재 탭 연결 종료",
                    `${connected.length}개 연결을 종료할까요? 배치는 유지됩니다.`,
                  )
                )
                  for (const id of ids) await api.call("session.close", { id });
              })().catch(app.notify)
            }
          >
            <Unplug size={15} />
          </IconButton>
          <IconButton
            label="운영 도구"
            aria-pressed={tool === "operations"}
            className={tool === "operations" ? "active" : ""}
            onClick={() => setTool(tool === "operations" ? null : "operations")}
          >
            <Wrench size={17} />
          </IconButton>
          <IconButton
            label="스니펫"
            aria-pressed={tool === "snippets"}
            className={tool === "snippets" ? "active" : ""}
            onClick={() => setTool(tool === "snippets" ? null : "snippets")}
          >
            <Braces size={15} />
          </IconButton>
          <IconButton
            label="외형"
            aria-pressed={tool === "appearance"}
            className={tool === "appearance" ? "active" : ""}
            onClick={() => setTool(tool === "appearance" ? null : "appearance")}
          >
            <Palette size={15} />
          </IconButton>
        </div>
      </div>
      <div className="workspace-body">
        <div className="workspace-scroll">
          {focused ? (
            <Leaf
              pane={focused}
              workspace={workspace}
              maximized={maximized}
              setMaximized={setMaximized}
            />
          ) : (
            <Branch
              node={workspace.root}
              workspace={workspace}
              maximized={maximized}
              setMaximized={setMaximized}
            />
          )}
        </div>
        {tool && (
          <aside className="toolbox">
            <header>
              <h3>
                {tool === "operations"
                  ? "운영 도구"
                  : tool === "snippets"
                    ? "명령어 스니펫"
                    : "터미널 외형"}
              </h3>
              <IconButton label="도구 패널 닫기" onClick={() => setTool(null)}>
                <X size={16} />
              </IconButton>
            </header>
            {tool === "operations" ? (
              <WorkspaceOperations workspace={workspace} />
            ) : tool === "snippets" ? (
              <Snippets workspace={workspace} />
            ) : (
              <AppearancePanel workspace={workspace} />
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
function Snippets({ workspace }: { workspace: Workspace }) {
  const app = useApp(),
    [search, setSearch] = useState(""),
    [group, setGroup] = useState(""),
    [draft, setDraft] = useState<Snippet | null>(null),
    [execute, setExecute] = useState<{ text: string; ids: string[] } | null>(
      null,
    );
  const target = panes(workspace.root).find((p) => p.id === app.activePane),
    name = app.document.hosts.find((h) => h.id === target?.hostId)?.name;
  const list = app.document.snippets.filter(
    (s) =>
      (!group || s.group === group) &&
      `${s.name} ${s.description} ${s.content}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  return (
    <>
      {execute && (
        <ExecuteCommand {...execute} onClose={() => setExecute(null)} />
      )}
      <div className="tool-body">
        <button
          className="primary full"
          onClick={() =>
            setDraft({
              id: uuid(),
              name: "",
              content: "",
              description: "",
              group: "",
            })
          }
        >
          <Plus size={15} />새 스니펫
        </button>
        <div className="search-box">
          <Search size={15} />
          <input
            placeholder="스니펫 검색"
            aria-label="스니펫 검색"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="스니펫 그룹"
          value={group}
          onChange={(e) => setGroup(e.target.value)}
        >
          <option value="">모든 그룹</option>
          {[
            ...new Set(
              app.document.snippets.map((s) => s.group).filter(Boolean),
            ),
          ].map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <p className="hint">
          선택한 창: {name ?? "없음"}
          <br />
          붙여넣기는 Enter를 전송하지 않습니다.
        </p>
        {list.map((s) => (
          <article className="snippet-card" key={s.id}>
            <div className="row">
              <Braces size={16} />
              <strong>{s.name}</strong>
              <button className="row-action" onClick={() => setDraft(s)}>
                편집
              </button>
            </div>
            {s.description && <p>{s.description}</p>}
            <pre>{s.content}</pre>
            <div className="row">
              <button
                disabled={!target}
                onClick={() => app.paste(s.content, target ? [target.id] : [])}
              >
                선택 창
              </button>
              <button
                onClick={() =>
                  app.paste(
                    s.content,
                    panes(workspace.root)
                      .filter((p) => !p.local)
                      .map((p) => p.id)
                      .filter(
                        (id) => app.sessionStates[id]?.status === "connected",
                      ),
                  )
                }
              >
                현재 탭 전체
              </button>
              <button
                disabled={!target}
                onClick={() =>
                  target && setExecute({ text: s.content, ids: [target.id] })
                }
              >
                선택 창 실행
              </button>
              <button
                onClick={() =>
                  setExecute({
                    text: s.content,
                    ids: panes(workspace.root)
                      .filter(
                        (p) =>
                          !p.local &&
                          app.sessionStates[p.id]?.status === "connected",
                      )
                      .map((p) => p.id),
                  })
                }
              >
                현재 탭 실행
              </button>
            </div>
          </article>
        ))}
        {!list.length && (
          <p className="hint">자주 쓰는 명령어를 저장해 보세요.</p>
        )}
        <div className="section-line" />
        <button
          className="full"
          onClick={() =>
            void api
              .call("data.export", { kind: "snippets" })
              .then((saved) => saved && app.notify("스니펫을 내보냈습니다."))
              .catch(app.notify)
          }
        >
          스니펫 내보내기
        </button>
        <p className="hint">
          스니펫 가져오기는 설정 → 파일 가져오기에서 할 수 있습니다.
        </p>
      </div>
      {draft && (
        <Modal title="스니펫 편집" onClose={() => setDraft(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void app
                .update((d) => ({
                  ...d,
                  snippets: d.snippets.some((s) => s.id === draft.id)
                    ? d.snippets.map((s) => (s.id === draft.id ? draft : s))
                    : [...d.snippets, draft],
                }))
                .then((ok) => {
                  if (ok) setDraft(null);
                });
            }}
          >
            <label>
              이름
              <input
                autoFocus
                required
                maxLength={256}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              그룹
              <input
                value={draft.group}
                onChange={(e) => setDraft({ ...draft, group: e.target.value })}
              />
            </label>
            <label>
              설명
              <input
                value={draft.description}
                onChange={(e) =>
                  setDraft({ ...draft, description: e.target.value })
                }
              />
            </label>
            <label>
              명령어
              <textarea
                className="code"
                rows={8}
                required
                maxLength={65536}
                value={draft.content}
                onChange={(e) =>
                  setDraft({ ...draft, content: e.target.value })
                }
              />
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="danger"
                onClick={() =>
                  void (async () => {
                    if (
                      await app.confirm(
                        "스니펫 삭제",
                        `${draft.name}을 삭제할까요?`,
                      )
                    ) {
                      await app.update((d) => ({
                        ...d,
                        snippets: d.snippets.filter((s) => s.id !== draft.id),
                      }));
                      setDraft(null);
                    }
                  })()
                }
              >
                <Trash2 size={15} />
                삭제
              </button>
              <button type="submit" className="primary">
                저장
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
export function AppearancePanel({
  workspace,
  section = "all",
}: {
  workspace?: Workspace;
  section?: "all" | "terminal" | "themes";
}) {
  const app = useApp(),
    [scope, setScope] = useState<"global" | "host" | "session">(
      workspace ? "session" : "global",
    );
  const pane = workspace
      ? (panes(workspace.root).find((p) => p.id === app.activePane) ??
        panes(workspace.root)[0])
      : undefined,
    host = pane ? paneHost(app.document, pane, app.boot.profiles) : undefined;
  const appearance = {
    ...app.document.settings.appearance,
    ...(scope !== "global" ? host?.appearance : {}),
    ...(scope === "session" && pane ? app.sessionAppearance[pane.id] : {}),
  };
  const change = (partial: Partial<Appearance>) => {
    if (scope === "session" && pane)
      app.setSessionAppearance(pane.id, {
        ...app.sessionAppearance[pane.id],
        ...partial,
      });
    else if (scope === "host" && host)
      void app.update((d) => ({
        ...d,
        hosts: d.hosts.map((h) =>
          h.id === host.id
            ? { ...h, appearance: { ...h.appearance, ...partial } }
            : h,
        ),
      }));
    else
      void app.update((d) => ({
        ...d,
        settings: {
          ...d.settings,
          appearance: { ...d.settings.appearance, ...partial },
        },
      }));
  };
  return (
    <div className={`${workspace ? "tool-body " : ""}appearance-panel`}>
      {workspace && (
        <label>
          적용 범위
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as typeof scope)}
          >
            <option value="session">현재 창 · 임시</option>
            <option value="host" disabled={!!pane?.local}>
              현재 호스트 · 저장
            </option>
            <option value="global">전체 기본값 · 저장</option>
          </select>
        </label>
      )}
      {section !== "themes" && (
        <div className="appearance-fields">
          <FontPicker
            value={appearance.font}
            onChange={(font) => change({ font })}
          />
          <TerminalDisplayFields appearance={appearance} change={change} />
          <label>
            출력 강조
            <select
              aria-label="출력 강조"
              value={appearance.highlight}
              onChange={(e) =>
                change({ highlight: e.target.value as Appearance["highlight"] })
              }
            >
              <option value="none">기본 출력</option>
              <option value="log">로그 표식 강조</option>
              <option value="line">로그 행 강조</option>
              <option value="address">주소 강조</option>
            </select>
          </label>
          <ToggleField
            label="IP · URL 함께 강조"
            checked={appearance.highlightAddresses}
            onChange={(value) => change({ highlightAddresses: value })}
          />
          <ToggleField
            label="파일·폴더 색상 구분"
            checked={appearance.highlightFiles}
            onChange={(value) => change({ highlightFiles: value })}
          />
        </div>
      )}
      {section !== "terminal" && (
        <>
          {section === "all" && <div className="section-line" />}
          <TerminalThemeList
            appearance={appearance}
            change={change}
            custom={app.document.settings.customThemes}
          />
          <p className="hint">
            테마는 화면 색상에 적용됩니다. 서버의 셸 설정은 변경하지 않습니다.
          </p>
        </>
      )}
    </div>
  );
}
