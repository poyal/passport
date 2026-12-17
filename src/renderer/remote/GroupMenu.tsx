import { AccountPanel } from "./AccountPanel";
import { useEffect, useState } from "react";
import {
  MonitorSmartphone,
  ArrowUpRight,
  ShieldCheck,
  Monitor,
  Power,
  Trash2,
  X,
  Server,
  BatteryCharging,
} from "lucide-react";
import { createPortal } from "react-dom";
import { Modal } from "../components";
import type { GroupState, RemoteMessage } from "../../shared/remote";
import { PowerOptions } from "./PowerOptions";

export function GroupMenu() {
  const [state, setState] = useState<GroupState>(),
    [open, setOpen] = useState(false),
    [page, setPage] = useState<"devices" | "power" | "server">("devices"),
    [create, setCreate] = useState(false),
    [label, setLabel] = useState(""),
    [text, setText] = useState(""),
    [name, setName] = useState(""),
    [error, setError] = useState(""),
    [remember, setRemember] = useState(""),
    [verifying, setVerifying] = useState(false),
    [joining, setJoining] = useState(false),
    [waking, setWaking] = useState(""),
    [confirm, setConfirm] = useState("");
  const bridge = window.remotePassport;
  useEffect(() => {
    if (!state?.serverOnline) setConfirm("");
  }, [state?.serverOnline]);
  useEffect(() => {
    if (!open) {
      setRemember("");
      setPage("devices");
      setConfirm("");
      setText("");
      setError("");
    }
  }, [open]);
  useEffect(() => {
    const off = bridge.listen((msg) => {
      if (msg.kind === "group") setState(msg.value);
      if (msg.kind === "owner-locked") {
        setWaking("");
        setRemember("");
        setConfirm("");
      }
    });
    void bridge
      .request({ kind: "state" })
      .then(setState)
      .catch((e) => setError(e.message));
    return off;
  }, []);
  useEffect(() => {
    if (!waking) return;
    if (!open) {
      setWaking("");
      return;
    }
    const timer = window.setTimeout(() => {
      setWaking("");
      setError(
        "1분 안에 온라인 상태를 확인하지 못했습니다. 상대 기기와 안내 서버를 확인하세요.",
      );
    }, 60000);
    return () => window.clearTimeout(timer);
  }, [waking, open]);
  useEffect(() => {
    if (!open || !waking) return;
    const d = state?.devices.find((device) => device.id === waking);
    if (!d?.wakeTarget || !state?.power?.wake) setWaking("");
    else if (d.online) {
      setWaking("");
      void act("connect", { id: waking });
    }
  }, [open, waking, state]);
  const act = async (kind: string, args: Omit<RemoteMessage, "kind"> = {}) => {
    const authenticate = ["connect", "approve", "remove"].includes(kind);
    if (authenticate) {
      if (verifying) return;
      setVerifying(true);
    }
    if (kind === "connect") {
      args = { ...args, remember: remember === args.id };
      setRemember("");
    }
    if (kind === "join") {
      if (joining) return;
      setJoining(true);
    }
    setError("");
    setConfirm("");
    try {
      await bridge.request({ kind, ...args });
      if (kind === "join" || kind === "relocate") setText("");
      if (kind === "connect") setOpen(false);
      if (kind === "wake") setWaking(args.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      if (authenticate) setVerifying(false);
      if (kind === "join") setJoining(false);
    }
  };
  const live = state?.connections.filter((c) => c.incoming && c.ready) ?? [];
  const count = state?.requests.length;
  const viewers = new Set(live.map((c) => c.device)).size;
  const liveText = viewers ? "LIVE · " + viewers + "대에 스트리밍 중" : "";
  return (
    <>
      <button
        className={"remote-launch " + (live.length ? "live" : "")}
        aria-label="원격 접속"
        aria-description={liveText || undefined}
        title={
          liveText
            ? liveText + " · " + live.map((c) => c.name).join(", ")
            : "원격 접속"
        }
        onClick={() => setOpen(true)}
      >
        {viewers ? (
          <span role="status" className="live-label">
            {liveText}
          </span>
        ) : (
          <>
            <MonitorSmartphone size={16} /> 원격 접속
          </>
        )}
        {!!count && <b>{count}</b>}
      </button>
      {open &&
        createPortal(
          <Modal
            title="원격 접속"
            wide
            onClose={() => {
              setOpen(false);
              setLabel("");
              setCreate(false);
              setText("");
              setConfirm("");
              setError("");
            }}
            className="remote-menu"
          >
            {!!viewers && (
              <div className="sharing-alert" role="status">
                <b>● {liveText}</b>
                <span>{live.map((c) => c.name).join(", ")}</span>
              </div>
            )}
            {(!state?.registered || state.status !== "온라인") && (
              <div className="remote-line remote-identity">
                <ShieldCheck size={17} />
                <strong>{state?.name || "내 기기"}</strong>
                <code>{state?.id?.slice(0, 12)}</code>
                <span
                  className="orbit-presence"
                  data-presence={state?.serverOnline ? "waiting" : "unknown"}
                >
                  {state?.status}
                </span>
              </div>
            )}
            {verifying && (
              <p role="status">이 PC에서 본인 인증을 확인하고 있습니다.</p>
            )}
            {error && (
              <p role="alert" className="danger">
                {error}
              </p>
            )}
            {!state?.registered ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void act("join", {
                    name,
                    text,
                    ...(create ? { accountName: label } : {}),
                  });
                }}
              >
                <div
                  className="segmented enroll-mode"
                  role="group"
                  aria-label="등록 방법"
                >
                  <button
                    type="button"
                    disabled={joining}
                    aria-pressed={!create}
                    onClick={() => {
                      if (!create) return;
                      setCreate(false);
                      setText("");
                      setError("");
                    }}
                  >
                    기기 추가
                  </button>
                  <button
                    type="button"
                    disabled={joining}
                    aria-pressed={create}
                    onClick={() => {
                      if (create) return;
                      setCreate(true);
                      setText("");
                      setError("");
                    }}
                  >
                    계정 만들기
                  </button>
                </div>
                <h3>{create ? "새 개인 계정" : "내 계정에 기기 추가"}</h3>
                <p>
                  {create
                    ? "서버 관리 화면에서 앱 개설키를 받아 입력하세요. 첫 기기를 이 계정에 등록합니다."
                    : "등록한 앱에서 발급한 일회용 연결키를 입력하세요. 기존 그룹 등록키도 사용할 수 있습니다. 첫 기기 외에는 승인이 필요합니다."}
                </p>
                {create && (
                  <label>
                    계정 이름
                    <input
                      required
                      maxLength={48}
                      disabled={joining}
                      placeholder="예) 내 작업실"
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                    />
                  </label>
                )}
                <label>
                  기기 이름
                  <input
                    required
                    maxLength={48}
                    disabled={joining}
                    value={name}
                    placeholder="예) 집 Mac"
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label>
                  {create ? "개설키" : "연결키 · 그룹 등록키"}
                  <input
                    required
                    type="password"
                    autoComplete="off"
                    maxLength={1024}
                    disabled={joining}
                    value={text}
                    placeholder={
                      create
                        ? "passport-create1.…"
                        : "passport-link1.… 또는 passport1.…"
                    }
                    onChange={(e) => setText(e.target.value)}
                  />
                </label>
                <p>
                  승인한 기기끼리는 화면이 잠겨 있어도 이 계정의 셸과 파일을
                  사용할 수 있습니다. 본인이 관리하는 기기만 등록하세요.
                </p>
                <div className="modal-actions">
                  <button className="primary" type="submit" disabled={joining}>
                    {joining
                      ? "기기 등록 준비 중…"
                      : create
                        ? "계정 만들고 등록"
                        : "그룹 가입"}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <nav className="orbit-sections" aria-label="원격 접속 설정">
                  {(
                    [
                      ["devices", "내 기기", MonitorSmartphone],
                      ["power", "전원 관리", BatteryCharging],
                      ["server", "서버 설정", Server],
                    ] as const
                  ).map(([key, title, Icon]) =>
                    key !== "power" ||
                    (state.power && state.devices.length > 0) ? (
                      <button
                        key={key}
                        aria-label={title}
                        aria-pressed={page === key}
                        onClick={(e) => {
                          if (page === key) return;
                          setPage(key);
                          setText("");
                          setConfirm("");
                          setError("");
                          setRemember("");
                          e.currentTarget
                            .closest(".remote-menu")
                            ?.scrollTo(0, 0);
                        }}
                      >
                        <Icon size={15} />
                        {title}
                        {key === "devices" && !!count && <b>{count}</b>}
                        {key === "server" && (
                          <i
                            title={
                              state.serverOnline
                                ? "안내 서버 연결됨"
                                : "안내 서버 미연결"
                            }
                            data-presence={
                              state.serverOnline ? "online" : "unknown"
                            }
                          />
                        )}
                      </button>
                    ) : null,
                  )}
                </nav>
                {state.server && page !== "power" && (
                  <AccountPanel
                    key={state.id + page}
                    state={state}
                    serverSettings={page === "server"}
                  />
                )}
                {page === "devices" && (
                  <>
                    {!state.serverOnline && state.devices.length > 1 && (
                      <p role="status">
                        {state.connections.some((c) => c.ready) &&
                          "5분 안에 등록 상태를 확인하지 못하면 직결이 종료됩니다. 지금 중단하려면 현재 접속에서 연결 끊기를 누르세요. "}
                        안내 서버에 다시 연결되면 기기 등록을 해제할 수
                        있습니다.
                      </p>
                    )}
                    {!!state.requests.length && (
                      <>
                        <h3>기기 승인 대기</h3>
                        <p>
                          새 기기에 표시된 식별자를 대조하세요. 승인하면 내 그룹
                          전체에 접속할 수 있습니다.
                        </p>
                        {state.requests.map((d) => (
                          <div className="remote-line" key={d.id}>
                            <strong>{d.name}</strong>
                            <code>{d.id.slice(0, 12)}</code>
                            <button onClick={() => act("reject", d)}>
                              거절
                            </button>
                            <button
                              className="primary"
                              onClick={() => act("approve", d)}
                            >
                              승인
                            </button>
                          </div>
                        ))}
                      </>
                    )}
                    {!!state.connections.length && (
                      <>
                        <h3>현재 접속</h3>
                        {state.connections.map((c) => (
                          <div className="remote-line" key={c.sid}>
                            <strong>{c.name}</strong>
                            <span>
                              {c.ready
                                ? c.incoming
                                  ? "이 PC에 접속 · 조작 " + c.panes + "개"
                                  : "원격 창 사용 중"
                                : "직결 시도 중"}
                            </span>
                            {c.incoming && c.ready && c.eventLog && (
                              <button
                                title="이 기기와의 최근 연결·오류 기록 한 번 공유"
                                onClick={() =>
                                  act("diagnostics.share", { sid: c.sid })
                                }
                              >
                                진단 공유
                              </button>
                            )}
                            <button
                              onClick={() => act("disconnect", { sid: c.sid })}
                            >
                              연결 끊기
                            </button>
                          </div>
                        ))}
                        {!!live.length && (
                          <button
                            className="remote-reclaim"
                            onClick={() => act("reclaim")}
                          >
                            모든 패널 조작권 회수
                          </button>
                        )}
                      </>
                    )}
                    {state.devices.length > 0 && (
                      <>
                        <h3>내 계정의 기기</h3>
                        <div className="device-list">
                          {[...state.devices]
                            .sort(
                              (a, b) =>
                                Number(b.id === state.id) -
                                Number(a.id === state.id),
                            )
                            .map((d) => {
                              const self = d.id === state.id;
                              const pending = waking === d.id;
                              const online = !!state.serverOnline && d.online;
                              const wake =
                                !d.online && d.wakeTarget && state.power?.wake;
                              const remembered = state.remembered?.includes(
                                d.id,
                              );
                              const mode = pending
                                ? "waiting"
                                : !state.serverOnline
                                  ? "unknown"
                                  : online
                                    ? "online"
                                    : "offline";
                              const DeviceIcon = self
                                ? Monitor
                                : MonitorSmartphone;
                              return (
                                <div
                                  className="remote-line device-item"
                                  key={d.id}
                                  data-presence={mode}
                                >
                                  <div className="device-symbol">
                                    <DeviceIcon size={19} />
                                  </div>
                                  <div className="device-info">
                                    <strong>{d.name}</strong>
                                    <div>
                                      <code>{d.id.slice(0, 12)}</code>
                                      {self && (
                                        <span className="this-device">
                                          이 기기
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <span
                                    className="orbit-presence"
                                    data-presence={mode}
                                  >
                                    {pending
                                      ? "깨우는 중"
                                      : !state.serverOnline
                                        ? "확인 중"
                                        : online
                                          ? "온라인"
                                          : "오프라인"}
                                  </span>
                                  {!self && (
                                    <>
                                      <div className="device-actions">
                                        {pending ? (
                                          <button onClick={() => setWaking("")}>
                                            대기 취소
                                          </button>
                                        ) : wake ? (
                                          <button
                                            disabled={!!waking}
                                            onClick={() =>
                                              act("wake", { id: d.id })
                                            }
                                          >
                                            <Power size={14} /> 깨우고 접속
                                          </button>
                                        ) : (
                                          <button
                                            className={online ? "primary" : ""}
                                            disabled={verifying || !online}
                                            onClick={() =>
                                              act("connect", { id: d.id })
                                            }
                                          >
                                            접속 <ArrowUpRight size={14} />
                                          </button>
                                        )}
                                        {confirm === d.id ? (
                                          <>
                                            <button
                                              className="danger"
                                              disabled={
                                                !state.serverOnline || verifying
                                              }
                                              onClick={() =>
                                                act("remove", { id: d.id })
                                              }
                                            >
                                              해제 확인
                                            </button>
                                            <button
                                              aria-label="해제 취소"
                                              onClick={() => setConfirm("")}
                                            >
                                              <X size={14} />
                                            </button>
                                          </>
                                        ) : (
                                          <button
                                            className="remove-peer"
                                            aria-label="등록 해제"
                                            title="등록 해제"
                                            disabled={
                                              !state.serverOnline || verifying
                                            }
                                            onClick={() => setConfirm(d.id)}
                                          >
                                            <Trash2 size={15} />
                                          </button>
                                        )}
                                      </div>
                                      {remembered ? (
                                        <div className="orbit-remember saved">
                                          <ShieldCheck size={15} /> 인증 생략 중
                                          · PC 잠금 또는 앱 종료까지
                                          <button
                                            onClick={() =>
                                              act("auth.forget", { id: d.id })
                                            }
                                          >
                                            다음 접속부터 인증
                                          </button>
                                        </div>
                                      ) : (
                                        (online || wake) && (
                                          <label className="orbit-remember">
                                            <input
                                              type="checkbox"
                                              checked={remember === d.id}
                                              disabled={verifying}
                                              onChange={(e) =>
                                                setRemember(
                                                  e.target.checked ? d.id : "",
                                                )
                                              }
                                            />
                                            <span>
                                              다시 접속할 때 인증 생략{" "}
                                              <small>
                                                PC 잠금 또는 앱 종료까지
                                              </small>
                                            </span>
                                          </label>
                                        )
                                      )}
                                    </>
                                  )}
                                </div>
                              );
                            })}
                        </div>
                        {waking && (
                          <p role="status">
                            깨우기 신호를 보냈습니다. 1분 안에 온라인이 되면
                            접속합니다. 창을 닫으면 대기를 취소합니다.
                          </p>
                        )}
                        {state.devices.length === 1 && (
                          <p>
                            다른 기기에서 연결키로 가입하면 여기에 승인 요청이
                            표시됩니다.
                          </p>
                        )}
                      </>
                    )}
                  </>
                )}
                {state.power &&
                  state.devices.length > 0 &&
                  page !== "server" && (
                    <PowerOptions
                      state={state}
                      settings={state.power}
                      expanded={page === "power"}
                    />
                  )}
                {page === "server" && (
                  <>
                    <section className="orbit-setting">
                      <h3>등록키로 서버 주소와 STUN 갱신</h3>
                      <p>
                        같은 서버의 주소나 STUN 설정이 바뀌었을 때 새 등록키를
                        입력하세요. 기존 기기 승인은 유지됩니다.
                      </p>
                      <label>
                        새 등록키
                        <input
                          type="password"
                          autoComplete="off"
                          maxLength={1024}
                          value={text}
                          onChange={(e) => setText(e.target.value)}
                        />
                      </label>
                      <button
                        disabled={!text}
                        onClick={() => act("relocate", { text })}
                      >
                        주소 갱신
                      </button>
                    </section>
                    <section className="orbit-setting reset-device">
                      <h3>이 기기 초기화</h3>
                      <p>
                        이 PC에서 기기 키를 지웁니다. 다른 등록 기기에서 기존
                        항목도 해제하세요. 마지막 기기의 키를 잃으면 그룹을 다시
                        만들어야 합니다.
                      </p>
                      <button
                        className="danger"
                        onClick={() =>
                          confirm === "forget"
                            ? act("forget")
                            : setConfirm("forget")
                        }
                      >
                        {confirm === "forget" ? "삭제 확인" : "이 기기 키 삭제"}
                      </button>
                    </section>
                  </>
                )}
              </>
            )}
          </Modal>,
          document.body,
        )}
    </>
  );
}
