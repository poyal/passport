import { useState } from "react";
import { Download, Send } from "lucide-react";
import { Modal } from "../components";
import type { Diagnostics } from "./diagnostics";

export function DiagnosticDialog({
  log,
  close,
}: {
  log: Diagnostics;
  close: () => void;
}) {
  // Freeze the exact snapshot the user reviews. Reopening refreshes it.
  const [samples] = useState(() => log.snapshot());
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const total = (
    key: "inputs" | "replies" | "failures" | "slowReplies" | "disconnects",
  ) => samples.reduce((n, row) => n + (row[key] ?? 0), 0);
  const peak = (
    key:
      "queueMs" | "replyMs" | "hostMs" | "renderMs" | "rttMs" | "bufferedKiB",
    unit = "ms",
  ) => {
    const values = samples.map((r) => r[key]).filter((v) => v !== undefined);
    return values.length ? Math.max(...values) + " " + unit : "—";
  };
  const submit = async (send: boolean) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await window.remotePassport.request({
        kind: send ? "diagnostics.send" : "diagnostics.save",
        samples,
      });
      if (send) setReceipt(result);
      else if (result) setNotice("이 기기에 JSON 파일을 저장했습니다.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const disabled = busy || !samples.length;
  return (
    <Modal
      title="입력 및 네트워크 진단"
      className="orbit-diagnostics"
      onClose={() => {
        if (!busy) close();
      }}
    >
      <p>이 창을 열기 전 최근 10분 · 5초 구간별 최댓값</p>
      <dl>
        {[
          ["전송 전 대기", peak("queueMs")],
          ["입력 응답", peak("replyMs")],
          ["상대 PC 접수 처리", peak("hostMs")],
          ["네트워크 왕복", peak("rttMs")],
          ["화면 갱신 대기", peak("renderMs")],
          ["전송 대기량", peak("bufferedKiB", "KiB")],
        ].map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="diagnostic-summary">
        <span>입력 요청 {total("inputs")}건</span>
        <span className={total("replies") ? "metric-ok" : ""}>
          응답 {total("replies")}건
        </span>
        <span className={total("slowReplies") ? "metric-issue" : ""}>
          200ms 이상 {total("slowReplies")}건
        </span>
        <span className={total("failures") ? "metric-error" : ""}>
          실패 {total("failures")}건
        </span>
        <span className={total("disconnects") ? "metric-error" : ""}>
          연결 끊김 {total("disconnects")}회
        </span>
      </div>
      <p>
        입력 응답은 상대 PC가 입력을 접수하고 답할 때까지입니다. 화면 갱신은
        출력 수신 뒤 별도로 측정합니다. 측정값이 없으면 —로 표시합니다.
      </p>
      <p className="diagnostic-privacy">
        보내기를 누르면 등록한 안내 서버의 관리자가 보낸 기기와 앱 버전,
        운영체제, 입력 및 통신 통계를 확인할 수 있습니다. 계정별 최근 20건을
        보관합니다. 입력 내용, 터미널 본문, IP 주소는 기록에 포함하지 않습니다.
      </p>
      <div role="status" className="mint">
        {receipt && <div>서버에 저장했습니다. 접수 번호 {receipt}</div>}
        {busy ? "처리 중…" : notice}
      </div>
      {error && (
        <p role="alert" className="danger">
          {error}
        </p>
      )}
      {!samples.length && (
        <p>아직 기록이 없습니다. 연결 후 다시 열어 주세요.</p>
      )}
      <div className="modal-actions">
        <button disabled={disabled} onClick={() => void submit(false)}>
          <Download size={14} />
          파일로 저장
        </button>
        <button
          className="primary"
          disabled={disabled || !!receipt}
          onClick={() => void submit(true)}
        >
          <Send size={14} />
          진단 기록 보내기
        </button>
      </div>
    </Modal>
  );
}
