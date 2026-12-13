// Exercise the production controller and real WebRTC peers with disposable
// profiles. Faults are injected only into the disposable peers.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { interrupt, reconnect, observe, largeFile } from "./transfer-check.mjs";
import { routeChange } from "./route-change.mjs";
import { once } from "node:events";
import { createServer } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { expect } from "@playwright/test";
import { beginWindowsPtyAudit } from "../../../scripts/windows-pty-audit.mjs";

const root = path.resolve(process.argv[2]);
const { product } = await import(pathToFileURL(path.join(root, "station.mjs")));
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const { port } = probe.address();
await new Promise((resolve) => probe.close(resolve));
const audit = await beginWindowsPtyAudit(
  process.cwd(),
  process.env.PASSPORT_E2E_EXECUTABLE,
);
const apps = [];
const launch = async () => {
  const instance = await product();
  apps.push(instance);
  return instance;
};
const digest = (text) => createHash("sha256").update(text).digest("hex");
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function take(page) {
  await button(page, "조작하기").first().click();
  await expect(
    page.locator(".controlled, .remote-alert").first(),
  ).toBeVisible();
  assert.equal(
    await page.locator(".controlled").count(),
    1,
    "First control request was rejected: " +
      (await page.locator(".remote-alert").allTextContents()),
  );
}
async function delayClose(host, sid) {
  await host.station.app.evaluate(({ ipcMain }, sid) => {
    const handlers = ipcMain._invokeHandlers;
    const original = handlers.get("remote:request");
    if (typeof original !== "function") throw Error("Cannot delay close");
    handlers.set("remote:request", (event, msg) => {
      if (msg.kind === "closed" && msg.sid === sid) return { value: undefined };
      return original(event, msg);
    });
    globalThis.restoreLabClose = () => handlers.set("remote:request", original);
  }, sid);
}
async function main() {
  const host = await launch(),
    viewer = await launch();
  const h = host.commands,
    w = viewer.commands;
  const text = await h.guide({ address: "127.0.0.1", port });
  const id = await h.join({ text, name: "Lab host" });
  await expect.poll(async () => (await h.state()).status).toBe("온라인");
  async function join(c, name) {
    const who = await c.join({ text, name });
    await expect
      .poll(async () => (await h.state()).requests.some((d) => d.id === who))
      .toBe(true);
    await h.approve(who);
    await expect.poll(async () => (await c.state()).status).toBe("온라인");
    return who;
  }
  const first = await join(w, "Lab viewer");
  const initial = await h.start();
  const target = { id, identity: initial.identity };
  let transcript = "작성 중";
  const local = host.station.page;
  await local.locator(".xterm-helper-textarea").last().focus();
  const ime = await local.context().newCDPSession(local);
  try {
    const iterations = process.argv[3] === "--local-input" ? 500 : 40;
    for (let i = 0; i < iterations; i++) {
      for (const [composition, text] of [
        ["ㅇ", "이"],
        ["ㄱ", "거"],
      ]) {
        await ime.send("Input.imeSetComposition", {
          text: composition,
          selectionStart: 1,
          selectionEnd: 1,
        });
        await ime.send("Input.insertText", { text });
      }
      await local.keyboard.insertText("P");
      await local.keyboard.insertText("assport ");
      transcript += "이거Passport ";
    }
    await expect
      .poll(async () => host.station.commands.mismatch(transcript), {
        timeout: 10000,
      })
      .toMatchObject({ index: Buffer.byteLength(transcript), delta: 0 });
    console.log(
      "PASS",
      iterations,
      "local Korean composition to immediate plain-text transitions",
    );
  } finally {
    await ime.detach();
  }
  if (process.argv[3] === "--local-input") return;
  await observe(viewer);
  async function open() {
    const event = viewer.station.app.waitForEvent("window");
    await w.open(target);
    return await event;
  }
  let page = await open();
  await take(page);
  if (process.argv.includes("--route-change")) {
    await routeChange(host, viewer, page, target, async (text) => {
      transcript += text;
      await exact();
    });
    return;
  }
  const incoming = async () =>
    (await h.state()).connections.filter((c) => c.incoming);
  const old = (await incoming()).find(
    (c) => c.device === first && c.panes === 1,
  );
  assert(old);
  await delayClose(host, old.sid);
  // Keep the second, signed close path offline as well. A subsequent
  // same-device connection should still retire its own defunct link.
  await h.stop();
  await expect.poll(async () => (await w.state()).status).not.toBe("온라인");
  const hp = host.station.page;
  await button(hp, "원격 접속").click();
  await expect(
    hp.getByText("기존 직결은 유지됩니다.", { exact: false }),
  ).toBeVisible();
  await expect(button(hp, "등록 해제")).toBeDisabled();
  await button(hp, "모든 패널 조작권 회수").click();
  await w.released();
  await hp.keyboard.press("Escape");
  await take(page);
  console.log(
    "PASS offline guide, live direct link, local reclaim and fresh lease",
  );
  await w.closeView();
  assert((await incoming()).some((c) => c.sid === old.sid && c.panes === 1));
  await h.guide({ address: "127.0.0.1", port });
  await expect
    .poll(
      async () => (await w.state()).devices.filter((d) => d.online).length,
      { timeout: 18000 },
    )
    .toBe(2);
  const start = Date.now();
  page = await open();
  await take(page);
  assert(!(await incoming()).some((c) => c.sid === old.sid));
  await host.station.app.evaluate(() => {
    globalThis.restoreLabClose();
    delete globalThis.restoreLabClose;
  });
  console.log(
    "PASS stale ownership released before first click",
    Date.now() - start,
    "ms",
  );
  async function exact() {
    await expect
      .poll(async () => (await h.info()).hash, { timeout: 10000 })
      .toBe(digest(transcript));
    const state = await h.info();
    assert.equal(state.generation, initial.generation);
    assert.equal(state.pid, initial.pid);
  }
  for (let i = 0; i < 5; i++) {
    if (i) {
      page = await open();
      await take(page);
    }
    await page.keyboard.insertText("한글" + i);
    transcript += "한글" + i;
    await exact();
    await w.closeView();
  }
  page = await open();
  await take(page);
  console.log("PASS five immediate reopenings, first click, original PTY");
  const other = await launch();
  const third = await join(other.commands, "Lab third");
  await other.commands.open(target);
  await other.commands.conflict();
  const next = viewer.station.app.waitForEvent("window");
  await button(page, "별도 창").click();
  const pop = await next;
  await button(pop, "조작하기").click({ timeout: 20000 });
  await expect(pop.locator(".remote-alert")).toContainText("다른 기기");
  await button(pop, "닫기").click();
  await button(page, "조작 중 · 반납").click();
  await w.released();
  await take(pop);
  await w.closeView();
  page = await open();
  await w.conflict();
  await expect(pop.locator(".controlled")).toHaveCount(1);
  await pop.keyboard.insertText("팝업");
  transcript += "팝업";
  await exact();
  await h.reclaim();
  await expect(pop.locator(".controlled")).toHaveCount(0);
  await other.commands.take();
  await w.closeView();
  page = await open();
  await w.conflict();
  assert((await incoming()).some((c) => c.device === third && c.panes === 1));
  await other.commands.submit();
  transcript += "\r";
  await exact();
  await h.reclaim();
  await other.commands.released();
  await other.commands.closeView();
  await pop.evaluate(() => window.close());
  await button(page, "닫기").click();
  await take(page);
  console.log(
    "PASS independent popout and other device keep live ownership across reconnects",
  );
  for (let i = 0; i < 3; i++) {
    const marker = "단절확인" + i;
    await page.keyboard.insertText(marker);
    transcript += marker;
    await exact();
    await w.submit();
    await interrupt(page);
    await page.keyboard.insertText("offline");
    await reconnect(page);
    await expect(button(page, "조작하기")).toBeEnabled();
    const arrived = (await h.info()).hash;
    if (arrived === digest(transcript + "\r")) transcript += "\r";
    else assert.equal(arrived, digest(transcript));
    const alert = page.locator(".remote-alert");
    if (await alert.count()) {
      await expect(alert).toContainText("실행 결과를 확인하세요.");
      await button(page, "닫기").click();
    }
    await take(page);
    await delay(200);
    await exact();
  }
  console.log(
    "PASS three interrupted submits with no replay, fresh control and original PTY",
  );
  const longOutage = process.argv.includes("--long-outage");
  const concurrent = process.argv.includes("--concurrent");
  if (process.argv.includes("--extended") || longOutage || concurrent) {
    const views = [page];
    if (concurrent) {
      await observe(other);
      const opened = other.station.app.waitForEvent("window");
      await other.commands.open(target);
      views.push(await opened);
      // A guide-only outage must preserve both direct connections, but
      // only the lease holder can send input. Repeat across guide restarts.
      for (let n = 0; n < 2; n++) {
        await h.stop();
        await Promise.all(
          [h, w, other.commands].map((device) =>
            expect
              .poll(async () => (await device.state()).serverOnline)
              .toBe(false),
          ),
        );
        await other.commands.conflict();
        await button(views[1], "닫기").click();
        await page.keyboard.insertText("직결" + n);
        transcript += "직결" + n;
        await exact();
        await h.guide({ address: "127.0.0.1", port });
        await expect
          .poll(
            async () =>
              (await h.state()).devices.filter((d) => d.online).length,
            { timeout: 20000 },
          )
          .toBe(3);
        assert.equal((await incoming()).filter((c) => c.panes).length, 1);
      }
      console.log(
        "PASS two guide restarts with simultaneous viewers and one live owner",
      );
    }
    // Outlast the guide heartbeat timeout. Disconnect only the disposable
    // guide and lab peers, leaving both system adapters untouched.
    await h.stop();
    await Promise.all(views.map(interrupt));
    for (const view of views) await view.keyboard.insertText("must not arrive");
    if (longOutage)
      await Promise.all(
        views.map((view) =>
          expect(
            view.getByRole("heading", { name: /네트워크 복구 대기 중/ }),
          ).toBeVisible({ timeout: 100000 }),
        ),
      );
    else await delay(55000);
    for (const view of views)
      await expect(view.locator(".remote-body")).toHaveCount(0);
    await exact();
    await h.guide({ address: "127.0.0.1", port });
    for (const view of views) {
      await expect(view.locator(".remote-body")).toBeVisible({
        timeout: 35000,
      });
      await expect(view.locator(".controlled")).toHaveCount(0);
    }
    if (concurrent) {
      await Promise.all(
        views.map((v) => button(v, "조작하기").first().click()),
      );
      await Promise.all(
        views.map((v) =>
          expect(v.locator(".controlled, .remote-alert").first()).toBeVisible(),
        ),
      );
      const owners = (await incoming()).filter((c) => c.panes);
      assert.equal(owners.length, 1);
      const winner = owners[0].device === first ? 0 : 1;
      assert.equal(owners[0].device, [first, third][winner]);
      await expect(views[winner].locator(".controlled")).toHaveCount(1);
      await expect(views[1 - winner].locator(".remote-alert")).toContainText(
        "다른 기기",
      );
      await button(views[1 - winner], "닫기").click();
      await views[winner].keyboard.insertText("동시복구");
      transcript += "동시복구";
      await exact();
      await h.reclaim();
      await expect(views[winner].locator(".controlled")).toHaveCount(0);
      await other.commands.closeView();
      console.log(
        "PASS simultaneous recovery grants one lease and preserves the original PTY",
      );
    }
    await take(page);
    await page.keyboard.insertText("접속복구");
    transcript += "접속복구";
    await exact();
    console.log(
      "PASS automatic recovery without replay",
      longOutage ? "after retry exhaustion" : "after 55s offline",
    );
  }
  await largeFile((op) => h[op](), viewer, page);
  await exact();
  await h.stop();
  await expect.poll(async () => (await h.state()).serverOnline).toBe(false);
  await button(hp, "원격 접속").click();
  await button(hp, "연결 끊기").click();
  await expect.poll(async () => (await incoming()).length).toBe(0);
  await expect(hp.locator(".remote-launch.live")).toHaveCount(0);
  await expect(page.locator(".remote-body")).toHaveCount(0);
  await exact();
  console.log(
    "PASS offline emergency disconnect clears LIVE and preserves PTY",
  );
  await h.guide({ address: "127.0.0.1", port });
  await expect
    .poll(
      async () => (await w.state()).devices.filter((d) => d.online).length,
      {
        timeout: 20000,
      },
    )
    .toBe(3);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await delay(2000);
  assert.equal((await incoming()).length, 0);
  assert.equal((await w.state()).connections.length, 0);
  await expect(page.locator(".remote-body")).toHaveCount(0);
  console.log(
    "PASS deliberate disconnect stays closed on guide and OS recovery",
  );
  for (const app of apps) assert(!(await app.commands.visible()));
  await w.closeView();
}
try {
  await main();
} finally {
  const exits = await Promise.allSettled(apps.reverse().map((a) => a.close()));
  for (const result of exits)
    if (result.status === "rejected") throw result.reason;
  if (audit) assert((await audit()).passed);
}
