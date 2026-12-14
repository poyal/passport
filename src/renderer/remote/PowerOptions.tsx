import { useEffect, useState } from "react";
import {
  batteryLimits,
  sleepPolicies,
  type GroupState,
  type PowerSettings,
  type WakeNetwork,
  type WakeTarget,
} from "../../shared/remote";

const labels = { always: "항상", connected: "원격 접속 중", off: "사용 안 함" };
type Peer = GroupState["devices"][number];

function TargetForm({
  device,
  networks,
}: {
  device: Peer;
  networks: WakeNetwork[];
}) {
  const saved = device.wakeTarget;
  const [mac, setMac] = useState(saved?.mac ?? "");
  const [network, setNetwork] = useState(saved?.network ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = network || (networks.length === 1 ? networks[0].id : "");
  const present = networks.some((n) => n.id === selected);
  const unchanged = mac === saved?.mac && selected === saved?.network;
  async function save(target: WakeTarget | null) {
    setBusy(true);
    setError("");
    try {
      await window.remotePassport.request({
        kind: "wake.target",
        id: device.id,
        mac: target?.mac ?? null,
        network: target?.network,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && present && mac.trim() && !unchanged)
          void save({ mac: mac.trim(), network: selected });
      }}
    >
      <label>
        내 네트워크
        <select
          value={present ? selected : ""}
          onChange={(e) => setNetwork(e.target.value)}
        >
          <option disabled value="">
            {networks.length ? "LAN 선택" : "연결된 사설 LAN 없음"}
          </option>
          {networks.map((n) => (
            <option key={n.id} value={n.id}>
              {n.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        상대 MAC 주소
        <input
          value={mac}
          onChange={(e) => setMac(e.target.value)}
          spellCheck={false}
          placeholder="00:11:22:33:44:55"
          maxLength={17}
          autoComplete="off"
        />
      </label>
      {saved && !present && <p>저장한 네트워크에 연결돼 있지 않습니다.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="remote-wake-actions">
        {saved && (
          <button type="button" onClick={() => save(null)} disabled={busy}>
            주소 삭제
          </button>
        )}
        <button
          type="submit"
          className="primary"
          disabled={busy || !present || !mac.trim() || unchanged}
        >
          {unchanged ? "저장됨" : "주소 저장"}
        </button>
      </div>
    </form>
  );
}

function WakeOptions({ peers }: { peers: Peer[] }) {
  const [id, setId] = useState("");
  const [networks, setNetworks] = useState<WakeNetwork[]>([]);
  const [error, setError] = useState("");
  const device = peers.find((p) => p.id === id) ?? peers[0];
  const refresh = async () => {
    setError("");
    try {
      setNetworks(
        await window.remotePassport.request({ kind: "wake.networks" }),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void refresh();
  }, []);
  if (!device)
    return <p>다른 기기를 등록하면 깨우기 주소를 저장할 수 있습니다.</p>;
  return (
    <div className="remote-wake">
      <p>
        이 PC에서 같은 LAN에 있는 기기로만 신호를 보냅니다. 상대 기기에서
        네트워크 깨우기를 지원하고 켜 두어야 합니다.
      </p>
      <label>
        깨울 기기
        <select value={device.id} onChange={(e) => setId(e.target.value)}>
          {peers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.id.slice(0, 8)}
            </option>
          ))}
        </select>
      </label>
      <button className="refresh-networks" onClick={refresh}>
        네트워크 새로 고침
      </button>
      {error && <p role="alert">{error}</p>}
      <TargetForm
        key={JSON.stringify([device.id, device.wakeTarget])}
        device={device}
        networks={networks}
      />
      <p>주소를 저장하면 오프라인 기기 옆에 ‘깨우고 접속’이 나타납니다.</p>
    </div>
  );
}

export function PowerOptions({
  state,
  settings,
  expanded,
}: {
  state: GroupState;
  settings: PowerSettings;
  expanded: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = state.powerState;
  async function update(
    changes: Partial<PowerSettings>,
    receiving = state.receiving,
  ) {
    setBusy(true);
    setError("");
    try {
      await window.remotePassport.request({
        kind: "options",
        receiving,
        power: { ...settings, ...changes },
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="remote-power">
      <label className="allow-remote">
        <input
          type="checkbox"
          checked={!!state.receiving}
          disabled={busy}
          onChange={(e) => update({}, e.target.checked)}
        />
        <span>
          등록 기기의 무인 접속 허용
          <small>
            끄면 이 PC로 들어온 연결이 종료되고 자동 잠자기 방지 요청이
            해제됩니다.
          </small>
        </span>
      </label>
      {expanded && (
        <div className="orbit-setting">
          <h3>자동 잠자기 방지</h3>
          <p role="status">
            {current.onBattery
              ? `배터리 사용 중${current.percent === null ? "" : " · " + current.percent + "%"}`
              : "전원 연결 중"}{" "}
            ·{" "}
            {current.preventing
              ? "자동 잠자기 방지 요청 중"
              : "자동 잠자기 방지 안 함"}
          </p>
          {current.warning && <p role="alert">{current.warning}</p>}
          {(["ac", "battery"] as const).map((key) => (
            <label key={key}>
              {key === "ac"
                ? "전원 연결 시 잠자기 방지"
                : "배터리 사용 시 잠자기 방지"}
              <select
                disabled={busy || !state.receiving}
                value={settings[key]}
                onChange={(e) => update({ [key]: e.target.value })}
              >
                {sleepPolicies.map((mode) => (
                  <option key={mode} value={mode}>
                    {labels[mode]}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label>
            배터리 보호 기준
            <select
              value={settings.limit}
              disabled={busy || !state.receiving}
              onChange={(e) =>
                update({
                  limit: Number(e.target.value) as PowerSettings["limit"],
                })
              }
            >
              {batteryLimits.map((limit) => (
                <option key={limit} value={limit}>
                  {limit ? limit + "%" : "제한 없음"}
                </option>
              ))}
            </select>
          </label>
          <p>
            ‘원격 접속 중’은 다른 기기가 이 PC에 연결된 동안만 적용됩니다.
            잔량이 기준 이하이거나 확인되지 않으면 방지 요청을 해제합니다. ‘제한
            없음’은 잔량과 관계없이 선택한 방식을 유지합니다.
          </p>
          <p>
            화면 꺼짐과 잠금은 유지됩니다. 덮개를 닫거나 직접 잠자기를 실행하면
            연결이 끊길 수 있습니다.
          </p>
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={settings.wake}
              onChange={(e) => update({ wake: e.target.checked })}
            />
            네트워크 깨우기 시도
          </label>
          {settings.wake && (
            <WakeOptions
              peers={state.devices.filter((d) => d.id !== state.id)}
            />
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
