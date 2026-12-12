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
