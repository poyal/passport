import { useEffect, useState } from "react";
import { LockKeyhole } from "lucide-react";
import { Viewer } from "./Viewer";

export function LockedViewer() {
  const [name, setName] = useState(""),
    [remember, setRemember] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  const bridge = window.remotePassport;
  useEffect(() => {
    void bridge
      .request({ kind: "lockedName" })
      .then(setName)
      .catch((e) => setError(e.message));
  }, []);
  if (ready) return <Viewer />;
  async function resume() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await bridge.request({ kind: "unlockViewer", remember });
      setReady(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <main className="orbit-unlock">
      <section aria-labelledby="locked-viewer-title">
        <div>
          <LockKeyhole size={24} aria-hidden="true" />
          <h2 id="locked-viewer-title">{name || "원격 창"} · 잠김</h2>
          <p>이 PC가 잠겨 원격 연결을 종료했습니다.</p>
        </div>
        <label className="orbit-remember">
          <input
            type="checkbox"
            aria-labelledby="remember-title"
            aria-describedby="remember-duration"
            disabled={pending}
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          <span>
            <strong id="remember-title">
              이 기기에 다시 접속할 때 인증 생략
            </strong>
            <small id="remember-duration">
              이 PC를 잠그거나 Passport를 종료할 때까지
            </small>
          </span>
        </label>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button onClick={() => void bridge.request({ kind: "closeViewer" })}>
            닫기
          </button>
          <button
            disabled={pending}
            className="primary"
            onClick={() => void resume()}
          >
            {pending ? "인증 확인 중…" : "인증 후 다시 연결"}
          </button>
        </footer>
      </section>
    </main>
  );
}
