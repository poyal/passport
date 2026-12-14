import { useEffect, useRef, useState } from "react";
import { Server, KeyRound, UsersRound } from "lucide-react";
import type { GroupState } from "../../shared/remote";
import { api } from "../api";

export function AccountPanel({
  state,
  serverSettings,
}: {
  state: GroupState;
  serverSettings: boolean;
}) {
  const [key, setKey] = useState(""),
    [busy, setBusy] = useState(""),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [url, setUrl] = useState(state.server || "");
  const registered = state.devices.some((d) => d.id === state.id);
  const online = state.devices.filter((d) => d.online).length;
  const inviteField = useRef<HTMLInputElement>(null);
  useEffect(() => setUrl(state.server || ""), [state.server]);
  useEffect(() => {
    const hide = () => {
      setKey("");
      setMessage("");
    };
    const timer = window.setTimeout(hide, 60000);
    document.addEventListener("visibilitychange", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [key]);
  useEffect(() => {
    if (!registered || !state.serverOnline || !state.inviteUntil) setKey("");
  }, [state.serverOnline, state.inviteUntil, registered]);
  async function copyInvite() {
    const input = inviteField.current;
    if (!input || !key || busy) return;
    setBusy("copy");
    setMessage("");
    setError("");
    try {
      await api.call("clipboard.write", { text: key });
      if (input === inviteField.current) setMessage("연결키를 복사했습니다.");
    } catch {
      if (input !== inviteField.current || document.hidden) return;
      input.focus();
      input.select();
      const shortcut = navigator.platform.startsWith("Mac") ? "⌘C" : "Ctrl+C";
      setError(
        `자동 복사에 실패했습니다. ${shortcut}로 선택된 연결키를 복사하세요.`,
      );
    } finally {
      setBusy("");
    }
  }
  async function request(action: string) {
    if (busy) return;
    setMessage("");
    setError("");
    setBusy(action);
    try {
      const result = await window.remotePassport.request({
        kind: "guide." + action,
        url,
      });
      if (action === "invite") {
        setKey(result);
      }
      if (action === "cancel") {
        setKey("");
        setMessage("연결키를 취소했습니다.");
      }
      if (action === "verify") setMessage("서버 인증서와 계정을 확인했습니다.");
      if (action === "update") setMessage("주소를 저장하고 다시 연결합니다.");
      if (action === "reconnect") setMessage("서버에 다시 연결합니다.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="account-panel">
      {!serverSettings && (
        <div className="account-identity">
          <div className="account-symbol">
            <UsersRound size={22} />
          </div>
          <div className="account-details">
            <h3>
              {state.accountName || (registered ? "기본 계정" : "등록 중")}
            </h3>
            <div className="account-counts">
              <span>등록 기기 {state.devices.length}대</span>
              <span
                className="orbit-presence"
                data-presence={
                  !state.serverOnline
                    ? "unknown"
                    : online
                      ? "online"
                      : "offline"
                }
              >
                {state.serverOnline
                  ? "온라인 " + online + "대"
                  : "상태 확인 중"}
              </span>
              {!!state.requests.length && (
                <span className="attention">
                  승인 대기 {state.requests.length}건
                </span>
              )}
            </div>
          </div>
          {registered && (
            <button
              className="issue-link"
              disabled={!!busy || !state.serverOnline}
              onClick={() => request("invite")}
            >
              <KeyRound size={14} /> 연결키 발급
            </button>
          )}
        </div>
      )}
      {serverSettings && (
        <>
          <div className="guide-line">
            <Server size={16} />
            <strong>안내 서버</strong>
            <span className={state.serverOnline ? "connected" : ""}>
              {state.serverOnline ? "연결됨" : "미연결"}
            </span>
            <code>{state.server || "주소 확인 필요"}</code>
          </div>
          <div className="guide-edit">
            <label>
              서버 주소
              <input
                value={url}
                maxLength={280}
                disabled={!!busy || !registered}
                placeholder="tls://guide.example.org:47431"
                onChange={(e) => {
                  setUrl(e.target.value);
                  setMessage("");
                  setError("");
                }}
              />
            </label>
            <p>
              같은 서버의 새 주소와 포트를 입력하세요. TLS 인증서와 계정을
              확인한 뒤 저장합니다. STUN 설정이 바뀌었다면 새 등록키로
              갱신하세요.
            </p>
            {state.lastOnline && (
              <p>
                최근 기기 목록 동기화 ·{" "}
                {new Date(state.lastOnline).toLocaleString("ko-KR")}
              </p>
            )}
            <div className="guide-actions">
              <button disabled={!!busy} onClick={() => request("reconnect")}>
                다시 연결
              </button>
              <button
                disabled={!!busy || !registered || !url.trim()}
                onClick={() => request("verify")}
              >
                연결 확인
              </button>
              <button
                className="primary"
                disabled={
                  !!busy || !registered || !url.trim() || url === state.server
                }
                onClick={() => request("update")}
              >
                주소 저장
              </button>
            </div>
          </div>
        </>
      )}
      {!serverSettings && registered && state.inviteUntil && !key && (
        <div className="guide-actions invite">
          <p>
            연결키 사용 대기 ·{" "}
            {new Date(state.inviteUntil).toLocaleTimeString("ko-KR")} 만료
          </p>
          <button
            disabled={!!busy}
            className="danger"
            onClick={() => request("cancel")}
          >
            연결키 취소
          </button>
        </div>
      )}
      {key && (
        <div className="guide-edit invite-key">
          <p>
            한 기기만 사용 가능 · 10분 유효 · 60초 뒤 숨김. 새로 발급하면 이
            기기에서 발급한 이전 연결키는 취소됩니다.
          </p>
          <input
            ref={inviteField}
            aria-label="일회용 연결키"
            readOnly
            value={key}
            spellCheck={false}
            onFocus={(e) => e.target.select()}
          />
          <div className="guide-actions">
            <button
              onClick={() => {
                setKey("");
                setMessage("");
                setError("");
              }}
            >
              숨기기
            </button>
            <button
              className="danger"
              disabled={!!busy}
              onClick={() => request("cancel")}
            >
              연결키 취소
            </button>
            <button disabled={!!busy} onClick={copyInvite}>
              연결키 복사
            </button>
          </div>
        </div>
      )}
      {busy ? (
        <p role="status">
          {busy === "copy" ? "연결키 복사 중…" : "서버 응답을 기다리는 중…"}
        </p>
      ) : error ? (
        <p role="alert" className="danger">
          {error}
        </p>
      ) : (
        message && <p role="status">{message}</p>
      )}
    </section>
  );
}
