import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Mail, Send } from "lucide-react";
import type { Client } from "./client";
import type { Inbox } from "../../shared/remote";
import type { ShareMessage } from "../../shared/share";
type Common = { client: Client; hidden: boolean; error: (e: Error) => void };
export type NoteDraft = { to: string; text: string; file: string };
export type SentNote = { id: string; draft?: NoteDraft };
const noteResult = {
  delivered: "상대에게 전달했습니다.",
  failed: "쪽지 전송에 실패했습니다. 친구 연결과 첨부 경로를 확인하세요.",
  expired: "받는 사람이 응답하지 않아 만료되었습니다.",
  rejected: "상대가 쪽지를 거절했습니다.",
  cancelled: "쪽지 전송을 취소했습니다.",
  unknown:
    "전달 결과를 확인할 수 없습니다. 다시 보내기 전 상대에게 확인하세요.",
};
export function Notes({
  draft,
  setDraft,
  sent,
  setSent,
  client,
  revision,
  hidden,
  error,
}: Common & {
  revision: number;
  draft: NoteDraft;
  setDraft: (draft: NoteDraft) => void;
  sent: SentNote[];
  setSent: Dispatch<SetStateAction<SentNote[]>>;
}) {
  const { to, text, file } = draft;
  const [box, setBox] = useState<Inbox>(),
    [message, setMessage] = useState<ShareMessage>(),
    [busy, setBusy] = useState(false);
  const revisionId = useRef(0);
  const refresh = () => {
    const id = ++revisionId.current;
    return client
      .call<Inbox>("inbox")
      .then((data) => {
        if (id !== revisionId.current) return;
        setBox(data);
        if (data.receipts?.length)
          setSent((old) =>
            old.map((note) =>
              note.draft &&
              data.receipts?.some(
                (r) => r.id === note.id && r.state === "delivered",
              )
                ? { id: note.id }
                : note,
            ),
          );
      })
      .catch(error);
  };
  useEffect(() => {
    if (!hidden) void refresh();
  }, [hidden, revision]);
  const act = (op: string, input: unknown) => {
    setBusy(true);
    void client
      .call(op, input)
      .then((result) => {
        if (op === "share.send") {
          setSent((old) => [{ id: result.id, draft }, ...old].slice(0, 2));
          setDraft({ to, text: "", file: "" });
        }
        if (op === "share.deleteMessage") setMessage(undefined);
        return refresh();
      })
      .catch(error)
      .finally(() => setBusy(false));
  };
  return (
    <div className="remote-page remote-notes" hidden={hidden}>
      <h2>
        <Mail size={17} /> 쪽지
      </h2>
      {box?.error && <p className="danger">{box.error}</p>}
      {box && !box.enabled && (
        <p>원격지 Passport에서 쪽지 수신과 친구 등록을 먼저 확인하세요.</p>
      )}
      <div className="remote-tools">
        <select
          disabled={busy}
          value={box?.peers.some((p) => p.id === to) ? to : ""}
          aria-label="받는 친구"
          onChange={(e) => setDraft({ ...draft, to: e.target.value })}
        >
          <option value="">받는 친구</option>
          {box?.peers.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input
          disabled={busy}
          aria-label="첨부할 원격지 파일의 절대 경로"
          placeholder="첨부할 원격지 파일의 절대 경로"
          value={file}
          onChange={(e) => setDraft({ ...draft, file: e.target.value })}
        />
        <button
          disabled={
            busy || !box?.peers.some((p) => p.id === to) || !text.trim()
          }
          className="primary"
          onClick={() =>
            act("share.send", { to, text, file: file || undefined })
          }
        >
          <Send size={14} /> 쪽지 보내기
        </button>
      </div>
      <textarea
        disabled={busy}
        aria-label="쪽지 내용"
        rows={5}
        placeholder="쪽지를 입력하세요."
        value={text}
        onChange={(e) => setDraft({ ...draft, text: e.target.value })}
      />
      {box &&
        sent.map((note) => {
          const receipt = box.receipts?.find((r) => r.id === note.id);
          if (box.transfers.some((t) => t.id === note.id)) return null;
          const state = !note.draft
            ? "delivered"
            : (receipt?.state ?? "unknown");
          if (!(state in noteResult)) return null;
          return (
            <div
              key={note.id}
              role="status"
              className="remote-line note-receipt"
            >
              <span className={state === "delivered" ? "mint" : "danger"}>
                {noteResult[state as keyof typeof noteResult]}
              </span>
              {state !== "delivered" && note.draft && (
                <button
                  disabled={busy || !!text || !!file}
                  onClick={() => {
                    setDraft(note.draft!);
                    setSent((old) => old.filter((n) => n.id !== note.id));
                  }}
                >
                  초안 복원
                </button>
              )}
              <button
                onClick={() =>
                  setSent((old) => old.filter((n) => n.id !== note.id))
                }
              >
                확인
              </button>
            </div>
          );
        })}
      {box?.transfers.map((t) => (
        <div key={t.id} className="remote-line">
          <strong>{t.peerName}</strong>
          <span>
            {t.name} ·{" "}
            {t.error ||
              (
                {
                  preparing: "준비 중",
                  pending: "승인 대기",
                  accepted: "승인됨",
                  sending: "전송 중",
                } as Record<string, string>
              )[t.state] ||
              t.state}
          </span>
          {t.state === "pending" && t.direction === "incoming" ? (
            <>
              <button
                disabled={busy}
                onClick={() =>
                  act("share.approve", { id: t.id, accept: false })
                }
              >
                거절
              </button>
              <button
                disabled={busy}
                onClick={() => act("share.approve", { id: t.id, accept: true })}
              >
                승인
              </button>
            </>
          ) : (
            ["pending", "sending", "accepted", "preparing"].includes(
              t.state,
            ) && (
              <button
                disabled={busy}
                onClick={() => act("share.cancel", { id: t.id })}
              >
                취소
              </button>
            )
          )}
        </div>
      ))}
      <h3>받은 쪽지</h3>
      {!box?.messages.length && <p>받은 쪽지가 없습니다.</p>}
      {box?.messages.map((m) => (
        <div className="remote-line" key={m.id}>
          <strong>{m.peerName}</strong>
          <span>{m.title}</span>
          <button
            onClick={() =>
              client
                .call("share.message", { id: m.id })
                .then(setMessage)
                .catch(error)
            }
          >
            읽기
          </button>
        </div>
      ))}
      {message && (
        <article>
          <pre>{message.markdown}</pre>
          {message.attachment && <p>첨부 파일 · {message.attachment.path}</p>}
          <button
            className="danger"
            onClick={() => {
              if (confirm("원격지에서 이 쪽지를 삭제할까요?"))
                act("share.deleteMessage", { id: message.id });
            }}
          >
            쪽지 삭제
          </button>
        </article>
      )}
    </div>
  );
}
