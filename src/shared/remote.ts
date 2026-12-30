import type { SessionState, Workspace } from "./model";
import type { ShareSnapshot, ShareTransferState } from "./share";
import { z } from "zod";

// A single displayable suffix, never a history list or a command to run.
export const remoteHint = z.object({
  x: z.int().nonnegative(),
  y: z.int().nonnegative(),
  suffix: z
    .string()
    .min(1)
    .max(1024)
    .regex(/^[^\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]+$/u),
});
export type RemoteHint = z.infer<typeof remoteHint>;
export const viewerName = "Passport Orbit";
export const imageBlockSize = 192 * 1024;
export function isLanAddress(value?: string) {
  if (!value || !/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return false;
  const octets = value.split(".").map(Number);
  const [a, b] = octets;
  return (
    octets.join(".") === value &&
    octets.every((v) => v < 256) &&
    (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))
  );
}

// xterm itself answers device, cursor, focus, mode and colour queries. Only
// the authoritative terminal should reply. These are not local keystrokes.
export function terminalReport(data: string) {
  return (
    data.startsWith("\x1b") &&
    (/^\x1b\[(?:[IO]|[?>][\d;]*c|\??\d+;\d+R|\??\d+n|\??\d+;\d+\$y|\d+;\d+;\d+t)$/.test(
      data,
    ) ||
      /^\x1b\](?:4;\d+|1[012]);rgb:[a-f\d/]+(?:\x07|\x1b\\)$/i.test(data) ||
      /^\x1bP(?:[01]\$r|>\|)[^\x1b]{0,256}\x1b\\$/.test(data))
  );
}
export type Device = { id: string; name: string };
export const sleepPolicies = ["always", "connected", "off"] as const;
export const batteryLimits = [10, 20, 30, 50, 0] as const;
export type SleepPolicy = (typeof sleepPolicies)[number];
export type PowerSettings = {
  ac: SleepPolicy;
  battery: SleepPolicy;
  limit: (typeof batteryLimits)[number];
  wake: boolean;
};
export type PowerState = {
  onBattery: boolean;
  percent: number | null;
  preventing: boolean;
  protected: boolean;
  warning: string;
};
export type WakeTarget = { mac: string; network: string };
export type WakeNetwork = { id: string; name: string };
export type GroupState = {
  remembered?: string[];
  accountName?: string;
  server?: string;
  serverOnline?: boolean;
  lastOnline?: number;
  inviteUntil?: number;
  registered: boolean;
  id?: string;
  name?: string;
  status: string;
  receiving?: boolean;
  power?: PowerSettings;
  powerState: PowerState;
  devices: (Device & { online: boolean; wakeTarget?: WakeTarget })[];
  requests: Device[];
  connections: {
    sid: string;
    device: string;
    name: string;
    incoming: boolean;
    eventLog?: boolean;
    ready: boolean;
    panes: number;
  }[];
};
const percent = z.int().min(0).max(100);
export const deviceUsage = z.strictObject({ cpu: percent, memory: percent });
export type DeviceUsage = z.infer<typeof deviceUsage>;
export type RemoteWorkspace = {
  deviceUsage?: boolean;
  progressiveHistory?: boolean;
  imagePaste?: boolean;
  layoutActions?: boolean;
  windows: number[];
  tabs: (Pick<Workspace, "id" | "name" | "icon" | "color" | "root"> & {
    window: number;
  })[];
  sessions: Record<
    string,
    Pick<SessionState, "status" | "generation" | "activeAgent">
  >;
  hosts: (Device & { protocol: string })[];
  templates: Device[];
};
export type Inbox = Pick<ShareSnapshot, "messages" | "transfers" | "error"> & {
  peers: Device[];
  enabled: boolean;
  receipts?: { id: string; state: ShareTransferState | "unknown" }[];
};
export type RemoteMessage = { kind: string; [key: string]: any };
export type Bridge = {
  request: (message: RemoteMessage) => Promise<any>;
  listen: (listener: (message: RemoteMessage) => void) => () => void;
};
declare global {
  interface Window {
    remotePassport: Bridge;
  }
}
