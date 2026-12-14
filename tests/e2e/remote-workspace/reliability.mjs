// Exercise the production controller and real WebRTC peers with disposable
// profiles. Faults are injected only into the disposable peers.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { interrupt, reconnect, observe, largeFile } from "./transfer-check.mjs";
import { routeChange } from "./route-change.mjs";
import { deviceFiles } from "./device-files.mjs";
import { typing } from "./typing.mjs";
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
async function waitForInput(page) {
  await expect(
    page
      .locator(".remote-pane.controlled")
      .or(button(page, "입력 재개"))
      .first(),
  ).toBeVisible({ timeout: 22000 });
  assert.equal(
    await page.locator(".controlled").count(),
    1,
    "First control request was rejected: " +
      (await page.locator(".orbit-control-notice").allTextContents()),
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
async function viewerRecovery(host, viewer, page, exact) {
  const h = host.commands,
    w = viewer.commands;
  const app = viewer.station.app;
  const sid = (await w.state()).connections[0].sid;
  // Only the read-only workspace check is lost. WebRTC and the periodic
  // keepalives continue running through both recovery attempts.
  await host.station.app.evaluate(({ ipcMain }) => {
    const handlers = ipcMain._invokeHandlers;
    const original = handlers.get("remote:request");
    globalThis.wakeChecks = 0;
    handlers.set("remote:request", (event, msg) => {
      if (msg.kind === "request" && msg.data.kind === "probe") {
        globalThis.wakeChecks++;
        if (globalThis.skipCheck) return { value: undefined };
      }
      return original(event, msg);
    });
  });
  const probes = () => host.station.app.evaluate(() => globalThis.wakeChecks);
  const wake = () =>
    app.evaluate(({ powerMonitor }) => {
      powerMonitor.emit("resume");
    });
  await page.evaluate(() => {
    window.oldTerminal = document.querySelector(".remote-pane .xterm");
    // Simulate a compositor that only resumes on main's second invalidation.
    // Keep the native clock available to Playwright and restore it on retry.
    const raf = window.requestAnimationFrame;
    window.paintRequests = 0;
    const off = window.remotePassport.listen((msg) => {
      if (msg.kind !== "viewer-redraw") return;
      if (++window.paintRequests === 2) {
        window.requestAnimationFrame = raf;
        off();
      }
    });
    window.requestAnimationFrame = (callback) =>
      raf.call(window, function defer(timestamp) {
        if (window.paintRequests < 2) raf.call(window, defer);
        else callback(timestamp);
      });
  });
  await wake();
  await expect.poll(probes).toBe(1);
  await expect(page.locator(".orbit-status")).toHaveText("화면 복구 중");
  await expect.poll(() => page.evaluate(() => window.paintRequests)).toBe(2);
  await expect(page.locator(".orbit-status")).toContainText("직결");
  await expect(page.locator(".controlled")).toHaveCount(1);
  assert(
    await page.evaluate(
      () =>
        window.oldTerminal === document.querySelector(".remote-pane .xterm"),
    ),
  );
  assert.equal((await w.state()).connections[0].sid, sid);
  await page.keyboard.insertText("화면복원");
  await exact("화면복원");
  console.log(
    "PASS resume without a lock preserves terminal, link and control",
  );

  await host.station.app.evaluate(() => {
    globalThis.skipCheck = true;
  });
  await wake();
  await expect(page.locator(".orbit-status")).toHaveText("응답 확인 중");
  await button(page, "작업 목록 접기").click();
  await button(page, "작업 목록 펼치기").click();
  await expect.poll(probes, { timeout: 9000 }).toBe(3);
  await expect(page.locator(".remote-empty h3")).toBeVisible({
    timeout: 10000,
  });
  await reconnect(page);
  assert.notEqual((await w.state()).connections[0].sid, sid);
  await exact("");
  await waitForInput(page);
  assert.equal((await h.state()).connections.filter((c) => c.panes).length, 1);
  await page.keyboard.insertText("새조작");
  await exact("새조작");
  console.log(
    "PASS unanswered probes reconnect once with a fresh lease and no input replay",
  );
  await h.reclaim();
  await expect(page.locator(".controlled")).toHaveCount(0);
  await expect(button(page, "입력 재개")).toBeEnabled();
  await interrupt(page);
  await reconnect(page);
  await expect(button(page, "입력 재개")).toBeEnabled();
  await expect(page.locator(".controlled")).toHaveCount(0);
  await page.keyboard.insertText("차단");
  await button(page, "새 로컬 터미널").click();
  const tabs = page.locator(".workspace-sidebar .workspace-select");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.last()).toHaveAttribute("aria-current", "page");
  await waitForInput(page);
  await exact("");
  console.log(
    "PASS reclaim survives reconnect, a new tab accepts input automatically",
  );
  await w.closeView();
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
  if (process.argv.includes("--owner-auth")) {
    const { app, page: mainPage } = viewer.station;
    const result = (value) =>
      app.evaluate((_, v) => {
        globalThis.ownerResult = v;
      }, value);
    const checks = () => app.evaluate(() => globalThis.ownerChecks.length);
    const request = (kind, fields = {}) =>
      mainPage.evaluate((msg) => window.remotePassport.request(msg), {
        kind,
        ...fields,
      });
    const ready = async (p) =>
      expect(p.locator(".remote-screen .xterm-rows").first()).toContainText(
        initial.identity,
        { timeout: 22000 },
      );
    assert.equal(
      await host.station.app.evaluate(
        () =>
          globalThis.ownerChecks.filter((s) => s.includes("기기 승인")).length,
      ),
      1,
    );
    const before = await checks();
    for (const value of ["cancelled", "unavailable"]) {
      await result(value);
      assert(await w.denied(id));
      assert.equal(app.windows().length, 1);
      assert.equal((await w.state()).connections.length, 0);
    }
    await result("verified");
    await open();
    assert.deepEqual((await w.state()).remembered, []);
    await w.closeView();
    assert.equal(await checks(), before + 3);
    if (!(await mainPage.locator(".remote-menu").isVisible()))
      await button(mainPage, "원격 접속").click();
    const row = mainPage
      .locator(".device-list .remote-line")
      .filter({ hasText: "Lab host" });
    await row.locator("input[type=checkbox]").check();
    const created = app.waitForEvent("window");
    await button(row, "접속").click();
    const trusted = await created;
    await ready(trusted);
    assert.deepEqual((await w.state()).remembered, [id]);
    await trusted.evaluate(() => window.close());
    await expect.poll(() => trusted.isClosed()).toBe(true);
    await result("cancelled");
    const view = await open();
    await waitForInput(view);
    await expect(button(view, "조작하기")).toHaveCount(0);
    await expect(button(view, "조작 중 · 반납")).toHaveCount(0);
    await view.keyboard.insertText("인증직후");
    transcript += "인증직후";
    await exact();
    assert.equal(await checks(), before + 4);
    await assert.rejects(request("remove", { id }), /인증/);
    assert.equal(await checks(), before + 5);
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit("lock-screen"));
    await expect.poll(() => view.isClosed()).toBe(true);
    assert.deepEqual((await w.state()).remembered, []);
    assert(await w.denied(id));
    const reopened = app.waitForEvent("window");
    await app.evaluate(({ powerMonitor }) =>
      powerMonitor.emit("unlock-screen"),
    );
    const locked = await reopened;
    const retry = button(locked, "인증 후 다시 연결");
    await retry.waitFor();
    await expect(locked.locator(".xterm")).toHaveCount(0);
    await assert.rejects(
      locked.evaluate(() => window.remotePassport.request({ kind: "open" })),
      /인증/,
    );
    await retry.click();
    await expect(locked.getByRole("alert")).toContainText("인증");
    assert.equal((await w.state()).connections.length, 0);
    await result("verified");
    const remember = locked.getByRole("checkbox", {
      name: "이 기기에 다시 접속할 때 인증 생략",
    });
    await expect(remember).not.toBeChecked();
    assert(
      await remember.evaluate((input) => {
        const box = input.getBoundingClientRect();
        const text = input.labels[0]
          .querySelector("strong")
          .getBoundingClientRect();
        return box.right < text.left && Math.abs(box.top - text.top) < 5;
      }),
    );
    await locked
      .getByText("이 기기에 다시 접속할 때 인증 생략", { exact: true })
      .click();
    await expect(remember).toBeChecked();
    await retry.click();
    await ready(locked);
    assert.deepEqual((await w.state()).remembered, [id]);
    await request("auth.forget", { id });
    assert.deepEqual((await w.state()).remembered, []);
    await waitForInput(locked);
    await locked.keyboard.insertText("인증복귀");
    transcript += "인증복귀";
    await exact();
    console.log(
      "PASS deny/cancel, scoped owner checks, remember, lock, protected reopen, automatic input on the same PTY",
    );
    await locked.evaluate(() => window.close());
    await expect.poll(() => locked.isClosed()).toBe(true);
    await result("cancelled");
    assert(await w.denied(id));
    return;
  }
  let page = await open();
  await waitForInput(page);
  if (process.argv.includes("--typing")) {
    await typing(host, page, Buffer.byteLength(transcript), async (text) => {
      transcript += text;
      try {
        await exact();
      } catch (error) {
        console.error(
          "First byte mismatch in synthetic PTY input",
          await host.station.commands.mismatch(transcript),
        );
        throw error;
      }
    });
    return;
  }
  if (process.argv.includes("--device-files")) {
    await deviceFiles(host, viewer, page);
    await largeFile((op) => h[op](), viewer, page);
    await exact();
    return;
  }
  if (process.argv.includes("--viewer-recovery")) {
    await viewerRecovery(host, viewer, page, async (text) => {
      transcript += text;
      await exact();
    });
    return;
  }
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
  if (process.argv.includes("--guide-expiry")) {
    await h.stop();
    await expect.poll(async () => (await h.state()).serverOnline).toBe(false);
    await expect.poll(async () => (await w.state()).serverOnline).toBe(false);
    await expect(page.locator(".orbit-status")).toContainText(
      "안내 서버 재연결 중",
    );
    await page.keyboard.insertText("유예");
    transcript += "유예";
    await exact();
    // Simulate elapsed sleep in the isolated host process only.
    await host.station.app.evaluate(({ powerMonitor }) => {
      const now = Date.now;
      try {
        Date.now = () => now() + 301000;
        powerMonitor.emit("resume");
      } finally {
        Date.now = now;
      }
    });
    await expect.poll(incoming).toHaveLength(0);
    await expect(page.locator(".remote-body")).toHaveCount(0, {
      timeout: 15000,
    });
    await h.guide({ address: "127.0.0.1", port });
    await expect(page.locator(".controlled")).toHaveCount(1, {
      timeout: 25000,
    });
    assert(!(await incoming()).some((p) => p.sid === old.sid));
    await exact();
    await waitForInput(page);
    await page.keyboard.insertText("재확인");
    transcript += "재확인";
    await exact();
    await w.closeView();
    console.log(
      "PASS guide grace, expired direct session, new lease, unchanged PTY",
    );
    return;
  }
  await delayClose(host, old.sid);
  // Keep the second, signed close path offline as well. A subsequent
  // same-device connection should still retire its own defunct link.
  await h.stop();
  await expect.poll(async () => (await w.state()).status).not.toBe("온라인");
  const hp = host.station.page;
  await button(hp, "원격 접속").click();
  await expect(
    hp.getByText("5분 안에 등록 상태를 확인하지 못하면", { exact: false }),
  ).toBeVisible();
  await expect(button(hp, "등록 해제")).toBeDisabled();
  await button(hp, "모든 패널 조작권 회수").click();
  await w.released();
  await hp.keyboard.press("Escape");
  await button(page, "입력 재개").click();
  await waitForInput(page);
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
  await waitForInput(page);
  assert(!(await incoming()).some((c) => c.sid === old.sid));
  await host.station.app.evaluate(() => {
    globalThis.restoreLabClose();
    delete globalThis.restoreLabClose;
  });
  console.log(
    "PASS stale ownership released before first input",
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
      await waitForInput(page);
    }
    await page.keyboard.insertText("한글" + i);
    transcript += "한글" + i;
    await exact();
    await w.closeView();
  }
  page = await open();
  await waitForInput(page);
  console.log("PASS five immediate reopenings, first input, original PTY");
  const other = await launch();
  const third = await join(other.commands, "Lab third");
  await other.commands.open(target);
  await other.commands.conflict();
  const next = viewer.station.app.waitForEvent("window");
  await page
    .locator(".workspace-tab.active .workspace-select")
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "별도 창" }).click();
  const pop = await next;
  await expect(button(pop, "입력 재개")).toHaveAttribute(
    "aria-description",
    /다른 기기/,
    { timeout: 20000 },
  );
  await expect(pop.locator(".remote-alert")).toHaveCount(0);
  await h.reclaim();
  await w.released();
  await button(pop, "입력 재개").click();
  await waitForInput(pop);
  await w.closeView();
  page = await open();
  await w.conflict();
  await expect(pop.locator(".controlled")).toHaveCount(1);
  await pop.keyboard.insertText("팝업");
  transcript += "팝업";
  await exact();
  await h.reclaim();
  await expect(pop.locator(".controlled")).toHaveCount(0);
  await other.commands.resume();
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
  await button(page, "입력 재개").click();
  await waitForInput(page);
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
    await expect(page.locator(".controlled")).toHaveCount(1);
    const arrived = (await h.info()).hash;
    if (arrived === digest(transcript + "\r")) transcript += "\r";
    else assert.equal(arrived, digest(transcript));
    const alert = page.locator(".remote-alert");
    if (await alert.count()) {
      await expect(alert).toContainText("실행 결과를 확인하세요.");
      await button(page, "닫기").click();
    }
    await waitForInput(page);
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
        await button(views[1], "입력 재개").click();
        await other.commands.conflict();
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
    }
    if (concurrent) {
      await Promise.all(
        views.map((v) =>
          expect(
            v
              .locator(".remote-pane.controlled")
              .or(button(v, "입력 재개"))
              .first(),
          ).toBeVisible(),
        ),
      );
      const owners = (await incoming()).filter((c) => c.panes);
      assert.equal(owners.length, 1);
      const winner = owners[0].device === first ? 0 : 1;
      assert.equal(owners[0].device, [first, third][winner]);
      await expect(views[winner].locator(".controlled")).toHaveCount(1);
      await expect(button(views[1 - winner], "입력 재개")).toHaveAttribute(
        "aria-description",
        /다른 기기/,
      );
      await views[winner].keyboard.insertText("동시복구");
      transcript += "동시복구";
      await exact();
      await h.reclaim();
      await expect(views[winner].locator(".controlled")).toHaveCount(0);
      await other.commands.closeView();
      await button(page, "입력 재개").click();
      console.log(
        "PASS simultaneous recovery grants one lease and preserves the original PTY",
      );
    }
    await waitForInput(page);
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
