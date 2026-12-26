import { useState } from "react";
import { Download, Send } from "lucide-react";
import { Modal } from "../components";
import type { Diagnostics } from "./diagnostics";
import type { DiagnosticEvent, EventCode } from "../../shared/remote-events";
import type {
  DiagnosticSample,
  DisconnectTrigger,
} from "../../shared/remote-diagnostics";

const triggers: Record<DisconnectTrigger, string> = {
  rtcDisconnects: "WebRTC 연결 끊김",
  rtcFailures: "WebRTC 연결 실패",
  channelCloses: "통신 채널 종료",
  heartbeatTimeouts: "연결 유지 응답 없음",
  workspaceTimeouts: "작업 공간 확인 응답 없음",
  guideTimeouts: "안내 서버 연결 대기 만료",
  queueCloses: "전송 대기 한도 초과",
  frameErrors: "전송 형식 오류",
  otherCloses: "기타 종료",
};

const ms = (value?: number) => (value === undefined ? "—" : value + " ms");
const eventLabel: Record<EventCode, string> = {
  ...triggers,
  connecting: "직결 시도",
  retry: "재연결 시도",
  connected: "WebRTC 연결됨",
  workspaceReady: "작업 공간 수신",
  iceChecking: "ICE 경로 확인",
  iceConnected: "ICE 연결됨",
  iceDisconnected: "ICE 연결 끊김",
  iceFailed: "ICE 연결 실패",
  routeChanged: "통신 경로 변경",
  channelError: "데이터 채널 오류",
  signalFailed: "연결 설정 실패",
  sendFailed: "데이터 전송 실패",
  requestFailed: "작업 요청 실패",
  requestTimeout: "작업 요청 시간 초과",
  ipcFailed: "앱 내부 통신 실패",
  appError: "앱 오류",
  online: "네트워크 온라인",
  offline: "네트워크 오프라인",
  suspend: "절전 진입",
  resume: "절전 복귀",
  guideLost: "안내 서버 연결 대기",
  guideRestored: "안내 서버 연결 복구",
  slowReply: "입력 응답 200ms 이상",
  probeTimeout: "비교 응답 시간 초과",
  linkClosed: "직결 종료",
};

function eventDescription({ code, detail, context }: DiagnosticEvent) {
  let label = eventLabel[code];
  if (detail && "kind" in detail) {
    label += detail.kind === "exception" ? " · 예외" : " · 비동기 작업 실패";
    label += " · " + detail.category;
    if (detail.site)
      label +=
        " · 앱 코드 " + detail.site.line + "행 " + detail.site.column + "열";
  } else if (detail && "operation" in detail) {
    label += " · " + detail.operation;
    if (detail.cause) label += " · " + detail.cause;
  } else if (detail && "via" in detail) {
    label +=
      " · " +
      { channel: "채널 닫힘", error: "채널 오류", connection: "연결 닫힘" }[
        detail.via
      ];
  } else if (detail && "rtcError" in detail) {
    label += " · " + detail.rtcError;
    if (detail.sctpCause !== undefined) label += " · SCTP " + detail.sctpCause;
  }
  if (!context) return label;
  const { link, pending, remoteUsage } = context;
  const info = [
    context.online ? "온라인" : "오프라인",
    context.hidden ? "창 숨김" : "창 표시",
  ];
  if (pending !== undefined) info.push("요청 대기 " + pending + "건");
  if (link) {
    info.push(
      "RTC " + link.rtc,
      "ICE " + link.ice,
      "채널 " + link.channel,
      "SCTP " + link.sctp,
      "마지막 수신 " + ms(link.receiveGapMs) + " 전",
      "앱 대기 " + link.queuedKiB + " KiB",
      "채널 대기 " + link.bufferedKiB + " KiB",
    );
    if (link.lagMs !== undefined) info.push("타이머 지연 " + ms(link.lagMs));
    if (link.route) {
      const r = link.route;
      info.push(
        r.protocol.toUpperCase() +
          " " +
          r.local +
          " ↔ " +
          r.remote +
          " · 왕복 " +
          ms(r.rttMs) +
          " (" +
          ms(r.ageMs) +
          " 전)",
      );
    }
    if (link.probe)
      info.push(
        "일반 / 비교 " +
          ms(link.probe.orderedMs) +
          " / " +
          ms(link.probe.unorderedMs) +
          " (" +
          ms(link.probe.ageMs) +
          " 전)",
      );
  }
  if (remoteUsage)
    info.push(
      "원격 CPU " +
        remoteUsage.cpu +
        "% · 메모리 " +
        remoteUsage.memory +
        "% (" +
        ms(remoteUsage.ageMs) +
        " 전 수신)",
    );
  return (
    <>
      {label}
      <small>{info.join(" · ")}</small>
    </>
  );
}

export function DiagnosticDialog({
  log,
  device,
  close,
}: {
  log: Diagnostics;
  device?: {
    enabled: boolean;
    toggle: (enabled: boolean) => void;
    status: string;
  };
  close: () => void;
}) {
  // Freeze the exact snapshot the user reviews. Reopening refreshes it.
  const [samples] = useState(() => log.snapshot());
  const [snapshot] = useState(() => log.events.snapshot());
  const [local, setLocal] = useState(false);
  const [peer, setPeer] = useState(false);
  const [usage, setUsage] = useState(false);
  const usageCount = snapshot.filter((e) => e.context?.remoteUsage).length;
  const events = snapshot.map((e) => {
    if ((local && usage) || !e.context?.remoteUsage) return e;
    const { remoteUsage, ...context } = e.context;
    return { ...e, context };
  });
  const localCount = events.filter((e) => e.source === "local").length;
  const peerCount = events.length - localCount;
  const selected = events.filter((e) => (e.source === "local" ? local : peer));
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const total = (
    key:
      | "inputs"
      | "replies"
      | "failures"
      | "slowReplies"
      | "disconnects"
      | DisconnectTrigger
      | "probes"
      | "probeTimeouts",
  ) => samples.reduce((n, row) => n + (row[key] ?? 0), 0);
  const peak = (key: keyof DiagnosticSample, unit = "ms") => {
    const values = samples.map((r) => r[key]).filter((v) => v !== undefined);
    return values.length ? Math.max(...values) + " " + unit : "—";
  };
  const slowest = samples.reduce<DiagnosticSample | undefined>(
    (a, b) => ((b.replyMs ?? -1) > (a?.replyMs ?? -1) ? b : a),
    undefined,
  );
  const submit = async (send: boolean) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await window.remotePassport.request({
        kind: send ? "diagnostics.send" : "diagnostics.save",
        samples,
        ...(local && usage && { includeUsage: true }),
        ...(selected.length ? { events: selected } : {}),
      });
      if (send) {
        setReceipt(result.id);
        if (selected.length && !result.events)
          setNotice(
            "안내 서버가 오류·연결 기록을 지원하지 않아 통계만 보냈습니다. 상세 기록은 파일로 저장하세요.",
          );
        else if (
          !result.details &&
          ((local && log.environment) ||
            selected.some((e) => e.detail || e.context))
        )
          setNotice(
            "안내 서버가 오류 상세 정보를 지원하지 않아 기본 기록만 보냈습니다. 당시 상태와 오류 코드는 파일로 저장하세요.",
          );
        else if (!result.detailed)
          setNotice(
            "안내 서버가 기본 통계만 지원합니다. 상세 기록은 파일로 저장하세요.",
          );
        else if (!result.disconnects && total("disconnects"))
          setNotice(
            "안내 서버에서 지원하지 않는 끊김 상세 기록은 파일로 저장하세요.",
          );
      } else if (result) setNotice("이 기기에 JSON 파일을 저장했습니다.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const disabled = busy || (!samples.length && !selected.length);
  return (
    <Modal
      title="입력 및 네트워크 진단"
      className="orbit-diagnostics"
      onClose={() => {
        if (!busy) close();
      }}
    >
      {device && (
        <div className="orbit-usage-option">
          <label>
            <input
              type="checkbox"
              checked={device.enabled}
              onChange={(e) => device.toggle(e.target.checked)}
            />
            원격 기기 CPU·메모리 표시
          </label>
          {device.enabled && <span>{device.status || "측정 대기 중"}</span>}
        </div>
      )}
      <p>이 창을 열기 전 최근 10분 · 5초 구간별 최댓값</p>
      <dl>
        {[
          ["전송 전 대기", peak("queueMs")],
          ["입력 응답", peak("replyMs")],
          ["상대 PC 접수 처리", peak("hostMs")],
          ["연결 확인 왕복", peak("rttMs")],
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
      {total("disconnects") > 0 && (
        <details className="diagnostic-stages">
          <summary>연결 끊김 상세</summary>
          <dl>
            {(Object.keys(triggers) as DisconnectTrigger[])
              .filter((k) => total(k) > 0)
              .map((k) => (
                <div key={k}>
                  <dt>{triggers[k]}</dt>
                  <dd>{total(k)}회</dd>
                </div>
              ))}
            <div>
              <dt>마지막 수신부터 끊김까지</dt>
              <dd>{peak("lastReceiveGapMs")}</dd>
            </div>
            <div>
              <dt>작업 공간 재연결</dt>
              <dd>{peak("reconnectMs")}</dd>
            </div>
          </dl>
          <p>
            이 창이 감지한 종료 계기와 가장 긴 대기 시간입니다. 재연결은 상대
            PC가 새 연결에서 작업 공간 정보를 다시 보낼 때까지 측정합니다.
          </p>
        </details>
      )}
      <details className="diagnostic-stages">
        <summary>입력 지연 상세 분석</summary>
        {slowest?.peerMs !== undefined ? (
          <>
            <p>
              가장 느린 응답 {ms(slowest.replyMs)} · 진단 창을 열기{" "}
              {slowest.agoSec}~{slowest.agoSec + 5}초 전 구간
            </p>
            <dl>
              <div>
                <dt>상대 앱 체류</dt>
                <dd>{ms(slowest.peerMs)}</dd>
              </div>
              <div>
                <dt>내 앱 수신 처리</dt>
                <dd>{ms(slowest.decodeMs)}</dd>
              </div>
              <div>
                <dt>전송 및 미측정</dt>
                <dd>{ms(slowest.outsideMs)}</dd>
              </div>
            </dl>
            <p>
              상대 앱 체류에는 응답 전송 대기 {ms(slowest.peerQueueMs)}가
              포함됩니다. 전송 및 미측정 시간에는 양쪽 기기의 통신 처리와 앱이
              메시지를 받기 전 대기도 포함됩니다.
            </p>
          </>
        ) : (
          <p>
            양쪽 앱이 상세 진단을 지원하고 입력 응답을 받은 뒤 구간별 시간이
            표시됩니다.
          </p>
        )}
        <p>
          최근 10분의 최댓값 · 같은 시점에 보낸 두 확인 메시지를 비교합니다.
        </p>
        <dl>
          <div>
            <dt>일반 채널 왕복</dt>
            <dd>{peak("orderedMs")}</dd>
          </div>
          <div>
            <dt>비교 채널 왕복</dt>
            <dd>{peak("unorderedMs")}</dd>
          </div>
          <div>
            <dt>일반 채널 추가 대기</dt>
            <dd>{peak("probeGapMs")}</dd>
          </div>
          <div>
            <dt>내 창 타이머 지연</dt>
            <dd>{peak("viewerLagMs")}</dd>
          </div>
          <div>
            <dt>상대 창 타이머 지연</dt>
            <dd>{peak("peerLagMs")}</dd>
          </div>
          <div>
            <dt>비교 응답 시간 초과</dt>
            <dd>{total("probes") ? total("probeTimeouts") + "회" : "—"}</dd>
          </div>
        </dl>
        <p>
          비교 채널은 앞선 메시지를 기다리지 않습니다. 5초 안에 응답이 없으면
          시간 초과로 셉니다. 이 값만으로 패킷 손실이나 특정 장비의 문제를
          확정할 수 없습니다.
        </p>
      </details>
      {!!events.length && (
        <section className="diagnostic-events" aria-label="오류 및 연결 기록">
          <div className="diagnostic-heading">
            <strong>오류 및 연결 기록</strong>
            <span>전체 {events.length}건</span>
          </div>
          <div className="diagnostic-options">
            {localCount > 0 && (
              <label>
                <input
                  type="checkbox"
                  checked={local}
                  disabled={busy || !!receipt}
                  onChange={(e) => {
                    setLocal(e.target.checked);
                    setUsage(false);
                  }}
                />
                <span>내 오류·연결 기록 포함</span>
                <span aria-hidden="true">{localCount}건</span>
              </label>
            )}
            {usageCount > 0 && (
              <label>
                <input
                  type="checkbox"
                  checked={usage}
                  disabled={!local || busy || !!receipt}
                  onChange={(e) => setUsage(e.target.checked)}
                />
                <span>내 기록에 당시 원격 CPU·메모리 포함</span>
                <span aria-hidden="true">{usageCount}건</span>
              </label>
            )}
            {peerCount > 0 && (
              <label>
                <input
                  type="checkbox"
                  checked={peer}
                  disabled={busy || !!receipt}
                  onChange={(e) => setPeer(e.target.checked)}
                />
                <span>상대 기기 기록 포함</span>
                <span aria-hidden="true">{peerCount}건</span>
              </label>
            )}
          </div>
          <p>
            선택한 오류 기록에는 오류 코드, 앱 코드 위치, 작업 종류와 당시
            창·통신 상태가 포함될 수 있습니다. 내 기록에는 OS와 앱 실행 환경도
            포함됩니다. 오류 원문과 파일 경로는 제외합니다.
          </p>
          <details className="diagnostic-stages">
            <summary>
              기록 미리 보기
              <span aria-live="polite">
                {events.length}건 중 {selected.length}건 선택
              </span>
            </summary>
            <p>
              진단 창을 열기 전 경과 시간입니다. 선택한 기기의 기록만 파일과
              전송에 포함됩니다.
              {peerCount > 0 &&
                " 상대 기록은 수신 시각에 맞춘 근삿값이며 같은 기기의 다른 원격 창 기록도 포함될 수 있습니다."}
            </p>
            <ol tabIndex={0} aria-label="오류·연결 기록">
              {events.map(({ agoMs, source }, i) => (
                <li
                  key={i}
                  className={
                    (source === "local" ? local : peer) ? "included" : ""
                  }
                >
                  <span>{(agoMs / 1000).toFixed(3)}초 전</span>
                  <span>
                    {source === "local" ? "내 기기" : "상대 기기"}
                    {(source === "local" ? local : peer) && " ✓"}
                  </span>
                  <span>{eventDescription(events[i])}</span>
                </li>
              ))}
            </ol>
            {local && log.environment && (
              <p>
                내 실행 환경 · OS {log.environment.os} · {log.environment.arch}{" "}
                · Electron {log.environment.electron} · Chromium{" "}
                {log.environment.chrome}
              </p>
            )}
          </details>
        </section>
      )}
      <p className="diagnostic-privacy">
        보내기를 누르면 등록한 안내 서버의 관리자가 보낸 기기와 앱 버전,
        운영체제, 입력 및 통신 통계와 선택한 기록을 확인할 수 있습니다. 계정별
        최근 20건을 최대 14일간 보관합니다. 입력 내용, 터미널 본문, IP 주소는
        기록에 포함하지 않습니다.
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
      {!samples.length && !events.length && (
        <p>아직 기록이 없습니다. 연결 후 다시 열어 주세요.</p>
      )}
      {!samples.length && !!events.length && !selected.length && (
        <p>아직 통계가 없습니다. 포함할 오류·연결 기록을 선택하세요.</p>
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
