import { useState } from "react";
import { AppWindow, ArrowUpRight, Server, Terminal } from "lucide-react";
import { panes } from "../../shared/layout";
import type { RemoteWorkspace } from "../../shared/remote";
import {
  type RemoteTab,
  type LayoutAction,
  tabSnapshot,
} from "../../shared/remote-layout";
import {
  WorkspaceEditorForm,
  WorkspaceMark,
  WorkspaceTabView,
} from "../WorkspaceTabs";
import { LocalIcon } from "../LocalIcon";
import { Modal } from "../components";
import type { Client } from "./client";

export type TabDialog = {
  tab: RemoteTab;
  kind: "edit" | "close" | "disconnect" | "template" | "move";
};
type Props = {
  state: RemoteWorkspace;
  tab: RemoteTab;
  error: (e: Error) => void;
  client: Client;
};
export function changeLayout(
  client: Client,
  tab: RemoteTab,
  action: LayoutAction,
) {
  return client.call<string | undefined>("layout", {
    workspaceId: tab.id,
    window: tab.window,
    action,
  });
}
function automatic(tab: RemoteTab, state: RemoteWorkspace) {
  const first = panes(tab.root)[0];
  if (state.hosts.some((h) => h.id === first.hostId))
    return <Server size={20} />;
  const session = state.sessions[first.id];
  if (
    tab.root.kind === "pane" &&
    session?.status === "connected" &&
    (session.activeAgent === "codex" || session.activeAgent === "claude")
  )
    return <LocalIcon kind={session.activeAgent} />;
  return <Terminal size={20} aria-label="로컬 터미널" />;
}

export function OrbitTab({
  tab,
  state,
  client,
  error,
  active,
  unread,
  onSelect,
  dialog,
}: Props & {
  active: boolean;
  unread: Set<string>;
  onSelect: () => void;
  dialog: (item: TabDialog) => void;
}) {
  const list = panes(tab.root);
  const changed = list.some((p) => unread.has(p.id));
  const tooltip =
    tab.name +
    "\n" +
    list
      .map(
        (p) =>
          state.hosts.find((h) => h.id === p.hostId)?.name || "로컬 터미널",
      )
      .join(" · ") +
    (changed ? "\n새 출력" : "");
  return (
    <WorkspaceTabView
      workspace={tab}
      active={active}
      tooltip={tooltip}
      unread={changed}
      unreadLabel="새 출력"
      mark={<WorkspaceMark workspace={tab} automatic={automatic(tab, state)} />}
      onSelect={onSelect}
      onEdit={
        state.layoutActions ? () => dialog({ kind: "edit", tab }) : undefined
      }
      onClose={
        state.layoutActions ? () => dialog({ kind: "close", tab }) : undefined
      }
      onReorder={
        state.layoutActions
          ? (source) => {
              void changeLayout(client, tab, { kind: "order", source }).catch(
                error,
              );
            }
          : undefined
      }
      extraMenu={(dismiss) => (
        <>
          <button
            role="menuitem"
            onClick={() => {
              dismiss();
              dialog({ kind: "move", tab });
            }}
          >
            <AppWindow size={14} />탭 이동
          </button>
          <button
            role="menuitem"
            onClick={() => {
              dismiss();
              void window.remotePassport
                .request({ kind: "popout", tab: tab.id })
                .catch(error);
            }}
          >
            <ArrowUpRight size={14} />
            별도 창
          </button>
        </>
      )}
    />
  );
}

export function OrbitTabDialog({
  tab,
  kind,
  state,
  client,
  onClose,
}: Omit<Props, "error"> & Pick<TabDialog, "kind"> & { onClose: () => void }) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [name, setName] = useState(tab.name);
  const [target, setTarget] = useState(
    String(state.windows.find((w) => w !== tab.window) ?? "new"),
  );
  // Confirm the original session set, even if the live workspace updates while open.
  const [snapshot] = useState(() => tabSnapshot(tab, state.sessions));
  const count = snapshot.filter(
    (p) => p.status === "connected" || p.status === "connecting",
  ).length;
  if (kind === "edit")
    return (
      <WorkspaceEditorForm
        workspace={tab}
        automatic={automatic(tab, state)}
        local={!state.hosts.some((h) => h.id === panes(tab.root)[0].hostId)}
        onClose={onClose}
        onSave={async (fields) => {
          await changeLayout(client, tab, { kind: "edit", ...fields });
          return true;
        }}
      />
    );
  const titles = {
    move: "탭 이동",
    template: "템플릿 저장",
    close: "작업 탭 닫기",
    disconnect: "현재 탭 연결 종료",
  };
  const destructive = kind === "close" || kind === "disconnect";
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (kind === "move")
        await client.call("move", {
          id: panes(tab.root)[0].id,
          workspaceId: tab.id,
          target: target === "new" ? undefined : Number(target),
        });
      else if (kind === "template")
        await changeLayout(client, tab, { kind, name: name.trim() });
      else await changeLayout(client, tab, { kind, snapshot });
      onClose();
    } catch (e) {
      setMessage((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={titles[kind]}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      {kind === "move" ? (
        <label>
          옮길 창
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            {state.windows
              .filter((w) => w !== tab.window)
              .map((w) => (
                <option key={w} value={w}>
                  창 {w}
                </option>
              ))}
            <option value="new">원격지 새 창</option>
          </select>
        </label>
      ) : kind === "template" ? (
        <>
          <label>
            저장할 탭
            <select disabled>
              <option>
                {tab.name} · {snapshot.length}개 터미널
              </option>
            </select>
          </label>
          <label>
            템플릿 이름
            <input
              maxLength={256}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing &&
                  name.trim()
                )
                  void submit();
              }}
            />
          </label>
        </>
      ) : (
        <p>
          원격 기기의 ‘{tab.name}’ {kind === "close" ? "탭을 닫고 " : "탭에서 "}
          {count}개 연결을 종료할까요?{" "}
          {kind === "disconnect" && "배치는 유지됩니다."}
        </p>
      )}
      {message && (
        <p className="error-text" role="alert">
          {message}
        </p>
      )}
      <div className="modal-actions">
        <button disabled={busy} onClick={onClose}>
          취소
        </button>
        <button
          className={destructive ? "danger filled" : "primary"}
          disabled={busy || (kind === "template" && !name.trim())}
          onClick={() => void submit()}
        >
          {destructive ? "확인" : kind === "move" ? "이동" : "저장"}
        </button>
      </div>
    </Modal>
  );
}
