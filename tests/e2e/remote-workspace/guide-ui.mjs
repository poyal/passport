import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import path from "node:path";

// Real guide, disposable group identities, no system clipboard writes.
export async function checkAdmin(link, original, dir) {
  const url = new URL(link);
  assert(url.protocol === "http:" && url.hostname === "127.0.0.1");
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir },
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 968 },
    });
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === url.origin
        ? route.continue()
        : route.abort(),
    );
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.copied = text;
          },
        },
      });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.name));
    await page.goto(link).catch(() => {
      throw Error("Local guide unavailable");
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    await expect(page.locator("#registered")).toHaveText("3");
    await expect(page.locator("#online")).toHaveText("2");
    await expect(page.locator("#waiting")).toHaveText("1");
    assert(!page.url().includes("#"));
    assert(
      await page.evaluate(() => {
        const ids = Array.from(
          document.querySelectorAll("[id]"),
          (el) => el.id,
        );
        return ids.length === new Set(ids).size;
      }),
    );
    assert(!(await page.locator("body").innerText()).includes(original));
    if (process.env.PASSPORT_GUIDE_CAPTURE)
      await page.screenshot({
        path: path.join(process.env.PASSPORT_GUIDE_CAPTURE, "admin.png"),
      });
    await checkLiveLog(page);
    await page.locator("#devicesFilter").selectOption("pending");
    await expect(page.locator("#deviceList .item")).toHaveCount(1);
    await page.locator("#devicesFilter").selectOption("all");
    await button("키 보기").click();
    await button("키 복사").click();
    assert((await page.evaluate(() => window.copied)) === original);
    await button("닫기").click();
    await expect
      .poll(async () => (await page.locator("#value").inputValue()) === "")
      .toBe(true);
    await button("재발급").click();
    await button("취소").click();
    await button("재발급").click();
    await button("새 키 발급").click();
    await expect(page.getByText("새 등록키가 발급되었습니다")).toBeVisible();
    const key = await page.locator("#value").inputValue();
    assert(key.startsWith("passport1.") && key !== original);
    await button("닫기").click();
    await expect(page.locator("#waiting")).toHaveText("0");
    await page.locator("#eventsFilter").selectOption("key");
    await expect(page.locator("#events")).toContainText("등록키 재발급");
    await expect(page.locator("#events")).toContainText("등록키 조회");
    await page.setViewportSize({ width: 375, height: 820 });
    await button("새로고침").click();
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    if (process.env.PASSPORT_GUIDE_CAPTURE)
      await page.screenshot({
        path: path.join(process.env.PASSPORT_GUIDE_CAPTURE, "narrow.png"),
        fullPage: true,
      });
    assert.equal(errors.length, 0);
    console.log(
      "PASS local admin counts, filters, reveal, isolated copy, cancel, rotate and narrow viewport",
    );
    return key;
  } finally {
    await browser.close();
  }
}

async function checkLiveLog(page) {
  const byId = (id) => page.locator("#" + id);
  await byId("logs").click();
  await expect(byId("feed")).toHaveText("실시간");
  const result = await logBenchmark(page);
  assert.equal(result.count, 500);
  assert.equal(result.unchanged, 500);
  assert.equal(result.retained, 460);
  assert(result.drift !== null && result.drift <= 1);
  console.log(
    "PASS log window, no idle rebuild, scroll anchor",
    JSON.stringify(result),
  );
  await byId("pause").click();
  await expect(byId("feed")).toHaveText("일시정지");
  const count = await page.locator("#logList .logRow").count();
  await byId("logs").click();
  await expect(byId("feed")).toHaveText("일시정지");
  await byId("query").fill("no-such-entry-987");
  await expect(byId("logCount")).toHaveText("0건 표시");
  await byId("query").clear();
  await expect(page.locator("#logList .logRow")).toHaveCount(count);
  await byId("pause").click();
  await expect(byId("feed")).toHaveText("실시간");
  await byId("category").selectOption("device");
  for (const scheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [320, 375, 760, 821, 921, 1280]) {
      await page.setViewportSize({ width, height: 840 });
      for (const tab of ["overview", "logs"]) {
        await byId(tab).click();
        const report = await page.evaluate(() => {
          const doc = document.documentElement;
          return {
            scheme: getComputedStyle(doc).colorScheme,
            overflow: doc.scrollWidth - innerWidth,
            broken: [
              ...document.querySelectorAll(
                "button,select,.accountBar,.heading,.panel,.logRow,.item,.metrics,.endpoint,.actions",
              ),
            ]
              .filter(
                (el) =>
                  el.clientWidth &&
                  (el.scrollWidth > el.clientWidth + 1 ||
                    (el.matches("button,select") && el.offsetHeight < 30)),
              )
              .map((el) => el.id || el.className),
          };
        });
        assert.equal(report.scheme, scheme);
        assert.equal(report.overflow, 0);
        assert.deepEqual(
          report.broken,
          [],
          scheme +
            " " +
            width +
            " " +
            tab +
            " " +
            JSON.stringify(report.broken),
        );
      }
    }
  }
  await byId("overview").click();
  await page.setViewportSize({ width: 1280, height: 968 });
  await byId("provision").click();
  await byId("permitIssue").click();
  await byId("permitCopy").waitFor();
  await page.keyboard.press("Escape");
  await expect
    .poll(() =>
      byId("permit")
        .inputValue()
        .then((v) => !v),
    )
    .toBe(true);
  await byId("add").click();
  await byId("accountName").fill("테스트 두 번째 계정");
  await byId("accountSave").click();
  await expect(byId("registered")).toHaveText("0");
  await byId("logs").click();
  await expect(byId("feed")).toHaveText("실시간");
  await expect(byId("logList")).not.toContainText("기기 등록");
  await expect(byId("category")).toHaveValue("all");
  await byId("account").selectOption({ index: 0 });
  await expect(byId("registered")).toHaveText("3");
  await byId("overview").click();
  console.log(
    "PASS live pause, search, account switch, permit cleared, 2 themes x 6 widths x 2 views",
  );
}

// Synthetic records in an isolated browser. Measure rendering, not network transport.
async function logBenchmark(page) {
  return page.evaluate(() => {
    const list = document.getElementById("logList");
    const start = Date.now();
    const event = (n) => ({
      at: start + n,
      kind: n % 2 ? "device.online" : "link.connected",
      name: "작업 기기 " + n,
      id: "0123456789ab",
    });
    const previous = state.activity;
    try {
      state.activity = Array.from({ length: 500 }, (_, i) => event(500 - i));
      logRows();
      const count = list.children.length;
      const row = list.children[120];
      list.scrollTop = row.offsetTop - list.firstElementChild.offsetTop;
      const before = row.getBoundingClientRect().top;
      const durations = [];
      const existing = new Set(list.children);
      const idle = performance.now();
      for (let k = 0; k < 20; k++) {
        logRows();
        void list.offsetHeight;
      }
      const idleMs = performance.now() - idle;
      const unchanged = [...list.children].filter((x) =>
        existing.has(x),
      ).length;
      for (let k = 0; k < 40; k++) {
        state.activity = [event(501 + k), ...state.activity.slice(0, 499)];
        const t = performance.now();
        logRows();
        void list.offsetHeight;
        durations.push(performance.now() - t);
      }
      const retained = [...list.children].filter((x) => existing.has(x)).length;
      const drift = row.isConnected
        ? Math.abs(before - row.getBoundingClientRect().top)
        : null;
      durations.sort((a, b) => a - b);
      return {
        count,
        unchanged,
        retained,
        drift,
        idleMs: Math.round(idleMs),
        p50: +durations[19].toFixed(1),
        p95: +durations[37].toFixed(1),
      };
    } finally {
      state.activity = previous;
      list.scrollTop = 0;
      logRows();
    }
  });
}
