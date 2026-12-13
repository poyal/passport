import { useEffect, useRef, useState, type ReactNode } from "react";
import {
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
import { IconButton } from "./components";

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
      {beforeActivity}
      <button
        className={"activity-button " + (active === "activity" ? "active" : "")}
        aria-label="알림함"
        data-tooltip="알림함"
        onClick={onActivity}
        disabled={disabled}
      >
        <Bell size={17} />
        {unread > 0 && <small>{unread}</small>}
      </button>
      {children}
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
