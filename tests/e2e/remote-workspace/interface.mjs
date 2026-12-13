// Run against a --product build. No installed profiles, real clipboard or external peers.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { beginWindowsPtyAudit } from "../../../scripts/windows-pty-audit.mjs";

const { product, expected } = await import(
  pathToFileURL(path.resolve(process.argv[2], "station.mjs"))
);
const audit = await beginWindowsPtyAudit(
  process.cwd(),
  process.env.PASSPORT_E2E_EXECUTABLE,
);
const apps = [],
  errors = [];
const launch = async () => {
  const a = await product();
  apps.push(a);
  a.station.page.on("pageerror", (e) => errors.push(e.name));
  return a;
};
const button = (p, name) => p.getByRole("button", { name, exact: true });
const call = (p, name, input) =>
  p.evaluate(([n, i]) => window.passport.call(n, i), [name, input]);
async function theme(app, mode) {
  const p = app.station.page,
    { document } = await call(p, "bootstrap");
  document.settings.colorMode = mode;
  await call(p, "save", document);
  await expect(p.locator("html")).toHaveAttribute("data-theme", mode);
}
async function resize(app, p, width, height) {
  const w = await app.station.app.browserWindow(p);
  await w.evaluate(
    (win, [width, height]) => win.setContentSize(width, height),
    [width, height],
  );
  // A larger, stale viewport can pass a lower-bound check while shrinking.
  await expect
    .poll(
      () =>
        p.evaluate(
          ([x, y]) =>
            Math.max(Math.abs(innerWidth - x), Math.abs(innerHeight - y)),
          [width, height],
        ),
      {
        message: `Waiting for the remote viewport to reach ${width} × ${height}`,
      },
    )
    .toBeLessThanOrEqual(2);
}
async function layout(p) {
  const overflow = await p.evaluate(() =>
    [
      ...document.querySelectorAll(
        ".remote-menu,.remote-line,.remote-view .workspace-sidebar,.workspace-actions,.remote-view .pane-header,.remote-tools,.remote-files,.remote-page,.remote-heading,.remote-alert,.device-list,.remote-menu label,.remote-menu .guide-edit,.remote-entries",
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.className || el.tagName),
  );
  assert.deepEqual(overflow, []);
}
async function main() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((res) => probe.close(res));
  const host = await launch(),
    user = await launch();
  const h = host.commands,
    w = user.commands,
    hp = host.station.page,
    up = user.station.page;
  await h.guide({ address: "127.0.0.1", port });
  await theme(host, "dark");
  const id = await h.createAccount("테스트 기기 " + "가".repeat(40));
  await expect.poll(async () => (await h.state()).status).toBe("온라인");
  const request = await w.join({
    name: "Office-" + "W".repeat(40),
    text: await h.invite(),
  });
  await button(hp, "원격 접속").click();
  await button(hp, "승인").waitFor();
  await layout(hp);
  await button(hp, "승인").click();
  await expect.poll(async () => (await w.state()).devices.length).toBe(2);
  await button(hp, "서버 설정").click();
  const url = hp.getByLabel("서버 주소", { exact: true });
  const original = await url.inputValue();
  await url.fill("https://127.0.0.1:1000/invalid");
  await button(hp, "연결 확인").click();
  await hp.locator(".account-panel [role=alert]").waitFor();
  assert.equal((await h.state()).server, original);
  await button(hp, "서버 설정").click();
  await button(hp, "서버 설정").click();
  await expect(url).toHaveValue(original);
  await button(hp, "서버 설정").click();
  await hp.locator(".remote-power summary").click();
  assert(
    await hp
      .locator(".remote-power label")
      .first()
      .evaluate((l) => getComputedStyle(l).flexDirection === "row"),
  );
  await layout(hp);
  await hp.keyboard.press("Escape");
  await expect(hp.locator(".remote-menu")).toHaveCount(0);
  console.log(
    "PASS long identities, approval, invalid endpoint rollback, power form",
  );
  await h.sshHost();
  await theme(user, "light");
  const initial = await h.start();
  const created = user.station.app.waitForEvent("window");
  await w.open({ id, identity: initial.identity });
  const view = await created;
  view.on("pageerror", (e) => errors.push(e.name));
  await resize(user, view, 880, 580);
  const brand = view.locator(".remote-heading .brand span");
  await expect(brand).toBeVisible();
  await expect(brand).toHaveText("Passport Orbit");
  const viewerWin = await user.station.app.browserWindow(view);
  assert.equal(
    await viewerWin.evaluate((win) => win.getTitle()),
    "Passport Orbit · 테스트 기기 " + "가".repeat(40),
  );
  await button(view, "작업 목록 접기").click();
  await expect(view.locator(".remote-view")).toHaveClass(/sidebar-collapsed/);
  await layout(view);
  await button(view, "작업 목록 펼치기").click();
  await button(view, "시작").click();
  await expect(view.locator(".home-intro")).toBeVisible();
  await button(view, "호스트").click();
  await view.getByLabel("호스트 검색").fill("lab");
  await expect(view.locator(".workspace-template-open")).toContainText(
    "Lab SSH",
  );
  await h.template();
  await button(view, "템플릿").click();
  await expect(view.locator(".workspace-template-open")).toContainText(
    "Lab tab",
  );
  await view.locator(".workspace-select").first().click();
  await expect(view.locator(".remote-screen .xterm-rows")).toContainText(
    initial.identity,
  );
  await button(view, "터미널 검색").click();
  await view.getByLabel("터미널 출력 검색").fill("작성 중");
  await expect(view.getByLabel("검색 결과", { exact: true })).toHaveText("1/1");
  await button(view, "검색 닫기").click();
  await expect(view.locator("html")).toHaveAttribute("data-theme", "light");
  await layout(view);
  await expect(hp.locator(".remote-launch.live")).toHaveCount(1);
  await theme(user, "dark");
  await expect(view.locator("html")).toHaveAttribute("data-theme", "dark");
  await layout(view);
  await theme(user, "light");
  await expect(view.locator("html")).toHaveAttribute("data-theme", "light");
  console.log(
    "PASS min-size viewer, viewer isolation, LIVE in view-only mode, light/dark/light",
  );
  const bytes = [Buffer.from("작성 중")],
    timings = [];
  await w.take();
  const before = await w.metrics();
  const rounds = process.argv.includes("--performance") ? 36 : 6;
  const memory = [];
  const start = Date.now();
  for (let n = 0; n < rounds; n++) {
    const { echoMs } = await w.input(Buffer.concat(bytes).length);
    bytes.push(Buffer.from(expected.slice("작성 중".length)));
    const total = Buffer.concat(bytes);
    await expect
      .poll(async () => (await h.info()).hash)
      .toBe(createHash("sha256").update(total).digest("hex"));
    timings.push(echoMs);
    if ((n + 1) % 6 === 0) {
      const report = await w.metrics();
      assert.equal(report.count, before.count, "viewer process count changed");
      memory.push(report.workingMiB);
    }
  }
  timings.sort((a, b) => a - b);
  console.log(
    "PASS mixed sessions",
    Buffer.concat(bytes).length,
    "bytes, 150 lines x" + rounds,
    Date.now() - start,
    "ms elapsed, paste-to-echo p50/p95/max ms",
    timings[Math.ceil(rounds * 0.5) - 1],
    timings[Math.ceil(rounds * 0.95) - 1],
    timings.at(-1),
    "viewer working MiB at start and every 6 rounds",
    before.workingMiB,
    memory.join(","),
  );
  // Restore the disconnected sibling through the viewer. The original PTY,
  // its current generation and its input owner must survive the recovery.
  await button(view, "좌우 분할").click();
  await expect(view.locator(".remote-pane")).toHaveCount(2, { timeout: 15000 });
  const sessions = async () => (await call(hp, "bootstrap")).sessionStates;
  await expect
    .poll(
      async () =>
        (await sessions()).filter((s) => s.status === "connected").length,
      { timeout: 15000 },
    )
    .toBe(2);
  const sibling = (await sessions()).find(
    (s) => s.id !== initial.id && s.status === "connected",
  );
  assert(sibling);
  await button(view, "집중 보기").first().click();
  await expect(view.locator(".remote-pane:visible")).toHaveCount(1);
  await button(view, "분할 복원").click();
  await expect(view.locator(".remote-pane:visible")).toHaveCount(2);
  const originalPane = view.locator(".remote-pane").first();
  if (await button(originalPane, "조작하기").count())
    await button(originalPane, "조작하기").click();
  await expect(originalPane).toHaveClass(/controlled/);
  await call(hp, "session.close", { id: sibling.id });
  await expect(view.locator(".workspace-bar .pill")).toHaveText("1 / 2 연결");
  await layout(view);
  await button(view, "끊긴 연결 복구 · 1").click();
  await expect(view.locator(".workspace-bar .pill")).toHaveText("2 / 2 연결", {
    timeout: 15000,
  });
  await expect(
    view.getByRole("button", { name: /끊긴 연결 복구|연결 복구 중/ }),
  ).toHaveCount(0);
  const restored = await sessions();
  assert.equal(
    restored.find((s) => s.id === initial.id)?.generation,
    initial.generation,
  );
  assert.notEqual(
    restored.find((s) => s.id === sibling.id)?.generation,
    sibling.generation,
  );
  await expect(originalPane).toHaveClass(/controlled/);
  await expect(originalPane.locator(".xterm-rows")).toContainText(
    initial.identity,
  );
  await button(view, "패널 종료").last().click();
  await button(view, "종료 확인").click();
  await expect(view.locator(".remote-pane")).toHaveCount(1);
  console.log(
    "PASS Orbit navigation, search, focus and disconnected-only recovery with intact live PTY and control",
  );
  await button(view, "호스트").click();
  await view
    .locator(".workspace-template-open")
    .filter({ hasText: "Lab SSH" })
    .click();
  const sshOutput = view.locator(".remote-screen .xterm-rows");
  await expect(sshOutput).toContainText("테스트 서버에 연결되었습니다.", {
    timeout: 15000,
  });
  const sshTab = (await call(hp, "bootstrap")).document.workspaces.find(
    (t) => t.name === "Lab SSH",
  );
  assert(sshTab);
  const sshState = async () =>
    (await sessions()).find((s) => s.id === sshTab.root.id);
  const originalSSH = await sshState();
  assert.equal(originalSSH.status, "connected");
  await call(hp, "session.close", { id: sshTab.root.id });
  await button(view, "끊긴 연결 복구 · 1").click();
  await expect(sshOutput).toContainText("테스트 서버에 연결되었습니다.", {
    timeout: 15000,
  });
  const newSSH = await sshState();
  assert.equal(newSSH.status, "connected");
  assert.notEqual(newSSH.generation, originalSSH.generation);
  await button(view, "패널 종료").click();
  await button(view, "종료 확인").click();
  await expect(view.locator(".remote-screen .xterm-rows")).toContainText(
    initial.identity,
  );
  await w.restore();
  await expect(view.locator(".remote-screen .xterm-rows")).toContainText(
    initial.identity,
  );
  console.log(
    "PASS saved SSH reconnect and template launch with the first terminal intact",
  );
  await button(view, "파일").click();
  const folder = path.join(host.station.dir, "home", "문서");
  await fs.mkdir(folder);
  for (let n = 0; n < 10; n++)
    await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        fs.writeFile(
          path.join(folder, "테스트-" + (50 * n + i) + ".txt"),
          "fixture",
        ),
      ),
    );
  const name = "긴이름" + "a".repeat(72) + ".txt";
  await fs.writeFile(path.join(folder, name), "fixture");
  await button(view, "연결").first().click();
  const field = view.getByLabel("파일 경로 1");
  await field.fill(folder);
  const started = Date.now();
  await field.press("Enter");
  const entry = view.getByLabel(name, { exact: true });
  await entry.check();
  await expect(view.locator(".remote-entries .remote-line")).toHaveCount(501);
  console.log("PASS 501 file entries and selection ms", Date.now() - started);
  await layout(view);
  const missing = path.join(folder, "missing");
  await field.fill(missing);
  await field.press("Enter");
  await view.locator(".remote-alert").waitFor();
  await expect(button(view, "삭제").first()).toBeDisabled();
  await expect(field).toHaveValue(missing);
  await field.press("Escape");
  await expect(field).toHaveValue(folder);
  await button(view, "닫기").click();
  await expect(entry).toBeChecked();
  await view.getByLabel("파일 위치 1").selectOption({ label: "Lab SSH" });
  await expect(view.locator(".remote-entries")).toHaveCount(0);
  assert.equal(await fs.readFile(path.join(folder, name), "utf8"), "fixture");
  await expect(button(view, "전송 →")).toBeDisabled();
  console.log(
    "PASS missing path, Esc restore, endpoint change clears stale selection and file untouched",
  );
  await w.share();
  await w.pair(await h.share());
  await h.confirm();
  // The approval reaches the other peer on its next pairing poll.
  await expect
    .poll(async () => (await call(up, "share.state")).peers.length)
    .toBe(1);
  await button(view, "쪽지").click();
  await view.getByLabel("받는 친구").selectOption({ label: "Lab peer" });
  const draft = view.getByLabel("쪽지 내용");
  await draft.fill("시험 회신");
  for (let i = 0; i < 5; i++) {
    await button(view, "알림함").click();
    await layout(view);
    await button(view, "쪽지").click();
    await expect(draft).toHaveValue("시험 회신");
  }
  await button(hp, "원격 접속").click();
  await button(hp, "연결 끊기").first().click();
  await expect(hp.locator(".remote-launch.live")).toHaveCount(0);
  await button(view, "다시 연결").click();
  await expect(draft).toHaveValue("시험 회신", { timeout: 18000 });
  await expect(button(view, "쪽지 보내기")).toBeEnabled();
  assert.equal(
    (await call(up, "share.state")).transfers.filter(
      (t) => t.direction === "incoming",
    ).length,
    0,
  );
  const attachment = view.getByLabel("첨부할 원격지 파일의 절대 경로");
  await attachment.fill(path.join(folder, "missing.txt"));
  await button(view, "쪽지 보내기").click();
  await expect(view.locator(".note-receipt")).toContainText("실패");
  await draft.fill("별도 초안");
  await expect(button(view, "초안 복원")).toBeDisabled();
  await draft.clear();
  await button(view, "초안 복원").click();
  await expect(draft).toHaveValue("시험 회신");
  await attachment.clear();
  await button(view, "쪽지 보내기").click();
  await w.checkNote();
  await expect(view.locator(".note-receipt")).toContainText("전달했습니다");
  await expect(draft).toHaveValue("");
  await expect
    .poll(async () => (await call(up, "share.state")).messages.length)
    .toBe(1);
  await resize(user, view, 1360, 860);
  await layout(view);
  await w.closeWithButton();
  await expect(hp.locator(".remote-launch.live")).toHaveCount(0);
  assert((await h.state()).devices.some((d) => d.id === request));
  assert.deepEqual(errors, []);
  for (const a of apps) assert(!(await a.commands.visible()));
  console.log(
    "PASS note draft across page changes and reconnect, no auto-send, exact single receipt, LIVE released",
  );
}
try {
  await main();
} finally {
  const done = await Promise.allSettled(apps.reverse().map((a) => a.close()));
  for (const result of done)
    if (result.status === "rejected") throw result.reason;
  if (audit) assert((await audit()).passed);
}
