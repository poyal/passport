import { useEffect, useRef, useState } from "react";
import {
  AppWindow,
  ArrowUpRight,
  FileText,
  FolderOpen,
  Bell,
  Terminal,
} from "lucide-react";
import { panes } from "../../shared/layout";
import type { RemoteWorkspace, RemoteMessage } from "../../shared/remote";
import type { Activity, TransferJob } from "../../shared/model";
import { Client } from "./client";
import { Panels } from "./Workspace";
import { Files, Notes } from "./Tools";

export function Viewer() {
  const [client, setClient] = useState<Client>(),
    [state, setState] = useState<RemoteWorkspace>(),
    [name, setName] = useState(""),
    [active, setActive] = useState(""),
    [windowId, setWindowId] = useState(0),
    [host, setHost] = useState(""),
    [message, setMessage] = useState(""),
    [batteryWarning, setBatteryWarning] = useState(""),
    [status, setStatus] = useState(""),
    [stats, setStats] = useState(""),
    [jobs, setJobs] = useState<TransferJob[]>([]),
    [revision, setRevision] = useState(0),
    [activities, setActivities] = useState<Activity[]>([]),
    [visible, setVisible] = useState(true);
  const initialized = useRef(false);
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
    if (tab && visible && unread.size) {
      const next = new Set(unread);
      for (const pane of panes(tab.root)) next.delete(pane.id);
      if (next.size !== unread.size) setUnread(next);
    }
  }, [tab, visible, unread]);
  useEffect(() => {
    if (!state) return;
    const id = state.windows.includes(selected) ? selected : state.windows[0];
    if (id !== windowId) setWindowId(id);
    if (!tab && !["notes", "files", "activity"].includes(active))
      setActive(state.tabs.find((t) => t.window === id)?.id || "");
  }, [state, active]);
  useEffect(() => {
    if (active === "activity" && client && state)
      void client.call("activities").then(setActivities).catch(error);
  }, [active, client, revision, !!state]);
  const add = (
    target?: string,
    edge?: "right" | "bottom",
    template?: string,
  ) => {
    if (!client || !selected || adding) return;
    setAdding(true);
    void client
      .call<string>("add", {
        window: selected,
        hostId: host || undefined,
        target,
        edge,
        template,
      })
      .then((id) => setActive(id))
      .catch(error)
      .finally(() => setAdding(false));
  };
  return (
    <div className="remote-view">
      <header className="remote-line">
        <AppWindow size={19} />
        <strong>원격 · {name || "Passport"}</strong>
        <span>{state ? "직결 · " + stats : status}</span>
        <button
          onClick={() =>
            void window.remotePassport
              .request({ kind: "closeViewer" })
              .catch(() => window.close())
          }
        >
          원격 창 닫기
        </button>
      </header>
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
          <h3>{status}</h3>
          <button
            disabled={status === "직결 시도 중"}
            onClick={() => client?.connect()}
          >
            다시 연결
          </button>
        </div>
      ) : (
        <div className="remote-body">
          <aside>
            <button
              className={active === "files" ? "chosen" : ""}
              onClick={() => setActive("files")}
            >
              <FolderOpen size={15} />
              파일
            </button>
            <button
              className={active === "notes" ? "chosen" : ""}
              onClick={() => setActive("notes")}
            >
              <FileText size={15} />
              쪽지
            </button>
            <button
              className={active === "activity" ? "chosen" : ""}
              onClick={() => setActive("activity")}
            >
              <Bell size={15} />
              알림함
            </button>
            {state.windows.map((w) => (
              <section key={w}>
                <button
                  className="remote-window"
                  onClick={() => {
                    setWindowId(w);
                    setActive(state.tabs.find((t) => t.window === w)?.id || "");
                  }}
                >
                  창 {w}
                  {w === selected ? " · 선택됨" : ""}
                </button>
                {state.tabs
                  .filter((t) => t.window === w)
                  .map((t) => (
                    <button
                      key={t.id}
                      className={active === t.id ? "chosen" : ""}
                      onClick={() => setActive(t.id)}
                    >
                      <Terminal size={14} />
                      <span>{t.name}</span>
                      <small>
                        {panes(t.root).some((p) => unread.has(p.id))
                          ? "● "
                          : ""}
                        {panes(t.root).length}
                      </small>
                    </button>
                  ))}
              </section>
            ))}
          </aside>
          <main>
            <div className="remote-tools">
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
                disabled={adding}
                className="primary"
                onClick={() => add()}
              >
                새 탭
              </button>
              {!!state.templates.length && (
                <select
                  value=""
                  aria-label="템플릿 열기"
                  onChange={(e) => add(undefined, undefined, e.target.value)}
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
              {tab && (
                <>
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
                  <button
                    onClick={() =>
                      window.remotePassport
                        .request({ kind: "popout", tab: tab.id })
                        .catch(error)
                    }
                  >
                    별도 창 <ArrowUpRight size={14} />
                  </button>
                </>
              )}
            </div>
            {adding && (
              <div className="remote-empty">
                원격지에서 터미널을 여는 중입니다.
              </div>
            )}
            {tab && visible && !adding && (
              <Panels
                key={tab.id}
                client={client}
                tab={tab}
                state={state}
                node={tab.root}
                error={error}
                add={add}
              />
            )}
            <Files
              client={client}
              state={state}
              jobs={jobs}
              hidden={active !== "files"}
              error={error}
            />
            <Notes
              client={client}
              revision={revision}
              hidden={active !== "notes"}
              error={error}
            />
            {active === "activity" && (
              <div className="remote-page">
                <h2>알림함</h2>
                {!activities.length && <p>새 알림이 없습니다.</p>}
                {activities.map((a) => (
                  <div className="remote-line" key={a.id}>
                    <strong>{a.title}</strong>
                    <span>{a.body}</span>
                    <button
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
            {!active && (
              <div className="remote-empty">
                원격지 창을 선택하고 새 탭을 여세요.
              </div>
            )}
          </main>
        </div>
      )}
    </div>
  );
}
