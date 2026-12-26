import { Fragment, useEffect, useRef, useState } from "react";
import {
  SquareActivity,
  Palette,
  X,
  AppWindow,
  LogOut,
  Monitor,
  Save,
  Unplug,
  WifiOff,
  Bell,
} from "lucide-react";
import { panes } from "../../shared/layout";
import {
  viewerName,
  type DeviceUsage,
  type RemoteWorkspace,
  type RemoteMessage,
} from "../../shared/remote";
import type { Activity, TransferJob } from "../../shared/model";
import { Client } from "./client";
import { DiagnosticDialog } from "./DiagnosticDialog";
import { Panels } from "./Workspace";
import { manualFontSize, type FitMode, type FitReport } from "./fit";
import { Files } from "./Files";
import { Notes, type NoteDraft, type SentNote } from "./Tools";

import {
  WindowHeading,
  WorkspaceSidebar,
  WorkspaceHome,
  WorkspaceConnections,
} from "../WorkspaceChrome";
import { appearanceSchema, type Appearance } from "../../shared/model";
import { TerminalDisplayFields, TerminalThemeList } from "../TerminalDisplay";
import { IconButton, Tooltips } from "../components";
import { tabStyle } from "../WorkspaceTabs";
import { OrbitTab, OrbitTabDialog, type TabDialog } from "./Tabs";
import { defaultShortcuts, shortcutMatch } from "../../shared/shortcuts";
import { RemoteLibrary } from "./Library";

const pages = [
  "home",
  "hosts",
  "workspaceTemplates",
  "sharing",
  "files",
  "activity",
];
function fitHint(mode: FitMode, fallback = false) {
  if (mode === "manual") return "모든 패널에 같은 글자 크기를 적용합니다.";
  if (mode === "original")
    return fallback
      ? "이 패널은 원본 글자 크기를 받지 못해 전체 맞춤을 사용합니다."
      : "패널마다 원본 글자 크기를 따릅니다. 화면보다 크면 스크롤하세요. 글자 크기를 바꾸면 수동으로 전환됩니다.";
  return mode === "both"
    ? "기본 줄 간격과 자간을 패널 너비에 맞춰 조절합니다. 글자 크기를 바꾸면 수동으로 전환됩니다."
    : "패널마다 자동으로 맞춥니다. 글자 크기를 바꾸면 수동으로 전환됩니다.";
}

export function Viewer() {
  const [showAppearance, setShowAppearance] = useState(false);
  const [diagnose, setDiagnose] = useState(false);
  const [fitMode, setFitMode] = useState<FitMode>("both");
  const [fitReport, setFitReport] = useState<FitReport>();
  const [showUsage, setShowUsage] = useState(true);
  const [usage, setUsage] = useState<DeviceUsage>();
  const [appearance, setAppearance] = useState(() =>
    appearanceSchema.parse({}),
  );
  const changeAppearance = (update: Partial<Appearance>) => {
    if (update.fontSize !== undefined) setFitMode("manual");
    setAppearance((p) => ({ ...p, ...update }));
  };
  const [client, setClient] = useState<Client>(),
    [state, setState] = useState<RemoteWorkspace>(),
    [name, setName] = useState(""),
    [active, setActive] = useState(""),
    [windowId, setWindowId] = useState(0),
    [dialog, setDialog] = useState<TabDialog>(),
    [collapsed, setCollapsed] = useState(false),
    [message, setMessage] = useState(""),
    [batteryWarning, setBatteryWarning] = useState(""),
    [status, setStatus] = useState(""),
    [stats, setStats] = useState<{ summary: string; details: string }>(),
    [jobs, setJobs] = useState<TransferJob[]>([]),
    [deviceTransfers, setDeviceTransfers] = useState(0),
    [revision, setRevision] = useState(0),
    [activities, setActivities] = useState<Activity[]>([]),
    [visible, setVisible] = useState(true);
  // Use only the viewing PC's color preference. Never accept a theme from a peer.
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    let mode = "system";
    const apply = () => {
      document.documentElement.dataset.theme =
        mode === "system" ? (media.matches ? "dark" : "light") : mode;
    };
    const stop = window.remotePassport.listen((msg) => {
      if (msg.kind !== "viewer-color") return;
      mode = msg.mode;
      apply();
    });
    apply();
    media.addEventListener("change", apply);
    return () => {
      stop();
      media.removeEventListener("change", apply);
    };
  }, []);
  const initialized = useRef(false);
  const [draft, setDraft] = useState<NoteDraft>({ to: "", text: "", file: "" });
  const [sent, setSent] = useState<SentNote[]>([]);
  const [adding, setAdding] = useState(false);
  const [unread, setUnread] = useState(new Set<string>());
  const [redraw, setRedraw] = useState<{ frame: number }>();
  const [checking, setChecking] = useState(false);
  const [linkRecovery, setLinkRecovery] = useState("");
  const [localGuideLost, setLocalGuideLost] = useState(false);
  const [hostGuideLost, setHostGuideLost] = useState(false);
  const [slowRecovery, setSlowRecovery] = useState(false);
  const [stalled, setStalled] = useState(false);
  const recovering = !!redraw || checking;
  useEffect(() => {
    if (!recovering) {
      setSlowRecovery(false);
      return;
    }
    const notice = setTimeout(() => setSlowRecovery(true), 800);
    return () => clearTimeout(notice);
  }, [recovering]);
  useEffect(() => {
    if (!client || !redraw) return;
    // A stalled frame clock alone is not evidence of a dead connection.
    // Never reload and erase a note draft or interrupt a file transfer.
    const timeout = setTimeout(() => setStalled(true), 6000);
    // React has committed the visible panels. Refresh their existing xterm
    // buffers in place, then let main know the frame clock has advanced.
    for (const repaint of client.repaints) repaint();
    let next = requestAnimationFrame(() => {
      next = requestAnimationFrame(() => {
        void window.remotePassport
          .request({ kind: "viewer-frame", frame: redraw.frame })
          .catch(() => {});
        setRedraw((pending) => (pending === redraw ? undefined : pending));
      });
    });
    return () => {
      clearTimeout(timeout);
      cancelAnimationFrame(next);
      setStalled(false);
    };
  }, [client, redraw]);
  const error = (e: Error) => setMessage(e.message);
  useEffect(() => {
    const c = new Client((msg: RemoteMessage) => {
      switch (msg.kind) {
        case "diagnostic-received":
          setMessage(
            "상대 기기의 기록을 받았습니다. 입력 및 네트워크 진단을 다시 열어 확인하세요.",
          );
          break;
        case "visible":
          setVisible(msg.value);
          if (!msg.value) setRedraw(undefined);
          break;
        case "viewer-redraw":
          setVisible(true);
          setRedraw({ frame: msg.frame });
          break;
        case "link-recovery":
          setLinkRecovery(
            !msg.phase
              ? ""
              : msg.phase === "restart"
                ? "연결 경로 재설정 중 · 입력 일시 중지"
                : msg.phase === "checking"
                  ? "상대 응답 확인 중 · 입력 일시 중지"
                  : "연결 복구 중 · 입력 일시 중지",
          );
          break;
        case "checking":
          setChecking(msg.value);
          break;
        case "unread":
          setUnread((old) => new Set(old).add(msg.id));
          break;
        case "name":
          setName(msg.name);
          if (!initialized.current && msg.tab) setActive(msg.tab);
          initialized.current = true;
          break;
        case "local-guide":
          setLocalGuideLost(msg.waiting === true);
          break;
        case "host-guide":
          setHostGuideLost(msg.waiting === true);
          break;
        case "offline":
          setLinkRecovery("");
          setLocalGuideLost(false);
          setHostGuideLost(false);
          setState(undefined);
          setDialog(undefined);
          setUnread(new Set());
          setActivities([]);
          setBatteryWarning("");
          setJobs([]);
          setDeviceTransfers(0);
          setStats(undefined);
          setUsage(undefined);
          setStatus(msg.reason);
          break;
        case "battery":
          if (typeof msg.warning === "string")
            setBatteryWarning(msg.warning.slice(0, 180));
          break;
        case "workspace":
          setState(msg.value);
          setStatus("");
          break;
        case "device-usage":
          setUsage(msg.value);
          break;
        case "stats":
          setStats({ summary: msg.summary, details: msg.details });
          break;
        case "invalidate":
          setRevision((v) => v + 1);
          break;
        case "jobs":
          setJobs(msg.value);
          break;
      }
    });
    setClient(c);
    void c.connect();
    const visibility = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      c.close();
    };
  }, []);
  const supportsUsage = state?.deviceUsage === true;
  const watchingUsage = supportsUsage && showUsage && visible;
  useEffect(() => {
    setUsage(undefined);
    if (client && supportsUsage)
      void client.call("device-usage", watchingUsage).catch(() => {});
  }, [client, supportsUsage, watchingUsage]);
  useEffect(() => {
    if (!usage) return;
    // Stop displaying a stale value if the host stops sampling.
    const timeout = setTimeout(() => setUsage(undefined), 10000);
    return () => clearTimeout(timeout);
  }, [usage]);
  const tab = state?.tabs.find((t) => t.id === active),
    selected = tab?.window || windowId;
  const fitted = fitReport?.tab === active ? fitReport : undefined;
  useEffect(() => {
    if (tab)
      void window.remotePassport
        .request({ kind: "selected", tab: tab.id })
        .catch(() => {});
  }, [tab?.id]);
  useEffect(() => {
    if (state && unread.size) {
      const next = new Set<string>();
      for (const t of state.tabs) {
        if (visible && t === tab) continue;
        for (const p of panes(t.root)) if (unread.has(p.id)) next.add(p.id);
      }
      if (next.size !== unread.size) setUnread(next);
    }
  }, [state, tab, visible, unread]);
  useEffect(() => {
    if (!state) return;
    const id = state.windows.includes(selected) ? selected : state.windows[0];
    if (id !== windowId) setWindowId(id);
    if (!tab && !pages.includes(active))
      setActive(state.tabs.find((t) => t.window === id)?.id || "home");
  }, [state, active, selected]);
  useEffect(() => {
    if (active === "activity" && client && state)
      void client.call("activities").then(setActivities).catch(error);
  }, [active, client, revision, !!state]);
  const add = ({
    target,
    edge,
    template,
    hostId,
  }: {
    target?: string;
    edge?: "right" | "bottom";
    template?: string;
    hostId?: string;
  }) => {
    if (!client || !selected || adding) return;
    setAdding(true);
    void client
      .call<string>("add", {
        window: selected,
        hostId: hostId || undefined,
        target,
        edge,
        template,
      })
      .then((id) => setActive(id))
      .catch(error)
      .finally(() => setAdding(false));
  };
  const busy = adding || !selected;
  const openLocal = () => add({});
  let recoveryStatus = "";
  if (slowRecovery && recovering)
    recoveryStatus = redraw ? "화면 복구 중" : "응답 확인 중";
  if (stalled && redraw)
    recoveryStatus = "화면 응답 지연 · 원격 창을 다시 여세요";
  if (localGuideLost || hostGuideLost)
    recoveryStatus =
      (localGuideLost ? "내 PC" : "상대 PC") +
      " 안내 서버 재연결 중 · 5분 경과 시 직결 종료";
  if (linkRecovery) recoveryStatus = linkRecovery;
  const summary = state
    ? recoveryStatus || (stats?.summary ? "직결 · " + stats.summary : "직결")
    : status || "연결 준비 중";
  const details =
    state && !recoveryStatus && stats ? " · " + stats.details : "";
  const deviceStatus =
    watchingUsage && usage && !recoveryStatus
      ? `CPU ${usage.cpu}% · 메모리 ${usage.memory}%`
      : "";
  const linkStatus =
    summary + details + (deviceStatus ? " · 원격 기기 " + deviceStatus : "");
  useEffect(() => {
    if (!state || !client) return;
    const mac = navigator.platform.startsWith("Mac");
    const keys = defaultShortcuts[mac ? "darwin" : "win32"];
    const keydown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.repeat ||
        document.querySelector('[role="dialog"],[role="menu"]')
      )
        return;
      if (shortcutMatch(e, keys.newTab, mac)) {
        e.preventDefault();
        e.stopPropagation();
        openLocal();
      } else if (shortcutMatch(e, keys.activity, mac)) {
        e.preventDefault();
        e.stopPropagation();
        setActive("activity");
      }
    };
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [state, client, selected, adding]);
  const page = pages.includes(active) ? active : tab ? "workspace" : "home";
  const transferCount =
    deviceTransfers + jobs.filter((j) => j.state === "running").length;
  return (
    <div
      className={"app remote-view" + (collapsed ? " sidebar-collapsed" : "")}
    >
      <WindowHeading
        className="remote-heading"
        brand={viewerName}
        disabled={!state}
        caption={name || "원격 작업 공간"}
        collapsed={collapsed}
        onToggle={() => setCollapsed(!collapsed)}
        active={active}
        onActivity={() => setActive("activity")}
        beforeActivity={
          <>
            <span
              className={
                "orbit-status " +
                (state && !recoveryStatus
                  ? "connected"
                  : recoveryStatus || !status || status === "직결 시도 중"
                    ? "waiting"
                    : "offline")
              }
              role="status"
              aria-label={linkStatus}
              data-tooltip={linkStatus}
            >
              {summary}
              {details && <span className="orbit-link-details">{details}</span>}
              {deviceStatus && (
                <span className="orbit-device-usage">{deviceStatus}</span>
              )}
            </span>
            <IconButton
              label="입력 및 네트워크 진단"
              aria-haspopup="dialog"
              disabled={!client}
              onClick={() => setDiagnose(true)}
            >
              <SquareActivity size={17} />
            </IconButton>
          </>
        }
      >
        <IconButton
          label="원격 창 닫기"
          onClick={() =>
            void window.remotePassport
              .request({ kind: "closeViewer" })
              .catch(() => window.close())
          }
        >
          <LogOut size={17} />
        </IconButton>
      </WindowHeading>
      {state && client && (
        <WorkspaceSidebar
          label="원격 작업공간"
          active={active}
          navigate={setActive}
          onNew={openLocal}
          disabled={busy}
        >
          {state.windows.map((w) => (
            <Fragment key={w}>
              {state.windows.length > 1 && (
                <button
                  className="remote-window"
                  aria-pressed={w === selected}
                  aria-label={"창 " + w}
                  data-tooltip={"창 " + w}
                  onClick={() => {
                    setWindowId(w);
                    setActive(
                      state.tabs.find((t) => t.window === w)?.id || "home",
                    );
                  }}
                >
                  <AppWindow size={14} />
                  <span>창 {w}</span>
                </button>
              )}
              {state.tabs
                .filter((t) => t.window === w)
                .map((t) => (
                  <OrbitTab
                    key={t.id}
                    tab={t}
                    client={client}
                    state={state}
                    error={error}
                    active={active === t.id}
                    unread={unread}
                    onSelect={() => setActive(t.id)}
                    dialog={setDialog}
                  />
                ))}
            </Fragment>
          ))}
        </WorkspaceSidebar>
      )}
      <main
        className={
          "app-main " + (state && client ? "remote-body" : "orbit-offline")
        }
      >
        {batteryWarning && state && (
          <div className="remote-alert" role="alert">
            원격 기기 · {batteryWarning}
          </div>
        )}
        {message && (
          <div role="alert" className="remote-alert">
            {message}
            <button onClick={() => setMessage("")}>닫기</button>
          </div>
        )}
        {!state || !client ? (
          <div className="remote-empty">
            {status && status !== "직결 시도 중" ? (
              <WifiOff size={24} />
            ) : (
              <AppWindow size={24} />
            )}
            <h3>{status || "연결 준비 중"}</h3>
            <button
              className="primary"
              disabled={!client || !status || status === "직결 시도 중"}
              onClick={() => client?.connect(true)}
            >
              다시 연결
            </button>
          </div>
        ) : (
          <div className="orbit-content">
            {dialog && (
              <OrbitTabDialog
                key={dialog.kind + ":" + dialog.tab.id}
                {...dialog}
                client={client}
                state={state}
                onClose={() => setDialog(undefined)}
              />
            )}
            {page === "home" && (
              <WorkspaceHome
                title="한 작업 공간에서 로컬 AI와 SSH를 함께"
                description={
                  state.windows.length > 1
                    ? "창 " +
                      selected +
                      "에서 작업을 시작하거나 왼쪽에서 다른 창을 선택하세요."
                    : "원격 기기에서 AI 작업을 시작하고, 옆 패널에 서버를 연결하세요."
                }
                localDetail="원격 기기의 기본 셸로 작업"
                onLocal={openLocal}
                onHosts={() => setActive("hosts")}
                onTemplates={() => setActive("workspaceTemplates")}
                disabled={busy}
                hint="원격 창을 닫아도 작업은 계속 실행됩니다."
              >
                <button onClick={() => setActive("files")}>파일 열기</button>
              </WorkspaceHome>
            )}
            {(page === "hosts" || page === "workspaceTemplates") && (
              <RemoteLibrary
                key={page}
                hosts={page === "hosts"}
                state={state}
                disabled={busy}
                open={(id) =>
                  page === "hosts" ? add({ hostId: id }) : add({ template: id })
                }
              />
            )}
            {tab && (
              <div className="workspace-view" key={tab.id}>
                <div
                  className={
                    "workspace-bar workspace-actions" +
                    (tab.color ? " colored" : "")
                  }
                  style={tabStyle(tab.color)}
                >
                  <div className="row">
                    <strong data-tooltip={tab.name}>{tab.name}</strong>
                    {state.layoutActions && (
                      <button onClick={() => setDialog({ kind: "edit", tab })}>
                        탭 설정
                      </button>
                    )}
                    <WorkspaceConnections
                      root={tab.root}
                      sessions={state.sessions}
                      connect={async (p) => {
                        await client.call("connect", { id: p.id }).catch(error);
                      }}
                    />
                  </div>
                  <div className="row">
                    {state.layoutActions && (
                      <>
                        <IconButton
                          label="템플릿 저장"
                          disabled={state.templates.length >= 100}
                          onClick={() => setDialog({ kind: "template", tab })}
                        >
                          <Save size={17} />
                        </IconButton>
                        <IconButton
                          label="현재 탭 연결 종료"
                          onClick={() => setDialog({ kind: "disconnect", tab })}
                        >
                          <Unplug size={15} />
                        </IconButton>
                      </>
                    )}
                    <IconButton
                      label="외형"
                      aria-pressed={showAppearance}
                      className={showAppearance ? "active" : ""}
                      onClick={() => setShowAppearance((p) => !p)}
                    >
                      <Palette size={15} />
                    </IconButton>
                  </div>
                </div>
                {visible && (
                  <div className="workspace-body">
                    <div className="workspace-scroll">
                      <Panels
                        appearance={appearance}
                        fitMode={fitMode}
                        onFit={showAppearance ? setFitReport : undefined}
                        changeAppearance={changeAppearance}
                        client={client}
                        tab={tab}
                        state={state}
                        error={error}
                        select={setActive}
                        busy={busy}
                        add={(target, edge, hostId) =>
                          add({ target, edge, hostId })
                        }
                      />
                    </div>
                    {showAppearance && (
                      <aside className="toolbox">
                        <header>
                          <h3>터미널 외형</h3>
                          <IconButton
                            label="도구 패널 닫기"
                            onClick={() => setShowAppearance(false)}
                          >
                            <X size={16} />
                          </IconButton>
                        </header>
                        <div className="tool-body appearance-panel">
                          <p className="hint">
                            이 원격 창에만 임시로 적용합니다.
                          </p>
                          <div className="appearance-fields">
                            <label>
                              화면 맞춤
                              <select
                                value={fitMode}
                                onChange={(e) => {
                                  const mode = e.target.value as FitMode;
                                  if (mode === "manual")
                                    changeAppearance({
                                      fontSize: manualFontSize(
                                        fitted?.size ?? appearance.fontSize,
                                      ),
                                    });
                                  else setFitMode(mode);
                                }}
                              >
                                <option value="both">전체 맞춤</option>
                                <option value="width">가로 맞춤</option>
                                <option value="height">세로 맞춤</option>
                                <option value="original">원본 글자 크기</option>
                                <option value="manual">수동</option>
                              </select>
                            </label>
                            <p className="hint">
                              {fitHint(fitMode, fitted?.fallback)}
                            </p>
                            <TerminalDisplayFields
                              fontSizePending={fitMode !== "manual" && !fitted}
                              appearance={
                                fitMode !== "manual" && fitted
                                  ? { ...appearance, fontSize: fitted.size }
                                  : appearance
                              }
                              change={changeAppearance}
                            />
                          </div>
                          <div className="section-line" />
                          <TerminalThemeList
                            appearance={appearance}
                            change={changeAppearance}
                          />
                        </div>
                      </aside>
                    )}
                  </div>
                )}
              </div>
            )}
            {adding && (
              <div className="orbit-progress" role="status">
                원격지에서 터미널을 여는 중입니다.
              </div>
            )}
            <Files
              client={client}
              state={state}
              jobs={jobs}
              onRunning={setDeviceTransfers}
              hidden={active !== "files"}
              error={error}
            />
            <Notes
              sent={sent}
              setSent={setSent}
              draft={draft}
              setDraft={setDraft}
              client={client}
              revision={revision}
              hidden={active !== "sharing"}
              error={error}
            />
            {active === "activity" && (
              <div className="remote-page">
                <h2>
                  <Bell size={17} /> 알림함
                </h2>
                {!activities.length && <p>새 알림이 없습니다.</p>}
                {activities.map((a) => (
                  <div className="remote-line" key={a.id}>
                    <strong>{a.title}</strong>
                    <span>{a.body}</span>
                    <button
                      disabled={!state.tabs.some((t) => t.id === a.workspaceId)}
                      onClick={() => {
                        setActive(a.workspaceId);
                        void client
                          .call("activity.read", { id: a.id })
                          .catch(error);
                      }}
                    >
                      탭 열기
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
      <footer className="app-status">
        <div>
          <Monitor size={13} />
          <span>원격 작업 공간</span>
          {state && (
            <>
              <span className="divider" />
              <span>
                창 {selected} · 탭{" "}
                {state.tabs.filter((t) => t.window === selected).length}개
              </span>
            </>
          )}
        </div>
        <div>
          {transferCount > 0 && <span>{transferCount}개 전송 중</span>}
          <span>{state ? "원격 창을 닫아도 작업은 유지됩니다." : name}</span>
        </div>
      </footer>
      {diagnose && client && (
        <DiagnosticDialog
          log={client.diagnostics}
          device={
            supportsUsage
              ? {
                  enabled: showUsage,
                  toggle: setShowUsage,
                  status: deviceStatus,
                }
              : undefined
          }
          close={() => setDiagnose(false)}
        />
      )}
      <Tooltips />
    </div>
  );
}
