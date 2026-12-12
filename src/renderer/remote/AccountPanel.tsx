import { useEffect, useState } from "react";
import { Server, KeyRound } from "lucide-react";
import type { GroupState } from "../../shared/remote";

export function AccountPanel({ state }: { state: GroupState }) {
  const [key, setKey] = useState(""),
    [busy, setBusy] = useState(""),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [url, setUrl] = useState(state.server || ""),
    [show, setShow] = useState(false);
  const registered = state.devices.some((d) => d.id === state.id);
  const online = state.devices.filter((d) => d.online).length;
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
      <div className="account-identity">
        <div>
          <small>내 계정</small>
          <h3>{state.accountName || (registered ? "기본 계정" : "등록 중")}</h3>
        </div>
        <div>
          <small>등록 기기</small>
          <strong>{state.devices.length}대</strong>
        </div>
        <div>
          <small>온라인</small>
          <strong>{state.serverOnline ? online + "대" : "확인 중"}</strong>
        </div>
        <div>
          <small>승인 대기</small>
          <strong>{state.requests.length}건</strong>
        </div>
      </div>
      <div className="guide-line">
        <Server size={16} />
        <strong>안내 서버</strong>
        <span className={state.serverOnline ? "connected" : ""}>
          {state.serverOnline ? "연결됨" : "미연결"}
        </span>
        <code>{state.server || "주소 확인 필요"}</code>
        <button
          aria-expanded={show}
          disabled={!!busy}
          onClick={() => {
            if (show) setUrl(state.server || "");
            setShow(!show);
            setError("");
            setMessage("");
          }}
        >
          서버 설정
        </button>
      </div>
      {show && (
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
            같은 서버의 새 주소와 포트를 입력하세요. TLS 인증서와 계정을 확인한
            뒤 저장합니다. STUN 설정이 바뀌었다면 새 등록키로 갱신하세요.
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
      )}
      {registered && (
        <div className="guide-actions invite">
          <p>
            {state.inviteUntil
              ? "사용 대기 · " +
                new Date(state.inviteUntil).toLocaleTimeString("ko-KR") +
                " 만료"
              : "다른 기기에 연결키를 입력한 뒤 이 계정에서 승인하세요."}
          </p>
          {state.inviteUntil && !key && (
            <button
              disabled={!!busy}
              className="danger"
              onClick={() => request("cancel")}
            >
              연결키 취소
            </button>
          )}
          <button
            className="primary"
            disabled={!!busy || !state.serverOnline}
            onClick={() => request("invite")}
          >
            <KeyRound size={14} /> 연결키 발급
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
            aria-label="일회용 연결키"
            readOnly
            value={key}
            spellCheck={false}
            onFocus={(e) => e.target.select()}
          />
          <div className="guide-actions">
            <button onClick={() => setKey("")}>숨기기</button>
            <button
              className="danger"
              disabled={!!busy}
              onClick={() => request("cancel")}
            >
              연결키 취소
            </button>
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(key);
                  setError("");
                  setMessage("연결키를 복사했습니다.");
                } catch {
                  setMessage("");
                  setError("연결키를 선택하고 복사하세요.");
                }
              }}
            >
              연결키 복사
            </button>
          </div>
        </div>
      )}
      {busy ? (
        <p role="status">서버 응답을 기다리는 중…</p>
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
