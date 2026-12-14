// Two private product profiles. Simulate the source and charge reported by
// the OS and capture wake frames before they can reach a network adapter.
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "node:net";
import { once } from "node:events";
import { expect } from "@playwright/test";
import { beginWindowsPtyAudit } from "../../../scripts/windows-pty-audit.mjs";

const root = path.resolve(process.argv[2]);
const { product } = await import(pathToFileURL(path.join(root, "station.mjs")));
const audit = await beginWindowsPtyAudit(
  process.cwd(),
  process.env.PASSPORT_E2E_EXECUTABLE,
);
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const { port } = probe.address();
await new Promise((resolve) => probe.close(resolve));
let host, other;
const button = (p, name) => p.getByRole("button", { name, exact: true });
const simulate = (app, charge) =>
  app.evaluate(({ powerMonitor }, charge) => {
    globalThis.labCharge = charge;
    powerMonitor.emit(charge === null ? "on-ac" : "on-battery");
  }, charge);
async function fixtures(app) {
  await app.evaluate(({ powerMonitor, powerSaveBlocker }) => {
    const start = powerSaveBlocker.start.bind(powerSaveBlocker);
    globalThis.labBlockers = [];
    Object.defineProperty(powerSaveBlocker, "start", {
      value: (kind) => {
        const id = start(kind);
        globalThis.labBlockers.push({ id, kind });
        return id;
      },
    });
    globalThis.labCharge = null;
    Object.defineProperty(powerMonitor, "isOnBatteryPower", {
      value: () => globalThis.labCharge !== null,
    });
    const os = process.getBuiltinModule("node:os");
    os.networkInterfaces = () => ({
      test: [
        {
          address: "192.168.219.21",
          netmask: "255.255.255.0",
          internal: false,
          family: "IPv4",
          mac: "02:00:00:00:00:01",
        },
      ],
    });
    const cp = process.getBuiltinModule("node:child_process");
    const original = cp.execFile;
    cp.execFile = function (exe, args, options, cb) {
      if (
        exe === "/usr/bin/pmset" ||
        args?.some((a) => a.includes("BatteryLifePercent"))
      ) {
        const stdout =
          exe === "/usr/bin/pmset"
            ? " -InternalBattery-0 " + globalThis.labCharge + "%;"
            : String(globalThis.labCharge);
        queueMicrotask(() => cb(null, { stdout, stderr: "" }));
        return;
      }
      return original.apply(this, arguments);
    };
    const dgram = process.getBuiltinModule("node:dgram");
    const send = dgram.Socket.prototype.send;
    dgram.Socket.prototype.send = function (data, port, address, done) {
      if (port !== 9) return send.apply(this, arguments);
      globalThis.labWake = {
        size: data.length,
        address,
        port,
        last: data.subarray(-6).toString("hex"),
      };
      queueMicrotask(() => done(null));
    };
    const bind = dgram.Socket.prototype.bind;
    dgram.Socket.prototype.bind = function (port, address, cb) {
      if (address === "192.168.219.21")
        return bind.call(this, 0, "127.0.0.1", cb);
      return bind.apply(this, arguments);
    };
  });
}
try {
  host = await product();
  other = await product();
  const { app, page } = host.station;
  await fixtures(app);
  await fixtures(other.station.app);
  const text = await host.commands.guide({ address: "127.0.0.1", port });
  const hostId = await host.commands.join({ text, name: "Lab host" });
  await expect
    .poll(async () => (await host.commands.state()).status)
    .toBe("온라인");
  const otherId = await other.commands.join({ text, name: "Lab viewer" });
  await expect
    .poll(async () => (await host.commands.state()).requests.length)
    .toBe(1);
  await host.commands.approve(otherId);
  await expect
    .poll(async () => (await other.commands.state()).devices.length)
    .toBe(2);
  const blocked = async () => {
    const requested = (await host.commands.state()).powerState.preventing;
    const active = await app.evaluate(({ powerSaveBlocker }) =>
      globalThis.labBlockers
        .filter(({ id }) => powerSaveBlocker.isStarted(id))
        .map(({ kind }) => kind),
    );
    // The connection can switch between the two queries. Poll until the
    // Electron blocker and the reported status agree.
    if (
      active.length !== Number(requested) ||
      active.some((kind) => kind !== "prevent-app-suspension")
    )
      return { requested, active };
    return requested;
  };
  await expect.poll(blocked).toBe(true);
  await button(page, "원격 접속").click();
  await page.getByText("전원 관리", { exact: true }).click();
  const ac = page.getByLabel("전원 연결 시 잠자기 방지");
  const battery = page.getByLabel("배터리 사용 시 잠자기 방지");
  const limit = page.getByLabel("배터리 보호 기준");
  await ac.selectOption("connected");
  await expect.poll(blocked).toBe(false);
  await battery.selectOption("always");
  await limit.selectOption("30");
  await simulate(app, 74);
  await expect.poll(blocked).toBe(true);
  await simulate(app, null);
  await expect.poll(blocked).toBe(false);
  console.log("PASS AC, battery, connection-only before connection");
  const viewEvent = other.station.app.waitForEvent("window");
  await other.station.page.evaluate(
    (id) => window.remotePassport.request({ kind: "connect", id }),
    hostId,
  );
  const viewer = await viewEvent;
  await expect(viewer.locator(".remote-body")).toBeVisible({ timeout: 22000 });
  await expect.poll(blocked).toBe(true);
  // Events only. Never put the workstation to sleep or change its lock state.
  for (const [event, wanted] of [
    ["lock-screen", true],
    ["suspend", false],
    ["resume", true],
    ["unlock-screen", true],
  ]) {
    await app.evaluate(({ powerMonitor }, name) => {
      powerMonitor.emit(name);
    }, event);
    await expect.poll(blocked).toBe(wanted);
    await expect(viewer.locator(".remote-body")).toBeVisible();
  }
  console.log("PASS simulated lock, suspend, resume and unlock events");
  for (const kind of [
    "options",
    "wake",
    "wake.target",
    "wake.networks",
    "state",
  ]) {
    assert(
      await viewer.evaluate(
        ({ kind, id }) =>
          window.remotePassport
            .request({
              kind,
              id,
              receiving: false,
              power: { ac: "off", battery: "off", limit: 0, wake: false },
            })
            .then(
              () => false,
              () => true,
            ),
        { kind, id: otherId },
      ),
    );
  }
  await simulate(app, 30);
  await expect(viewer.getByRole("alert")).toContainText("배터리 30%");
  await expect.poll(blocked).toBe(false);
  await limit.selectOption("0");
  await expect.poll(blocked).toBe(true);
  await expect(viewer.getByRole("alert")).toHaveCount(0);
  await simulate(app, null);
  await simulate(app, 10);
  await expect(viewer.getByRole("alert")).toContainText("배터리 10%");
  await expect.poll(blocked).toBe(true);
  await simulate(app, null);
  await expect(viewer.getByRole("alert")).toHaveCount(0);
  await viewer.evaluate(() => window.close());
  await expect.poll(blocked, { timeout: 30000 }).toBe(false);
  console.log(
    "PASS active session, low battery warning, limit, reconnection to AC, viewer permission boundary, release",
  );
  // Checked state comes from the main process after the encrypted save.
  // Click once and observe both sides of IPC instead of checking in the click task.
  const receiving = page.getByLabel("등록 기기의 무인 접속 허용");
  await expect(receiving).toBeChecked();
  await receiving.click();
  await expect
    .poll(async () => (await host.commands.state()).receiving)
    .toBe(false);
  await expect(receiving).not.toBeChecked();
  await expect(ac).toBeDisabled();
  const wake = page.getByLabel("네트워크 깨우기 시도");
  await expect(wake).not.toBeChecked();
  await wake.click();
  await expect
    .poll(async () => (await host.commands.state()).power.wake)
    .toBe(true);
  await expect(wake).toBeChecked();
  const address = page.getByLabel("상대 MAC 주소");
  await address.fill("ff:ff:ff:ff:ff:ff");
  await button(page, "주소 저장").click();
  await expect(page.locator(".remote-wake").getByRole("alert")).toContainText(
    "MAC",
  );
  await address.fill("02-00-00-00-00-12");
  await button(page, "주소 저장").click();
  await expect(button(page, "저장됨")).toBeVisible();
  await expect(button(page, "깨우고 접속")).toHaveCount(0);
  assert.equal((await other.commands.state()).power.wake, false);
  // Take only the other test profile offline and bring it back while the
  // original peer is waiting for it. The real host stays awake.
  const offline = createServer((socket) => socket.destroy());
  offline.listen(0, "127.0.0.1");
  await once(offline, "listening");
  try {
    const fields = JSON.parse(
      Buffer.from(text.slice(10), "base64url").toString(),
    );
    fields[1] = offline.address().port;
    const relocate = (key) =>
      other.station.page.evaluate(
        (text) => window.remotePassport.request({ kind: "relocate", text }),
        key,
      );
    await relocate(
      "passport1." + Buffer.from(JSON.stringify(fields)).toString("base64url"),
    );
    await button(page, "내 기기").click();
    await button(page, "깨우고 접속").click({ timeout: 12000 });
    await expect(button(page, "대기 취소")).toBeVisible();
    const next = app.waitForEvent("window", { timeout: 15000 });
    await relocate(text);
    const back = await next;
    await expect(back.locator(".remote-body")).toBeVisible({ timeout: 22000 });
    await back.evaluate(() => window.close());
    await expect.poll(() => back.isClosed()).toBe(true);
    console.log("PASS automatic viewer on approved peer return");
  } finally {
    await new Promise((resolve) => offline.close(resolve));
  }
  await button(page, "원격 접속").click();
  await page.getByText("전원 관리", { exact: true }).click();
  await expect(address).toHaveValue("02:00:00:00:00:12");
  await button(page, "내 기기").click();
  await other.close();
  other = undefined;
  await new Promise((resolve) => setTimeout(resolve, 5100));
  await button(page, "깨우고 접속").click({ timeout: 12000 });
  await expect(button(page, "대기 취소")).toBeVisible();
  assert.deepEqual(await app.evaluate(() => globalThis.labWake), {
    size: 102,
    port: 9,
    address: "192.168.219.255",
    last: "020000000012",
  });
  await button(page, "대기 취소").click();
  await button(page, "전원 관리").click();
  await button(page, "주소 삭제").click();
  await button(page, "내 기기").click();
  await expect(button(page, "깨우고 접속")).toHaveCount(0);
  assert(!(await host.commands.visible()));
  console.log(
    "PASS private LAN wake configuration, frame capture, cancel, delete",
  );
} finally {
  try {
    await other?.close();
  } finally {
    await host?.close();
  }
  if (audit) assert((await audit()).passed);
}
