import { afterEach, expect, it, vi } from "vitest";
import {
  decidePower,
  initialPower,
  powerSettings,
  PowerSource,
  RemotePower,
} from "../src/main/remote/power";
import {
  parseMacBattery,
  parseMacPowerSource,
} from "../src/main/platform/darwin/power";
import { parseWindowsBattery } from "../src/main/platform/win32/power";
import {
  magicPacket,
  normalizeMac,
  wakeNetworks,
} from "../src/main/remote/wake";
import { batteryLimits, sleepPolicies } from "../src/shared/remote";

afterEach(() => vi.useRealTimers());

const base = {
  enabled: true,
  connected: false,
  onBattery: false,
  settings: initialPower(true),
};
it("preserves the AC preference and never opts into battery or wake on upgrade", () => {
  expect(initialPower(false)).toEqual({
    ac: "off",
    battery: "off",
    limit: 20,
    wake: false,
  });
  expect(initialPower(true)).toEqual({
    ac: "always",
    battery: "off",
    limit: 20,
    wake: false,
  });
  for (const patch of [
    { battery: "true" },
    { ac: null },
    { wake: 1 },
    { limit: 25 },
    { limit: "10" },
    { ip: "8.8.8.8" },
  ]) {
    expect(() => powerSettings({ ...base.settings, ...patch })).toThrow();
  }
});

it("uses only established incoming sessions for connection-only mode", () => {
  for (const ac of sleepPolicies)
    for (const battery of sleepPolicies)
      for (const connected of [true, false])
        for (const onBattery of [false, true]) {
          const mode = onBattery ? battery : ac;
          const args = {
            ...base,
            settings: { ...base.settings, ac, battery },
            onBattery,
            connected,
          };
          expect(decidePower(args, 75).preventing).toBe(
            mode === "always" || (mode === "connected" && connected),
          );
          expect(decidePower({ ...args, enabled: false }, 75).preventing).toBe(
            false,
          );
        }
});
it("releases at the limit, warns regardless of blocking and protects on unreadable levels", () => {
  for (const limit of batteryLimits) {
    const args = {
      ...base,
      onBattery: true,
      settings: powerSettings({ ...base.settings, battery: "always", limit }),
    };
    expect(decidePower(args, limit + 1).preventing).toBe(true);
    expect(decidePower(args, limit).preventing).toBe(!limit);
    expect(decidePower(args, limit).warning).toContain(limit + "%");
    expect(decidePower({ ...args, onBattery: false }, limit).warning).toBe("");
    for (const level of [null, -1, 255, NaN])
      expect(decidePower(args, level).preventing).toBe(!limit);
  }
  expect(decidePower({ ...base, onBattery: true }, 9).warning).toContain("9%");
});
it("stops a single blocker on battery drain, AC transitions and disposal without polling after teardown", async () => {
  vi.useFakeTimers();
  const release = vi.fn(),
    start = vi.fn(() => release),
    read = vi.fn().mockResolvedValueOnce(55).mockResolvedValue(20);
  const guard = new RemotePower(read, start, vi.fn());
  const args = {
    ...base,
    onBattery: true,
    settings: powerSettings({ ...base.settings, battery: "always" }),
  };
  guard.update(args);
  expect(guard.state.warning).toBe("");
  await vi.advanceTimersByTimeAsync(1);
  guard.update(args);
  expect(start).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(30000);
  expect(release).toHaveBeenCalledTimes(1);
  expect(guard.state.warning).toContain("20%");
  guard.update(base);
  expect(guard.state.warning).toBe("");
  expect(start).toHaveBeenCalledTimes(2);
  guard.dispose();
  expect(release).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(60000);
  expect(read).toHaveBeenCalledTimes(2);
});
it("only samples an idle battery when standby protection is requested", async () => {
  vi.useFakeTimers();
  const read = vi.fn().mockResolvedValue(9);
  const guard = new RemotePower(read, () => vi.fn(), vi.fn());
  const args = { ...base, onBattery: true };
  guard.update(args);
  guard.update({
    ...args,
    settings: { ...base.settings, battery: "connected" },
  });
  await vi.advanceTimersByTimeAsync(60000);
  expect(read).not.toHaveBeenCalled();
  guard.update({ ...args, connected: true });
  await vi.advanceTimersByTimeAsync(1);
  expect(guard.state.warning).toContain("9%");
  expect(guard.state.preventing).toBe(false);
  guard.update(args);
  await vi.advanceTimersByTimeAsync(60000);
  expect(guard.state.warning).toBe("");
  expect(read).toHaveBeenCalledOnce();
  guard.dispose();
});
it("ignores a late battery result after unplug/replug or disposal", async () => {
  let resolve!: (value: number) => void;
  const pending = new Promise<number>((done) => {
    resolve = done;
  });
  const release = vi.fn();
  const guard = new RemotePower(
    () => pending,
    () => release,
    vi.fn(),
  );
  guard.update({ ...base, onBattery: true, connected: true });
  guard.update(base);
  resolve(3);
  await pending;
  await Promise.resolve();
  expect(guard.state).toMatchObject({
    onBattery: false,
    percent: null,
    warning: "",
    preventing: true,
  });
  guard.dispose();
  expect(release).toHaveBeenCalledOnce();
});
it("parses macOS pmset and Windows percentages and rejects missing batteries", () => {
  expect(parseMacPowerSource("Now drawing from 'AC Power'")).toBe("desktop");
  expect(
    parseMacPowerSource(
      "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1) 99%; finishing charge",
    ),
  ).toBe("ac");
  expect(
    parseMacPowerSource(
      "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1) 99%; discharging",
    ),
  ).toBe("battery");
  expect(parseMacPowerSource("unknown")).toBeNull();
  expect(
    parseMacBattery(
      "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1234567)\t47%; discharging; 2:03 remaining",
    ),
  ).toBe(47);
  expect(parseMacBattery("Now drawing from 'AC Power'")).toBeNull();
  expect(parseMacBattery("InternalBattery-0 110%")).toBeNull();
  expect(parseWindowsBattery(" 0\r\n")).toBe(0);
  expect(parseWindowsBattery("100\n")).toBe(100);
  for (const raw of ["", "\r\n", "255", "-1", "0.58", "err"])
    expect(parseWindowsBattery(raw)).toBeNull();
});
it("reconciles a missed power notification only while receiving on a laptop", async () => {
  vi.useFakeTimers();
  const read = vi
    .fn()
    .mockResolvedValueOnce("ac")
    .mockResolvedValueOnce("battery")
    .mockResolvedValue("desktop");
  const changed = vi.fn();
  const source = new PowerSource(read, changed);
  expect(source.current(false, false)).toBe(false);
  expect(read).not.toHaveBeenCalled();
  source.current(true, false);
  await vi.advanceTimersByTimeAsync(5001);
  expect(source.current(true, false)).toBe(true);
  source.event(false);
  expect(source.current(true, true)).toBe(false);
  await vi.advanceTimersByTimeAsync(30000);
  expect(read).toHaveBeenCalledTimes(3);
  source.current(false, false);
  expect(vi.getTimerCount()).toBe(0);
});
it("ignores an earlier source probe after a new event or shutdown", async () => {
  vi.useFakeTimers();
  let resolve!: (v: "ac") => void;
  const old = new Promise<"ac">((done) => {
    resolve = done;
  });
  const read = vi.fn().mockReturnValueOnce(old).mockResolvedValue(null);
  const source = new PowerSource(read, vi.fn());
  source.current(true, false);
  source.event(true);
  resolve("ac");
  await vi.advanceTimersByTimeAsync(1);
  expect(source.current(true, false)).toBe(true);
  source.current(false, false);
  await vi.advanceTimersByTimeAsync(20000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});
it("limits wake broadcasts to the selected local private subnet", () => {
  const address = (ip: string, mask: string, internal = false) => ({
    address: ip,
    netmask: mask,
    internal,
    mac: "02:00:01:12:34:56",
    family: "IPv4" as const,
    cidr: null,
  });
  const networks = wakeNetworks({
    en0: [
      address("192.168.1.140", "255.255.255.128"),
      address("192.168.1.141", "255.255.255.255"),
      address("172.16.4.12", "255.0.0.0"),
      address("203.0.113.44", "255.255.255.0"),
      address("10.1.0.1", "255.0.255.0"),
      address("10.1.0.1", "255.255.255.0", true),
    ],
  });
  expect(networks).toHaveLength(1);
  expect(networks[0]).toMatchObject({
    broadcast: "192.168.1.255",
    address: "192.168.1.140",
  });
  expect(
    wakeNetworks({ en0: [address("192.168.1.20", "255.255.255.128")] })[0].id,
  ).not.toBe(networks[0].id);
});
it("only creates a fixed WoL frame for a valid unicast hardware address", () => {
  expect(normalizeMac("02-AB-10-CD-20-00")).toBe("02:ab:10:cd:20:00");
  expect(magicPacket("02AB10cd2000").toString("hex")).toEqual(
    "ff".repeat(6) + "02ab10cd2000".repeat(16),
  );
  for (const mac of [
    "",
    "00:00:00:00:00:00",
    "ff:ff:ff:ff:ff:ff",
    "01:23:45:67:89:ab",
    "garbage",
    "00:11",
    undefined,
  ])
    expect(() => normalizeMac(mac)).toThrow();
});
