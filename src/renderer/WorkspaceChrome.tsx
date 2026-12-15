import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Columns2,
  Rows2,
  Move,
  ArrowUpRight,
  Maximize2,
  Minimize2,
  ChevronUp,
  ChevronDown,
  Search,
  X,
  Bell,
  Folder,
  House,
  Layers,
  Mail,
  PanelLeft,
  Plus,
  RotateCw,
  Server,
  Terminal,
} from "lucide-react";
import icon from "../../assets/app-icon.png";
import { panes } from "../shared/layout";
import type { Layout, Pane, SessionState } from "../shared/model";
import type { Edge } from "./layout-drag";
import { IconButton, Modal } from "./components";

// Keep presentation independent of the local IPC bridge. Each window supplies
// only the actions and data it can actually use.
export function WindowHeading({
  brand = "Passport",
  caption,
  collapsed,
  onToggle,
  active,
  onActivity,
  disabled = false,
  unread = 0,
  beforeActivity,
  children,
  className = "",
}: {
  brand?: string;
  caption: string;
  collapsed: boolean;
  onToggle: () => void;
  active: string;
  onActivity: () => void;
  disabled?: boolean;
  unread?: number;
  beforeActivity?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={"app-titlebar " + className}>
      <div className="brand">
        <img src={icon} alt="" />
        <span>{brand}</span>
      </div>
      <IconButton
        label={collapsed ? "작업 목록 펼치기" : "작업 목록 접기"}
        onClick={onToggle}
        disabled={disabled}
      >
        <PanelLeft size={17} />
      </IconButton>
      <span className="window-caption" data-tooltip={caption}>
        {caption}
      </span>
      <div className="row window-actions">
        {beforeActivity}
        <IconButton
          className={
            "activity-button " + (active === "activity" ? "active" : "")
          }
          label="알림함"
          onClick={onActivity}
          disabled={disabled}
        >
          <Bell />
          {unread > 0 && <small>{unread}</small>}
        </IconButton>
        {children}
      </div>
    </header>
  );
}

const destinations = [
  ["home", "시작", House],
  ["hosts", "호스트", Server],
  ["workspaceTemplates", "템플릿", Layers],
  ["files", "파일", Folder],
  ["sharing", "쪽지", Mail],
] as const;

export function WorkspaceSidebar({
  active,
  navigate,
  pending = 0,
  children,
  onNew,
  newLabel = "새 로컬 터미널",
  disabled,
  label,
}: {
  active: string;
  navigate: (page: string) => void;
  pending?: number;
  children: ReactNode;
  onNew: () => void;
  newLabel?: string;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <aside className="workspace-sidebar" aria-label={label}>
      <nav className="tabs" aria-label="작업 목록">
        {destinations.map(([id, title, Icon]) => (
          <button
            key={id}
            className={"app-tab fixed " + (active === id ? "active" : "")}
            aria-label={title}
            data-tooltip={title}
            aria-current={active === id ? "page" : undefined}
            onClick={() => navigate(id)}
          >
            <Icon size={15} />
            {title}
            {id === "sharing" && pending > 0 && (
              <small className="share-badge" title={pending + "건 승인 대기"}>
                {pending}
              </small>
            )}
          </button>
        ))}
        {children}
        <IconButton label={newLabel} onClick={onNew} disabled={disabled}>
          <Plus size={18} />
        </IconButton>
      </nav>
    </aside>
  );
}

export function WorkspaceHome({
  hidden,
  title,
  description,
  localDetail,
  onLocal,
  onHosts,
  onTemplates,
  children,
  hint,
  disabled,
}: {
  hidden?: boolean;
  title: string;
  description: string;
  localDetail: string;
  onLocal: () => void;
  onHosts: () => void;
  onTemplates: () => void;
  children?: ReactNode;
  hint: string;
  disabled?: boolean;
}) {
  return (
    <div className="view home-view" hidden={hidden}>
      <div className="home-intro">
        <img src={icon} alt="" />
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="home-actions">
        <button onClick={onLocal} disabled={disabled}>
          <Terminal size={22} />
          <strong>로컬 터미널</strong>
          <small>{localDetail}</small>
        </button>
        <button onClick={onHosts}>
          <Terminal size={22} />
          <strong>SSH 연결</strong>
          <small>저장한 서버에 연결</small>
        </button>
      </div>
      <div className="row">
        <button onClick={onTemplates}>템플릿 불러오기</button>
        {children}
      </div>
      <p className="hint">{hint}</p>
    </div>
  );
}

export function WorkspaceConnections({
  root,
  sessions,
  connect,
}: {
  root: Layout;
  sessions: Record<string, Pick<SessionState, "status">>;
  connect: (pane: Pane) => Promise<void>;
}) {
  const [recovering, setRecovering] = useState(false);
  const batch = useRef<Pane[]>([]);
  // Never carry queued connection requests into another tab or a new link.
  useEffect(
    () => () => {
      batch.current.length = 0;
    },
    [],
  );
  const all = panes(root);
  const connected = all.filter(
    (p) => sessions[p.id]?.status === "connected",
  ).length;
  const disconnected = all.filter(
    (p) => !["connected", "connecting"].includes(sessions[p.id]?.status),
  );
  async function recover() {
    if (recovering) return;
    setRecovering(true);
    const pending = (batch.current = [...disconnected]);
    const worker = async () => {
      for (;;) {
        const p = pending.shift();
        if (!p) return;
        await connect(p);
      }
    };
    try {
      await Promise.all(
        Array.from({ length: Math.min(4, pending.length) }, worker),
      );
    } finally {
      setRecovering(false);
    }
  }
  return (
    <>
      <span className="pill">
        {connected} / {all.length} 연결
      </span>
      {(disconnected.length > 0 || recovering) && (
        <IconButton
          label={
            recovering
              ? "연결 복구 중"
              : `끊긴 연결 복구 · ${disconnected.length}`
          }
          disabled={recovering}
          onClick={() => void recover()}
        >
          <RotateCw
            size={17}
            className={recovering ? "update-spinning" : undefined}
          />
        </IconButton>
      )}
    </>
  );
}

export const minimum = (n: Layout): [number, number] => {
  if (n.kind === "pane") return [320, 180];
  const a = minimum(n.children[0]),
    b = minimum(n.children[1]);
  return n.direction === "horizontal"
    ? [a[0] + b[0] + 5, Math.max(a[1], b[1])]
    : [Math.max(a[0], b[0]), a[1] + b[1] + 5];
};

export function TerminalSearch({
  search,
  setSearch,
  searchResults,
  runSearch,
  closeSearch,
}: {
  search: string;
  setSearch: (v: string) => void;
  searchResults: { resultIndex: number; resultCount: number };
  runSearch: (v: string, previous?: boolean, incremental?: boolean) => void;
  closeSearch: () => void;
}) {
  return (
    <div className="terminal-search">
      <Search size={15} />
      <input
        aria-label="터미널 출력 검색"
        autoFocus
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          runSearch(e.target.value, false, true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            runSearch(search, e.shiftKey);
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            closeSearch();
          }
        }}
        placeholder="출력 검색 · Enter 다음 / Shift+Enter 이전"
      />
      <span className="search-count" role="status" aria-label="검색 결과">
        {searchResults.resultIndex < 0 && searchResults.resultCount > 0
          ? "—"
          : searchResults.resultIndex + 1}
        /{searchResults.resultCount}
        {searchResults.resultCount === 1000 ? "+" : ""}
      </span>
      <IconButton
        label="이전 검색 결과"
        disabled={!search || !searchResults.resultCount}
        onClick={() => runSearch(search, true)}
      >
        <ChevronUp size={15} />
      </IconButton>
      <IconButton
        label="다음 검색 결과"
        disabled={!search || !searchResults.resultCount}
        onClick={() => runSearch(search)}
      >
        <ChevronDown size={15} />
      </IconButton>
      <IconButton label="검색 닫기" onClick={closeSearch}>
        <X size={14} />
      </IconButton>
    </div>
  );
}

export function SplitDirection({
  value: splitDirection,
  onChange: setSplitDirection,
}: {
  value: "horizontal" | "vertical";
  onChange: (direction: "horizontal" | "vertical") => void;
}) {
  return (
    <div className="segmented" role="group" aria-label="분할 방향">
      <button
        aria-pressed={splitDirection === "horizontal"}
        onClick={() => setSplitDirection("horizontal")}
      >
        <Columns2 size={16} />
        좌우 분할
      </button>
      <button
        aria-pressed={splitDirection === "vertical"}
        onClick={() => setSplitDirection("vertical")}
      >
        <Rows2 size={16} />
        상하 분할
      </button>
    </div>
  );
}
export function SplitLayout({
  node,
  first,
  second,
  updateRatio,
  className = "",
}: {
  node: Extract<Layout, { kind: "split" }>;
  first: ReactNode;
  second: ReactNode;
  updateRatio?: (value: number) => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [ratio, setRatio] = useState(node.ratio);
  const moving = useRef<AbortController | undefined>(undefined);
  useEffect(
    () => () => {
      moving.current?.abort();
      moving.current = undefined;
    },
    [node.id],
  );
  useEffect(() => {
    if (!moving.current) setRatio(node.ratio);
  }, [node]);
  const horizontal = node.direction === "horizontal",
    a = minimum(node.children[0]),
    b = minimum(node.children[1]),
    min = minimum(node);
  return (
    <div
      ref={ref}
      className={`split-layout ${node.direction} ${className}`}
      style={{
        minWidth: min[0],
        minHeight: min[1],
        gridTemplateColumns: horizontal
          ? `${ratio * 100}fr 5px ${(1 - ratio) * 100}fr`
          : undefined,
        gridTemplateRows: !horizontal
          ? `${ratio * 100}fr 5px ${(1 - ratio) * 100}fr`
          : undefined,
      }}
    >
      {first}
      {updateRatio ? (
        <div
          className="split-handle"
          role="separator"
          aria-label="분할 크기 조절"
          aria-orientation={horizontal ? "vertical" : "horizontal"}
          aria-valuenow={Math.round(ratio * 100)}
          tabIndex={0}
          onKeyDown={(e) => {
            if (
              ["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"].includes(
                e.key,
              )
            ) {
              e.preventDefault();
              updateRatio(
                Math.max(
                  0.1,
                  Math.min(
                    0.9,
                    ratio +
                      (["ArrowLeft", "ArrowUp"].includes(e.key) ? -0.05 : 0.05),
                  ),
                ),
              );
            }
          }}
          onPointerDown={(e) => {
            if (e.button !== 0 || moving.current) return;
            e.preventDefault();
            const drag = new AbortController();
            moving.current = drag;
            const pointer = e.pointerId;
            const rect = ref.current!.getBoundingClientRect();
            let value = ratio;
            const dimension = (horizontal ? rect.width : rect.height) - 5;
            const low = a[horizontal ? 0 : 1] / dimension,
              high = 1 - b[horizontal ? 0 : 1] / dimension;
            const move = (event: PointerEvent) => {
              if (event.pointerId !== pointer) return;
              value = Math.max(
                low,
                Math.min(
                  high,
                  (horizontal
                    ? event.clientX - rect.left
                    : event.clientY - rect.top) / dimension,
                ),
              );
              value = Math.max(0.05, Math.min(0.95, value));
              setRatio(value);
            };
            const end = (event: PointerEvent | FocusEvent) => {
              if ("pointerId" in event && event.pointerId !== pointer) return;
              drag.abort();
              moving.current = undefined;
              if (event.type === "pointerup") updateRatio(value);
              else setRatio(ratio);
            };
            const options = { signal: drag.signal };
            window.addEventListener("pointermove", move, options);
            window.addEventListener("pointerup", end, options);
            window.addEventListener("pointercancel", end, options);
            window.addEventListener("blur", end, options);
          }}
        />
      ) : (
        <div />
      )}
      {second}
    </div>
  );
}

export function MovePaneDialog({
  pane,
  tabs,
  hosts,
  onClose,
  onMove,
}: {
  pane: Pane;
  tabs: { name: string; root: Layout }[];
  hosts: { id: string; name: string }[];
  onClose: () => void;
  onMove: (id: string, edge: Edge) => Promise<void>;
}) {
  const [moveTarget, setMoveTarget] = useState(""),
    [moveEdge, setMoveEdge] = useState<Edge>("right");
  return (
    <Modal title="패널 위치 이동" onClose={onClose}>
      <label>
        옮길 위치
        <select
          value={moveTarget}
          onChange={(e) => setMoveTarget(e.target.value)}
        >
          <option value="">대상 터미널 선택</option>
          {tabs.flatMap((w) =>
            panes(w.root)
              .filter((p) => p.id !== pane.id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {w.name} ·{" "}
                  {hosts.find((h) => h.id === p.hostId)?.name || "로컬 터미널"}{" "}
                  · {p.id.slice(0, 4)}
                </option>
              )),
          )}
        </select>
      </label>
      <label>
        배치 방향
        <select
          value={moveEdge}
          onChange={(e) => setMoveEdge(e.target.value as Edge)}
        >
          <option value="left">왼쪽</option>
          <option value="right">오른쪽</option>
          <option value="top">위쪽</option>
          <option value="bottom">아래쪽</option>
        </select>
      </label>
      <div className="modal-actions">
        <button onClick={onClose}>취소</button>
        <button
          className="primary"
          disabled={!moveTarget}
          onClick={() => void onMove(moveTarget, moveEdge)}
        >
          이동
        </button>
      </div>
    </Modal>
  );
}
export function PaneActions({
  onSearch,
  onSplit,
  onMove,
  onDetach,
  onFocus,
  focused,
  onClose,
}: {
  onSearch?: () => void;
  onSplit: () => void;
  onMove?: () => void;
  onDetach?: () => void;
  onFocus: () => void;
  focused: boolean;
  onClose: () => void;
}) {
  return (
    <>
      <IconButton label="터미널 검색" disabled={!onSearch} onClick={onSearch}>
        <Search size={14} />
      </IconButton>
      <IconButton label="터미널 분할" onClick={onSplit}>
        <Columns2 size={14} />
      </IconButton>
      {onMove && (
        <>
          <IconButton label="패널 위치 이동" onClick={onMove}>
            <Move size={14} />
          </IconButton>
          <IconButton
            label="새 탭으로 분리"
            disabled={!onDetach}
            onClick={onDetach}
          >
            <ArrowUpRight size={14} />
          </IconButton>
        </>
      )}
      <IconButton label={focused ? "분할 복원" : "집중 보기"} onClick={onFocus}>
        {focused ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </IconButton>
      <IconButton label="터미널 닫기" onClick={onClose}>
        <X size={14} />
      </IconButton>
    </>
  );
}
