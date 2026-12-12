import { useEffect, useState } from "react";
import type { Client } from "./client";
import type { Inbox, RemoteWorkspace } from "../../shared/remote";
import type { Endpoint, FileEntry, TransferJob } from "../../shared/model";
import type { ShareMessage } from "../../shared/share";
type Common = { client: Client; hidden: boolean; error: (e: Error) => void };
export function Notes({
  client,
  revision,
  hidden,
  error,
}: Common & { revision: number }) {
  const [box, setBox] = useState<Inbox>(),
    [message, setMessage] = useState<ShareMessage>(),
    [to, setTo] = useState(""),
    [text, setText] = useState(""),
    [file, setFile] = useState(""),
    [busy, setBusy] = useState(false);
  const refresh = () => client.call<Inbox>("inbox").then(setBox).catch(error);
  useEffect(() => {
    if (!hidden) void refresh();
  }, [hidden, revision]);
  const act = (op: string, input: unknown) => {
    setBusy(true);
    void client
      .call(op, input)
      .then(() => {
        if (op === "share.send") {
          setText("");
          setFile("");
        }
        if (op === "share.deleteMessage") setMessage(undefined);
        return refresh();
      })
      .catch(error)
      .finally(() => setBusy(false));
  };
  return (
    <div className="remote-page" hidden={hidden}>
      <h2>쪽지</h2>
      {box?.error && <p className="danger">{box.error}</p>}
      {!box?.enabled && (
        <p>원격지 Passport에서 쪽지 수신과 친구 등록을 먼저 확인하세요.</p>
      )}
      <div className="remote-tools">
        <select
          value={to}
          aria-label="받는 친구"
          onChange={(e) => setTo(e.target.value)}
        >
          <option value="">받는 친구</option>
          {box?.peers.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input
          placeholder="첨부할 원격지 파일의 절대 경로"
          value={file}
          onChange={(e) => setFile(e.target.value)}
        />
        <button
          disabled={busy || !to || !text.trim()}
          className="primary"
          onClick={() =>
            act("share.send", { to, text, file: file || undefined })
          }
        >
          쪽지 보내기
        </button>
      </div>
      <textarea
        rows={5}
        placeholder="쪽지를 입력하세요."
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {box?.transfers.map((t) => (
        <div key={t.id} className="remote-line">
          <strong>{t.peerName}</strong>
          <span>
            {t.name} · {t.error || t.state}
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
  entries: FileEntry[];
  selected: FileEntry[];
  hostId: string;
  name: string;
};
const empty = (): Side => ({
  path: "",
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
    update(i, { ...result, selected: [], name: "" });
  }
  return (
    <div className="remote-page" hidden={hidden}>
      <div className="remote-line">
        <h2>원격지 파일</h2>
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
        {sides.map(({ endpoint, path, entries, selected, hostId, name }, i) => {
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
                  "원격지에서 선택한 " + paths.length + "개 항목을 삭제할까요?",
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
                  onChange={(e) => update(i, { hostId: e.target.value })}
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
                      const ep = await client.call<Endpoint>("files.connect", {
                        hostId: hostId || null,
                      });
                      update(i, { endpoint: ep, path: ep.initialPath });
                      await list(i, ep.initialPath, ep);
                    })
                  }
                >
                  연결
                </button>
                <button
                  disabled={!id || !dest.endpoint || !selected.length}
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
              {endpoint && (
                <>
                  <p>{endpoint.label}</p>
                  {endpoint.protocol === "local" && (
                    <div className="remote-tools">
                      <button onClick={() => copy()}>원격지 PC로 보내기</button>
                      <button
                        disabled={
                          selected.length !== 1 || selected[0].kind !== "file"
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
                      void run(() => list(i, path));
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
                      value={path}
                      onChange={(e) => update(i, { path: e.target.value })}
                    />
                    <button>열기</button>
                  </form>
                  <div className="remote-entries">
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
                            ▸ {e.name}
                          </button>
                        ) : (
                          <span>{e.name}</span>
                        )}
                        <small>{e.kind === "file" ? e.size + " B" : ""}</small>
                      </div>
                    ))}
                  </div>
                  <input
                    placeholder="새 이름 또는 권한(예: 755)"
                    value={name}
                    onChange={(e) => update(i, { name: e.target.value })}
                  />
                  <div className="remote-tools">
                    <button disabled={!name} onClick={() => change("mkdir")}>
                      새 폴더
                    </button>
                    <button disabled={!name} onClick={() => change("touch")}>
                      새 파일
                    </button>
                    <button
                      disabled={!name || selected.length !== 1}
                      onClick={() => change("rename")}
                    >
                      이름 변경
                    </button>
                    <button
                      disabled={
                        !/^[0-7]{3}$/.test(name) || selected.length !== 1
                      }
                      onClick={() => change("chmod")}
                    >
                      권한
                    </button>
                    <button
                      className="danger"
                      disabled={!selected.length}
                      onClick={() => change("delete")}
                    >
                      삭제
                    </button>
                  </div>
                </>
              )}
            </fieldset>
          );
        })}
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
