import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Folder, FolderOpen, Mail, File, Send } from "lucide-react";
import type { Client } from "./client";
import type { Inbox, RemoteWorkspace } from "../../shared/remote";
import type { Endpoint, FileEntry, TransferJob } from "../../shared/model";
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

type Side = {
  endpoint?: Endpoint;
  path: string;
  draft: string;
  entries: FileEntry[];
  selected: FileEntry[];
  hostId: string;
  name: string;
};
const empty = (): Side => ({
  endpoint: undefined,
  path: "",
  draft: "",
  entries: [],
  selected: [],
  hostId: "",
  name: "",
});
export function Files({
  client,
  state,
  jobs,
  hidden,
  error,
}: Common & { state: RemoteWorkspace; jobs: TransferJob[] }) {
  const [sides, setSides] = useState([empty(), empty()]),
    [busy, setBusy] = useState(false),
    [conflict, setConflict] = useState("rename");
  const [transfer, setTransfer] = useState<AbortController>(),
    [progress, setProgress] = useState("");
  useEffect(() => () => transfer?.abort(), [transfer]);
  function update(index: number, patch: Partial<Side>) {
    setSides((old) =>
      old.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    );
  }
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      error(e as Error);
    } finally {
      setBusy(false);
    }
  }
  async function list(i: number, path: string, endpoint = sides[i].endpoint) {
    if (!endpoint) return;
    const result = await client.call("files.list", { id: endpoint.id, path });
    update(i, { ...result, draft: result.path, selected: [], name: "" });
  }
  return (
    <div className="remote-page" hidden={hidden}>
      <div className="remote-line">
        <h2>
          <FolderOpen size={17} /> 원격지 파일
        </h2>
        <select
          value={conflict}
          aria-label="이름 충돌"
          onChange={(e) => setConflict(e.target.value)}
        >
          <option value="rename">이름 바꾸기</option>
          <option value="skip">건너뛰기</option>
          <option value="overwrite">덮어쓰기</option>
        </select>
      </div>
      {transfer && (
        <div className="remote-line">
          <span>{progress}</span>
          <button onClick={() => transfer.abort()}>전송 취소</button>
        </div>
      )}
      <div className="remote-files">
        {sides.map(
          ({ endpoint, path, draft, entries, selected, hostId, name }, i) => {
            const id = endpoint?.id,
              dest = sides[1 - i];
            const copy = (name?: string) =>
              run(async () => {
                const abort = new AbortController();
                setTransfer(abort);
                setProgress("파일 선택 중");
                try {
                  await client.copyFile(
                    id!,
                    path,
                    name,
                    (n, total) =>
                      setProgress(
                        Math.floor((n * 100) / total) +
                          "% · " +
                          n +
                          " / " +
                          total +
                          " B",
                      ),
                    abort.signal,
                  );
                  if (!name) await list(i, path);
                } finally {
                  setTransfer(undefined);
                }
              });
            const change = (action: string) =>
              run(async () => {
                const paths = ["mkdir", "touch"].includes(action)
                  ? [path]
                  : selected.map((e) => e.path);
                if (
                  action === "delete" &&
                  !confirm(
                    "원격지에서 선택한 " +
                      paths.length +
                      "개 항목을 삭제할까요?",
                  )
                )
                  return;
                await client.call("files.action", {
                  action,
                  id,
                  paths,
                  name,
                  mode: action === "chmod" ? parseInt(name, 8) : undefined,
                });
                await list(i, path);
              });
            return (
              <fieldset disabled={busy} key={i}>
                <div className="remote-tools">
                  <select
                    aria-label={"파일 위치 " + (i + 1)}
                    value={hostId}
                    onChange={(e) => {
                      const next = e.target.value;
                      void run(async () => {
                        if (id) await client.call("files.close", { id });
                        update(i, { ...empty(), hostId: next });
                      });
                    }}
                  >
                    <option value="">원격지 PC</option>
                    {state.hosts.map((h) => (
                      <option value={h.id} key={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() =>
                      run(async () => {
                        if (id) await client.call("files.close", { id });
                        update(i, { ...empty(), hostId });
                        const ep = await client.call<Endpoint>(
                          "files.connect",
                          {
                            hostId: hostId || null,
                          },
                        );
                        update(i, {
                          endpoint: ep,
                          path: ep.initialPath,
                          draft: ep.initialPath,
                        });
                        await list(i, ep.initialPath, ep);
                      })
                    }
                  >
                    연결
                  </button>
                  <button
                    disabled={
                      !id ||
                      !dest.endpoint ||
                      !selected.length ||
                      dest.path !== dest.draft ||
                      draft !== path
                    }
                    onClick={() =>
                      run(async () => {
                        if (
                          conflict === "overwrite" &&
                          !confirm("같은 이름의 원격지 파일을 덮어쓸까요?")
                        )
                          return;
                        await client.call("transfer.add", {
                          source: id,
                          destination: dest.endpoint?.id,
                          paths: selected.map((e) => e.path),
                          target: dest.path,
                          conflict,
                        });
                      })
                    }
                  >
                    {i === 0 ? "전송 →" : "← 전송"}
                  </button>
                </div>
                {!endpoint && (
                  <p className="file-placeholder">
                    위치를 선택한 뒤 연결하세요.
                  </p>
                )}
                {endpoint && (
                  <>
                    <p>{endpoint.label}</p>
                    {endpoint.protocol === "local" && (
                      <div className="remote-tools">
                        <button
                          disabled={draft !== path}
                          onClick={() => copy()}
                        >
                          원격지 PC로 보내기
                        </button>
                        <button
                          disabled={
                            draft !== path ||
                            selected.length !== 1 ||
                            selected[0].kind !== "file"
                          }
                          onClick={() => copy(selected[0].name)}
                        >
                          이 기기로 가져오기
                        </button>
                      </div>
                    )}
                    <form
                      className="remote-tools"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void run(() => list(i, draft));
                      }}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          run(() => list(i, path.replace(/[^/\\]+[/\\]?$/, "")))
                        }
                      >
                        상위
                      </button>
                      <input
                        aria-label={"파일 경로 " + (i + 1)}
                        value={draft}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") update(i, { draft: path });
                        }}
                        onChange={(e) => update(i, { draft: e.target.value })}
                      />
                      <button>열기</button>
                    </form>
                    {draft !== path && (
                      <p className="path-warning" role="status">
                        현재 위치 · {path} (Esc로 경로 복원)
                      </p>
                    )}
                    <div className="remote-entries">
                      {!entries.length && (
                        <p className="file-placeholder">
                          폴더가 비어 있습니다.
                        </p>
                      )}
                      {entries.map((e) => (
                        <div key={e.path} className="remote-line">
                          <input
                            type="checkbox"
                            aria-label={e.name}
                            checked={selected.includes(e)}
                            onChange={(ev) =>
                              update(i, {
                                selected: ev.target.checked
                                  ? [...selected, e]
                                  : selected.filter((x) => x !== e),
                              })
                            }
                          />
                          {e.kind === "directory" ? (
                            <button onClick={() => run(() => list(i, e.path))}>
                              <Folder size={14} /> {e.name}
                            </button>
                          ) : (
                            <span>
                              <File size={14} /> {e.name}
                            </span>
                          )}
                          <small>
                            {e.kind === "file" ? e.size + " B" : ""}
                          </small>
                        </div>
                      ))}
                    </div>
                    <input
                      aria-label={"새 이름 또는 권한 " + (i + 1)}
                      placeholder="새 이름 또는 권한(예: 755)"
                      value={name}
                      onChange={(e) => update(i, { name: e.target.value })}
                    />
                    <div className="remote-tools">
                      <button
                        disabled={draft !== path || !name}
                        onClick={() => change("mkdir")}
                      >
                        새 폴더
                      </button>
                      <button
                        disabled={draft !== path || !name}
                        onClick={() => change("touch")}
                      >
                        새 파일
                      </button>
                      <button
                        disabled={
                          draft !== path || !name || selected.length !== 1
                        }
                        onClick={() => change("rename")}
                      >
                        이름 변경
                      </button>
                      <button
                        disabled={
                          draft !== path ||
                          !/^[0-7]{3}$/.test(name) ||
                          selected.length !== 1
                        }
                        onClick={() => change("chmod")}
                      >
                        권한
                      </button>
                      <button
                        className="danger"
                        disabled={draft !== path || !selected.length}
                        onClick={() => change("delete")}
                      >
                        삭제
                      </button>
                    </div>
                  </>
                )}
              </fieldset>
            );
          },
        )}
      </div>
      {jobs.map((j) => (
        <div className="remote-line" key={j.id}>
          <span>{j.paths[0]}</span>
          <span>
            {j.error || j.state} · {j.bytes}/{j.total} B
          </span>
          {["running", "queued"].includes(j.state) ? (
            <button
              onClick={() =>
                client.call("transfer.cancel", { id: j.id }).catch(error)
              }
            >
              취소
            </button>
          ) : (
            j.state !== "completed" && (
              <button
                onClick={() =>
                  client.call("transfer.retry", { id: j.id }).catch(error)
                }
              >
                재시도
              </button>
            )
          )}
        </div>
      ))}
    </div>
  );
}
