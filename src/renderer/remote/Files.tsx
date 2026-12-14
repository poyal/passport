import { useEffect, useState } from "react";
import type { RemoteWorkspace } from "../../shared/remote";
import type { TransferJob } from "../../shared/model";
import { defaultShortcuts } from "../../shared/shortcuts";
import { FileBrowser } from "../FilesView";
import { Modal, sizeLabel } from "../components";
import type { Client } from "./client";
import { OrbitFiles } from "./file-transfer";

type Props = {
  client: Client;
  state: RemoteWorkspace;
  jobs: TransferJob[];
  hidden: boolean;
  error: (error: Error) => void;
  onRunning: (count: number) => void;
};

type Question = {
  title: string;
  description: string;
  value?: string;
  resolve: (value: string | null) => void;
};

export function Files(props: Props) {
  // Defer connecting until the file tab is first opened. Keep its queue
  // and the chosen folder alive while switching between viewer tabs.
  const [opened, setOpened] = useState(!props.hidden);
  useEffect(() => {
    if (!props.hidden) setOpened(true);
  }, [props.hidden]);
  if (!opened && props.hidden) return null;
  return (
    <div className="orbit-file-page" hidden={props.hidden}>
      <Browser {...props} />
    </div>
  );
}

function Browser({ client, state, jobs, error, onRunning }: Props) {
  const [direct, setDirect] = useState<TransferJob[]>([]);
  const [session] = useState(
    () => new OrbitFiles(client.fileChannel(), setDirect),
  );
  const [picker, setPicker] = useState<AbortController>();
  const [progress, setProgress] = useState("");
  const [revision, setRevision] = useState(0);
  const [question, setQuestion] = useState<Question>();
  const running =
    !!picker ||
    direct.some((j) => j.state === "running" || j.state === "queued");
  useEffect(() => () => session.dispose(), [session]);
  useEffect(() => onRunning(running ? 1 : 0), [onRunning, running]);

  function ask(title: string, description: string, value?: string) {
    return new Promise<string | null>((resolve) =>
      setQuestion({ title, description, value, resolve }),
    );
  }
  function answer(value: string | null) {
    setQuestion(undefined);
    question?.resolve(value);
  }
  return (
    <>
      {picker && (
        <div className="remote-line orbit-quick-progress">
          <span role="status">{progress}</span>
          <button onClick={() => picker.abort()}>전송 취소</button>
        </div>
      )}
      <FileBrowser
        app={{
          jobs: [...jobs, ...direct],
          fileRequest: null,
          hosts: [],
          platform: navigator.platform.startsWith("Mac") ? "darwin" : "win32",
          shortcuts: defaultShortcuts,
          notify: (e) => error(e instanceof Error ? e : Error(String(e))),
          ask: (title, description, value = "") =>
            ask(title, description, value),
          confirm: async (title, description) =>
            (await ask(title, description)) !== null,
          connect: (id, previous) => session.connect(id, previous),
          close: (id) => session.close(id),
          list: (id, path) => session.list(id, path),
          action: (input) => session.action(input),
          add: (input, base) => session.add({ ...input, base }),
          cancel: (id) => session.cancel(id),
          retry: (id) => session.retry(id),
          orbit: {
            hosts: state.hosts,
            transferring:
              running ||
              jobs.some((j) => j.state === "running" || j.state === "queued"),
            revision,
            quick: async (ep, path, name) => {
              const abort = new AbortController();
              setPicker(abort);
              setProgress("파일 선택 중");
              try {
                await session.quick(
                  ep.id,
                  path,
                  name,
                  (n, total) =>
                    setProgress(
                      Math.floor((n * 100) / total) +
                        "% · " +
                        sizeLabel(n) +
                        " / " +
                        sizeLabel(total),
                    ),
                  abort,
                );
                setRevision((r) => r + 1);
              } finally {
                setPicker(undefined);
              }
            },
          },
        }}
      />
      {question && (
        <Modal title={question.title} onClose={() => answer(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              answer(question.value ?? "");
            }}
          >
            <p>{question.description}</p>
            {question.value !== undefined && (
              <input
                aria-label={question.title}
                value={question.value}
                onChange={(e) =>
                  setQuestion({ ...question, value: e.target.value })
                }
              />
            )}
            <div className="modal-actions">
              <button type="button" onClick={() => answer(null)}>
                취소
              </button>
              <button
                className="primary"
                type="submit"
                disabled={question.value?.trim() === ""}
              >
                확인
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
