import { z } from "zod";
import type { PlatformServices } from "../platform/contracts";
import {
  batteryLimits,
  sleepPolicies,
  type PowerSettings,
  type PowerState,
} from "../../shared/remote";

const schema = z.strictObject({
  ac: z.enum(sleepPolicies),
  battery: z.enum(sleepPolicies),
  limit: z.literal(batteryLimits),
  wake: z.boolean(),
});

export function powerSettings(value: unknown): PowerSettings {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw Error("전원 관리 설정을 확인하세요.");
  return parsed.data;
}

export function initialPower(awake: boolean): PowerSettings {
  return {
    ac: awake ? "always" : "off",
    battery: "off",
    limit: 20,
    wake: false,
  };
}

type Conditions = {
  enabled: boolean;
  connected: boolean;
  onBattery: boolean;
  settings: PowerSettings;
};

export function decidePower(
  { enabled, connected, onBattery, settings }: Conditions,
  level: number | null,
): PowerState {
  const percent =
    onBattery &&
    level !== null &&
    Number.isInteger(level) &&
    level >= 0 &&
    level <= 100
      ? level
      : null;
  const mode = onBattery ? settings.battery : settings.ac;
  const wanted =
    enabled && (mode === "always" || (mode === "connected" && connected));
  const guarded =
    wanted &&
    onBattery &&
    settings.limit > 0 &&
    (percent === null || percent <= settings.limit);
  let warning = "";
  if (enabled && onBattery) {
    if (guarded && percent === null)
      warning = "배터리 잔량을 확인할 수 없어 자동 잠자기 방지를 보류했습니다.";
    else if (percent !== null && percent <= (settings.limit || 20))
      warning =
        `배터리 ${percent}% 남음. ` +
        (guarded
          ? "보호 기준에 도달해 자동 잠자기 방지를 해제했습니다. "
          : "") +
        "전원을 연결하세요.";
  }
  return {
    onBattery,
    percent,
    preventing: wanted && !guarded,
    protected: guarded,
    warning,
  };
}

// Reconcile native notifications with an independent OS reading on Mac
// laptops. A late reading must not undo a newer event or restart a timer.
export class PowerSource {
  private epoch = 0;
  private active = false;
  private timer?: NodeJS.Timeout;
  private observed?: boolean;
  constructor(
    private read: PlatformServices["powerSource"],
    private changed: () => void,
  ) {}
  current(enabled: boolean, fallback: boolean) {
    if (this.active !== enabled) {
      this.active = enabled;
      this.restart();
    }
    return this.observed ?? fallback;
  }
  event(onBattery: boolean) {
    this.observed = onBattery;
    this.restart();
  }
  private restart() {
    const epoch = ++this.epoch;
    clearTimeout(this.timer);
    if (!this.active) {
      this.observed = undefined;
      return;
    }
    const read = this.read;
    if (!read) return;
    const poll = async () => {
      const source = await read().catch(() => null);
      if (epoch !== this.epoch) return;
      if (source !== "desktop") this.timer = setTimeout(poll, 5000);
      if (source === "battery" || source === "ac") {
        const next = source === "battery";
        if (this.observed !== next) {
          this.observed = next;
          this.changed();
        }
      }
    };
    void poll();
  }
}

export class RemotePower {
  private timer?: NodeJS.Timeout;
  private checking = false;
  private epoch = 0;
  private release?: () => void;
  private current: Conditions = {
    enabled: false,
    connected: false,
    onBattery: false,
    settings: initialPower(false),
  };
  state = decidePower(this.current, null);
  constructor(
    private read: () => Promise<number | null>,
    private prevent: () => () => void,
    private changed: () => void,
  ) {}

  update(value: Conditions) {
    this.current = value;
    // The OS probe starts a subprocess. Don't run it on idle laptops unless
    // a standby blocker needs monitoring or a viewer needs battery warnings.
    const sample =
      value.enabled &&
      value.onBattery &&
      (value.connected || value.settings.battery === "always");
    if (!sample) this.stopPolling();
    else if (!this.timer) this.checking = true;
    this.apply(sample ? this.state.percent : null);
    if (sample && !this.timer) {
      const epoch = ++this.epoch;
      const poll = async () => {
        const level = await this.read().catch(() => null);
        if (this.epoch === epoch) {
          this.checking = false;
          this.apply(level);
        }
      };
      this.timer = setInterval(poll, 30000);
      void poll();
    }
  }
  private apply(level: number | null) {
    const next = decidePower(this.current, level);
    if (this.checking) next.warning = "";
    if (next.preventing) this.release ??= this.prevent();
    else if (this.release) {
      this.release();
      this.release = undefined;
    }
    const prev = this.state;
    this.state = next;
    if (
      prev.warning !== next.warning ||
      prev.preventing !== next.preventing ||
      prev.percent !== next.percent ||
      prev.onBattery !== next.onBattery ||
      prev.protected !== next.protected
    )
      this.changed();
  }
  private stopPolling() {
    this.epoch++;
    this.checking = false;
    clearInterval(this.timer);
    this.timer = undefined;
  }
  dispose() {
    this.stopPolling();
    this.release?.();
    this.release = undefined;
  }
}
