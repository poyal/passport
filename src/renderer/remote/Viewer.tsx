import { useEffect, useRef, useState } from "react";
import {
  AppWindow,
  ArrowUpRight,
  LogOut,
  Monitor,
  Server,
  Plus,
  WifiOff,
  Bell,
  Terminal,
} from "lucide-react";
import { panes } from "../../shared/layout";
import {
  viewerName,
  type RemoteWorkspace,
  type RemoteMessage,
} from "../../shared/remote";
import type { Activity, TransferJob } from "../../shared/model";
import { Client } from "./client";
import { Panels } from "./Workspace";
import { Files, Notes, type NoteDraft, type SentNote } from "./Tools";

import {
  WindowHeading,
  WorkspaceSidebar,
  WorkspaceHome,
  WorkspaceConnections,
} from "../WorkspaceChrome";
import { IconButton, Tooltips } from "../components";
import { LocalIcon } from "../LocalIcon";
import { RemoteLibrary } from "./Library";

const pages = [
  "home",
  "hosts",
  "workspaceTemplates",
  "sharing",
  "files",
  "activity",
];
export function Viewer() {
  const [client, setClient] = useState<Client>(),
    [state, setState] = useState<RemoteWorkspace>(),
    [name, setName] = useState(""),
    [active, setActive] = useState(""),
    [windowId, setWindowId] = useState(0),
    [host, setHost] = useState(""),
    [collapsed, setCollapsed] = useState(false),
    [message, setMessage] = useState(""),
    [batteryWarning, setBatteryWarning] = useState(""),
    [status, setStatus] = useState(""),
    [stats, setStats] = useState(""),
    [jobs, setJobs] = useState<TransferJob[]>([]),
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
  const error = (e: Error) => setMessage(e.message);
  useEffect(() => {
    const c = new Client((msg: RemoteMessage) => {
      switch (msg.kind) {
        case "visible":
          setVisible(msg.value);
          break;
        case "unread":
          setUnread((old) => new Set(old).add(msg.id));
          break;
        case "name":
          setName(msg.name);
          if (!initialized.current && msg.tab) setActive(msg.tab);
          initialized.current = true;
          break;
        case "offline":
          setState(undefined);
          setUnread(new Set());
          setActivities([]);
          setBatteryWarning("");
          setJobs([]);
          setStats("");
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
        case "stats":
          setStats(msg.text);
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
  const tab = state?.tabs.find((t) => t.id === active),
    selected = tab?.window || windowId;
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
    if (host && !state.hosts.some((h) => h.protocol === "ssh" && h.id === host))
      setHost("");
    const id = state.windows.includes(selected) ? selected : state.windows[0];
    if (id !== windowId) setWindowId(id);
    if (!tab && !pages.includes(active))
      setActive(state.tabs.find((t) => t.window === id)?.id || "home");
  }, [state, active, selected, host]);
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
  const linkStatus = state
    ? stats
      ? "직결 · " + stats
      : "직결"
    : status || "연결 준비 중";
  const page = pages.includes(active) ? active : tab ? "workspace" : "home";
  const transferCount = jobs.filter((j) => j.state === "running").length;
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
          <span
            className={"orbit-status" + (state ? " connected" : "")}
            role="status"
            data-tooltip={linkStatus}
          >
            {linkStatus}
          </span>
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
          newLabel="새 로컬 터미널"
          disabled={busy}
        >
          {state.windows.map((w) => (
            <section key={w} aria-label={"창 " + w}>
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
              {state.tabs
                .filter((t) => t.window === w)
                .map((t) => {
                  const list = panes(t.root);
                  const first = list[0];
                  const agent = state.sessions[first.id]?.activeAgent;
                  const isSSH = state.hosts.some((h) => h.id === first.hostId);
                  const hasUnread = list.some((p) => unread.has(p.id));
                  return (
                    <div
                      key={t.id}
                      className={
                        "app-tab workspace-tab" +
                        (active === t.id ? " active" : "")
                      }
                    >
                      <button
                        className={
                          "workspace-select" +
                          (active === t.id ? " chosen" : "")
                        }
                        aria-current={active === t.id ? "page" : undefined}
                        aria-label={t.name}
                        data-tooltip={t.name + (hasUnread ? " · 새 출력" : "")}
                        onClick={() => setActive(t.id)}
                      >
                        <span className="workspace-mark">
                          {agent === "codex" || agent === "claude" ? (
                            <LocalIcon kind={agent} />
                          ) : isSSH ? (
                            <Server size={19} />
                          ) : (
                            <Terminal size={20} />
                          )}
                          {list.length > 1 && (
                            <small className="workspace-extra">
                              +{list.length - 1}
                            </small>
                          )}
                          {hasUnread && (
                            <span className="unread-dot" aria-label="새 출력" />
                          )}
                        </span>
                        <span className="workspace-name">{t.name}</span>
                      </button>
                    </div>
                  );
                })}
            </section>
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
              onClick={() => client?.connect()}
            >
              다시 연결
            </button>
          </div>
        ) : (
          <div className="orbit-content">
            {page === "home" && (
              <WorkspaceHome
                title={name + "에서 작업 이어가기"}
                description={
                  "창 " +
                  selected +
                  "에 터미널을 열거나 왼쪽에서 작업 중인 탭을 선택하세요."
                }
                localDetail="원격 기기에서 새 셸 시작"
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
                <div className="workspace-bar workspace-actions">
                  <div className="row">
                    <strong data-tooltip={tab.name}>{tab.name}</strong>
                    <WorkspaceConnections
                      root={tab.root}
                      sessions={state.sessions}
                      connect={async (p) => {
                        await client.call("connect", { id: p.id }).catch(error);
                      }}
                    />
                  </div>
                  <div className="row">
                    <select
                      aria-label="터미널 종류"
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                    >
                      <option value="">로컬 터미널</option>
                      {state.hosts
                        .filter((h) => h.protocol === "ssh")
                        .map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name}
                          </option>
                        ))}
                    </select>
                    <button
                      disabled={busy}
                      onClick={() => add({ hostId: host })}
                    >
                      <Plus size={14} />새 탭
                    </button>
                    {!!state.templates.length && (
                      <select
                        value=""
                        disabled={busy}
                        aria-label="템플릿 열기"
                        onChange={(e) => add({ template: e.target.value })}
                      >
                        <option disabled value="">
                          템플릿 열기
                        </option>
                        {state.templates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <select
                      value=""
                      aria-label="탭 이동"
                      onChange={(e) =>
                        client
                          .call("move", {
                            id: panes(tab.root)[0].id,
                            workspaceId: tab.id,
                            target: Number(e.target.value) || undefined,
                          })
                          .catch(error)
                      }
                    >
                      <option disabled value="">
                        탭 이동
                      </option>
                      {state.windows
                        .filter((w) => w !== selected)
                        .map((w) => (
                          <option key={w} value={w}>
                            창 {w}
                          </option>
                        ))}
                      <option value="new">원격지 새 창</option>
                    </select>
                    <IconButton
                      label="별도 창"
                      onClick={() =>
                        void window.remotePassport
                          .request({ kind: "popout", tab: tab.id })
                          .catch(error)
                      }
                    >
                      <ArrowUpRight size={16} />
                    </IconButton>
                  </div>
                </div>
                {visible && (
                  <div className="workspace-body">
                    <div className="workspace-scroll">
                      <Panels
                        client={client}
                        tab={tab}
                        state={state}
                        error={error}
                        add={(target, edge) =>
                          add({ target, edge, hostId: host })
                        }
                      />
                    </div>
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
      <Tooltips />
    </div>
  );
}
