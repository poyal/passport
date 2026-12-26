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
// Drag across the glyphs as painted, without relying on xterm's mouse math.
// Copy into a synthetic clipboard so the user's clipboard stays untouched.
async function selectText(page, text, reverse = false) {
  const terminal = page.locator(".remote-screen .xterm");
  await expect(terminal.locator(".xterm-rows")).toContainText(text);
  const box = await terminal.evaluate(async (el, text) => {
    await document.fonts.ready;
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    const row = Array.from(el.querySelectorAll(".xterm-rows > div")).find((r) =>
      r.textContent.includes(text),
    );
    const nodes = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    const start = row.textContent.indexOf(text),
      end = start + text.length;
    let i = 0;
    const range = document.createRange();
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      const next = i + node.length;
      if (i <= start && start < next) range.setStart(node, start - i);
      if (i < end && end <= next) {
        range.setEnd(node, end - i);
        break;
      }
      i = next;
    }
    const rect = range.getBoundingClientRect();
    const screen = el.querySelector(".xterm-screen");
    const rows = el.querySelector(".xterm-rows");
    return {
      x1: rect.left + 0.75,
      x2: rect.right - 0.75,
      y: rect.top + rect.height / 2,
      zoom: getComputedStyle(el).zoom,
      font: parseFloat(getComputedStyle(rows).fontSize),
      width: screen.offsetWidth,
      height: screen.offsetHeight,
      rows: rows.childElementCount,
    };
  }, text);
  const from = reverse ? box.x2 : box.x1,
    to = reverse ? box.x1 : box.x2;
  await page.mouse.move(from, box.y);
  await page.mouse.down();
  await page.mouse.move(to, box.y, { steps: 6 });
  await page.mouse.up();
  const selected = await terminal.evaluate((el) => {
    const data = new DataTransfer();
    el.dispatchEvent(
      new ClipboardEvent("copy", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
    return data.getData("text/plain");
  });
  console.log(
    "Orbit drag",
    box.zoom,
    "zoom",
    box.font,
    "px",
    box.width,
    box.height,
    "selected",
    selected.length,
    "expected",
    text.length,
  );
  assert.equal(selected, text);
  return box;
}
async function layout(p) {
  const overflow = await p.evaluate(() =>
    [
      ...document.querySelectorAll(
        ".remote-menu,.remote-line,.remote-view .workspace-sidebar,.workspace-actions,.remote-view .pane-header,.remote-tools,.orbit-files .files-toolbar,.orbit-file-actions,.remote-page,.remote-heading,.remote-alert,.device-list,.remote-menu label,.remote-menu .guide-edit,.orbit-files .file-panel-header",
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.className || el.tagName),
  );
  assert.deepEqual(overflow, []);
}
async function linkHeading(view, compact) {
  const status = view.locator(".orbit-status");
  await expect(status).toHaveAttribute(
    "data-tooltip",
    /직결.*↔.*\d (?:[KMGTP]i)?B\b/,
  );
  const usage = status.locator(".orbit-device-usage");
  await expect(usage).toHaveText(/^CPU \d{1,3}% · 메모리 \d{1,3}%$/, {
    timeout: 10000,
  });
  if (compact) await expect(usage).toBeHidden();
  else await expect(usage).toBeVisible();
  await expect(status).toHaveAttribute(
    "data-tooltip",
    /원격 기기 CPU .*메모리/,
  );
  expect(
    await status.evaluate(
      (el) => el.getAttribute("aria-label") === el.dataset.tooltip,
    ),
  ).toBe(true);
  await expect
    .poll(() =>
      status.evaluate((el) => ({
        clipped: el.scrollWidth > el.clientWidth + 1,
        compact: !el.innerText.includes("↔"),
        connected: el.innerText.includes("직결"),
      })),
    )
    .toEqual({ clipped: false, compact, connected: true });
}
async function wheelInMargin(view, side, delta) {
  const point = await view.locator(".remote-screen").evaluate((el, side) => {
    const rect = el.getBoundingClientRect();
    const grid = el.querySelector(".xterm").getBoundingClientRect();
    const x = side === "right" ? (grid.right + rect.right) / 2 : rect.left + 48;
    const y = side === "top" ? (grid.top + rect.top) / 2 : rect.top + 100;
    return { x, y, blank: document.elementFromPoint(x, y) === el };
  }, side);
  assert(point.blank, "Expected an empty " + side + " margin");
  await view.mouse.move(point.x, point.y);
  await view.mouse.wheel(0, delta);
}
async function fitModes(user, view, original, hostGrid, dragSample) {
  const screen = view.locator(".remote-screen");
  const geometry = () =>
    screen.evaluate((el) => {
      const rows = el.querySelector(".xterm-rows");
      return {
        font: parseFloat(getComputedStyle(rows).fontSize),
        horizontal: el.scrollWidth > el.clientWidth,
        vertical: el.scrollHeight > el.clientHeight,
      };
    });
  await button(view, "외형").click();
  const modes = view.getByRole("combobox", { name: "화면 맞춤" });
  await expect(modes).toHaveValue("both");
  await resize(user, view, 2120, 630);
  await expect
    .poll(geometry)
    .toMatchObject({ horizontal: false, vertical: false });
  const short = await geometry();
  await modes.selectOption("width");
  await expect
    .poll(geometry)
    .toMatchObject({ horizontal: false, vertical: true });
  assert((await geometry()).font > short.font);
  await resize(user, view, 1170, 1360);
  await modes.selectOption("height");
  await expect
    .poll(geometry)
    .toMatchObject({ horizontal: true, vertical: false });
  const tall = await geometry();
  assert(tall.font > 14 && tall.font < 36);
  await view.keyboard.press("ControlOrMeta+Equal");
  await expect(modes).toHaveValue("manual");
  const manual = Math.floor(tall.font) + 1;
  await expect.poll(geometry).toMatchObject({ font: manual });
  await resize(user, view, 1800, 1040);
  await expect.poll(geometry).toMatchObject({ font: manual });
  await view.keyboard.press("ControlOrMeta+0");
  await expect.poll(geometry).toMatchObject({ font: 14 });
  await modes.selectOption("both");
  await button(view, "도구 패널 닫기").click();
  await expect
    .poll(geometry)
    .toMatchObject({ horizontal: false, vertical: false });
  await selectText(view, dragSample);
  assert.deepEqual(await hostGrid(), original);
  console.log(
    "PASS auto fit on both axes, width, height and manual zoom without resizing the host",
  );
}
async function backgroundTabFonts(view, host) {
  const tabs = (page) => page.locator(".workspace-sidebar .workspace-select");
  const pane = view.locator(".remote-pane.controlled");
  await expect(pane).toHaveCount(1);
  const id = await pane.getAttribute("data-pane");
  const source = host.locator(`.terminal-pane[data-pane-id="${id}"]`);
  const grid = () =>
    source
      .locator(".xterm-rows")
      .evaluate((el) => [
        el.childElementCount,
        el.offsetWidth,
        el.offsetHeight,
      ]);
  const rows = view.locator(".remote-screen .xterm-rows");
  await expect(tabs(host).first()).toHaveAttribute("aria-current", "page");
  await expect(source).toBeHidden();
  const before = await grid();
  assert(before[1] > 0 && before[2] > 0);
  const fitted = await rows.evaluate((el) => getComputedStyle(el).fontSize);
  await tabs(host).last().click();
  await expect(source).toBeVisible();
  assert.deepEqual(await grid(), before);
  await expect(rows).toHaveCSS("font-size", fitted);

  await button(view, "외형").click();
  const mode = view.getByRole("combobox", { name: "화면 맞춤" });
  await mode.selectOption("original");
  const input = source.locator(".xterm-helper-textarea");
  await input.press("ControlOrMeta+Minus");
  await input.press("ControlOrMeta+Minus");
  await expect(source.locator(".xterm-rows")).toHaveCSS("font-size", "12px");
  for (const [index, size] of [
    [1, 12],
    [0, 14],
    [1, 12],
  ]) {
    await tabs(view).nth(index).click();
    await expect(rows).toHaveCSS("font-size", size + "px");
    await expect(view.getByRole("slider", { name: "글자 크기" })).toHaveValue(
      String(size),
    );
  }
  await tabs(host).first().click();
  await expect(rows).toHaveCSS("font-size", "12px");
  await mode.selectOption("both");
  await button(view, "도구 패널 닫기").click();
  console.log(
    "PASS background grid, live host zoom and independent Orbit tab fonts",
  );
}
async function expandedHistory(user, view, hostPage, key) {
  const screen = view.locator(".remote-screen");
  const rows = screen.locator(".xterm-rows > div");
  const original = await rows.count();
  const inspect = () =>
    rows.evaluateAll((lines) => {
      const el = lines[0].closest(".remote-screen");
      const records = lines.map((r) => r.textContent.trimEnd());
      const numbered = records.filter((s) => s.startsWith("Orbit-"));
      const ids = numbered.map((s) => Number(s.slice(6, 9)));
      return {
        count: lines.length,
        first: ids[0],
        last: ids.at(-1),
        intact:
          numbered.length > 0 &&
          numbered.every(
            (s, i) =>
              s === "Orbit-" + String(ids[0] + i).padStart(3, "0") + " 한글",
          ),
        tail: records.at(-1),
        height: lines[0].getBoundingClientRect().height,
        font: parseFloat(getComputedStyle(lines[0]).fontSize),
        overflow:
          el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth,
      };
    });
  const full = async () => {
    await expect.poll(inspect).toMatchObject({
      intact: true,
      last: 220,
      tail: "STATUS READY",
      overflow: false,
    });
    await expect.poll(() => rows.count()).toBeGreaterThan(original + 5);
    const state = await inspect();
    assert.equal(state.first, 224 - state.count);
    return state;
  };
  await key("h");
  const tall = await full();
  await checkPreedit(screen, view);
  // Below 1200px the toolbox overlays the pane. Use a docked toolbox to
  // exercise a real grid refit while the reader is away from the live end.
  await resize(user, view, 1240, 1360);
  await expect
    .poll(async () => (await inspect()).font)
    .toBeGreaterThan(tall.font);
  const docked = await full();
  await wheelInMargin(view, "top", -600);
  await expect
    .poll(async () => (await inspect()).first)
    .toBeLessThan(docked.first - 5);
  const readingFirst = (await inspect()).first;
  await button(view, "외형").click();
  await expect
    .poll(async () => (await inspect()).count)
    .toBeGreaterThan(docked.count);
  await expect
    .poll(inspect)
    .toMatchObject({ first: readingFirst, intact: true });
  await button(view, "도구 패널 닫기").click();
  await expect.poll(inspect).toMatchObject({
    first: readingFirst,
    intact: true,
    count: docked.count,
    font: docked.font,
  });
  await wheelInMargin(view, "top", 8000);
  await expect(screen).toContainText("STATUS READY");
  await resize(user, view, 940, 1040);
  await expect.poll(async () => (await inspect()).font).toBe(tall.font);
  await full();
  const text = (n) => "Orbit-" + String(n).padStart(3, "0");
  await selectText(view, text(tall.first + 1));
  // Drag from the extra history to a host row in a single native selection.
  const boundary = tall.count - original;
  const above = await rows.nth(boundary - 1).boundingBox();
  const below = await rows.nth(boundary).boundingBox();
  assert(above && below);
  await view.mouse.move(above.x + 1, above.y + above.height / 2);
  await view.mouse.down();
  await view.mouse.move(below.x + below.width - 2, below.y + below.height / 2, {
    steps: 6,
  });
  await view.mouse.up();
  const copy = await screen.locator(".xterm").evaluate((el) => {
    const data = new DataTransfer();
    el.dispatchEvent(
      new ClipboardEvent("copy", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
    return data.getData("text/plain").replaceAll("\r\n", "\n");
  });
  assert.equal(
    copy,
    text(223 - original) + " 한글\n" + text(224 - original) + " 한글",
  );
  await screen.locator(".xterm-screen").hover();
  await view.mouse.wheel(0, -150);
  await expect
    .poll(async () => (await inspect()).first)
    .toBeLessThan(tall.first);
  assert((await inspect()).intact);
  await view.mouse.wheel(0, 1000);
  await full();
  await view.keyboard.press("ControlOrMeta+Shift+f");
  const field = view.getByLabel("터미널 출력 검색");
  await field.fill("Orbit-005");
  await expect(screen).toContainText("Orbit-005");
  await field.press("Escape");
  await screen.locator(".xterm-screen").hover();
  const track = screen.locator(".scrollbar.vertical");
  const thumb = await track.locator(".slider").boundingBox();
  const bounds = await track.boundingBox();
  assert(thumb && bounds);
  const x = thumb.x + thumb.width / 2;
  await view.mouse.move(x, thumb.y + thumb.height / 2);
  await view.mouse.down();
  await view.mouse.move(x, bounds.y + bounds.height - 1, { steps: 8 });
  await view.mouse.up();
  await full();
  await key("a");
  await expect(screen).toContainText("ONLY ALTERNATE");
  await expect(screen).not.toContainText("Orbit-");
  await expect(rows).toHaveCount(original);
  await key("n");
  await full();
  await key("m");
  await expect(rows).toHaveCount(original);
  await key("u");
  await full();
  await view.keyboard.press("ControlOrMeta+Minus");
  await expect.poll(async () => (await inspect()).font).toBeLessThan(tall.font);
  const smaller = await full();
  assert(smaller.count >= tall.count);
  await view.keyboard.press("ControlOrMeta+Equal");
  await expect
    .poll(async () => (await inspect()).font)
    .toBeGreaterThan(smaller.font);
  await button(view, "외형").click();
  const modes = view.getByRole("combobox", { name: "화면 맞춤" });
  await modes.selectOption("height");
  await expect.poll(async () => (await inspect()).overflow).toBe(true);
  await modes.selectOption("width");
  await modes.selectOption("both");
  await button(view, "도구 패널 닫기").click();
  await full();
  if (!(await button(hostPage, "연결 끊기").first().isVisible()))
    await button(hostPage, "원격 접속").click();
  await button(hostPage, "연결 끊기").first().click();
  await button(view, "다시 연결").click();
  await expect(screen).toContainText("Orbit-220", { timeout: 16000 });
  await full();
  await expect(view.locator(".remote-pane.controlled")).toHaveCount(1);
  await key("r");
  await screen.locator(".xterm-screen").hover();
  await view.mouse.wheel(0, -180);
  await expect
    .poll(async () => (await inspect()).first)
    .toBeLessThan(tall.first);
  const reading = await inspect();
  await expect(hostPage.locator(".xterm-rows").last()).toContainText(
    "Orbit-221",
  );
  // Allow the live frame to reach the reader before moving the wheel again.
  await view.waitForTimeout(250);
  assert.deepEqual(await inspect(), reading);
  await view.mouse.wheel(0, 1000);
  await expect(screen).toContainText("Orbit-221");
  await expect.poll(inspect).toMatchObject({ intact: true, last: 221 });
  assert(reading.intact);
  await key("z");
  await expect(screen).toContainText("CLEARED");
  await expect(screen).not.toContainText("Orbit-");
  await expect(rows).toHaveCount(original);
  console.log(
    "PASS continuous agent history, copy, wheel, search, alternate screen, zoom and reconnect",
    original,
    tall.count,
  );
}
async function agentAlignment(user, view, sample, hostPage) {
  const screen = view.locator(".remote-screen");
  const title = view.locator(".remote-pane .pane-title strong");
  const key = (value) => screen.locator("textarea").press(value);
  const position = () =>
    screen.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const grid = el.querySelector(".xterm").getBoundingClientRect();
      const top = grid.top - rect.top;
      const bottom = rect.bottom - grid.bottom;
      return {
        top: top < 10 && top >= 0,
        bottom: bottom < 10 && bottom >= 0,
        horizontal: el.scrollWidth > el.clientWidth,
        vertical: el.scrollHeight > el.clientHeight,
      };
    });
  const aligned = (bottom) =>
    expect.poll(position).toEqual({
      top: !bottom,
      bottom,
      horizontal: false,
      vertical: false,
    });
  await resize(user, view, 940, 1040);
  await aligned(false);
  await key("c");
  await expect(title).toHaveText("Claude Code");
  await aligned(false);
  await key("f");
  await expect(screen).toContainText("하단 입력");
  await aligned(true);
  await selectText(view, "하단 입력");
  await key("t");
  await expect(screen).not.toContainText("STATUS READY");
  await aligned(false);
  await key("f");
  await aligned(true);
  await key("x");
  await expect(title).toHaveText("로컬");
  // Identical last rows must not move a regular shell. Next, verify the
  // reverse order: the first frame is ready before the agent is identified.
  await aligned(false);
  await key("d");
  await expect(title).toHaveText("Codex");
  await aligned(true);
  await button(view, "외형").click();
  await button(view, "도구 패널 닫기").click();
  await aligned(true);
  await wheelInMargin(view, "top", -1000000);
  await expect(screen).toContainText("ORBIT-HISTORY-0000");
  await wheelInMargin(view, "top", 1000000);
  await expect(screen).toContainText("STATUS READY");
  await selectText(view, sample, true);
  await resize(user, view, 880, 580);
  await aligned(true);
  await checkPreedit(screen, view);
  await aligned(true);
  await button(view, "외형").click();
  const modes = view.getByRole("combobox", { name: "화면 맞춤" });
  await resize(user, view, 2120, 630);
  await modes.selectOption("width");
  await expect.poll(position).toMatchObject({ top: true, vertical: true });
  await selectText(view, sample);
  await modes.selectOption("both");
  await button(view, "도구 패널 닫기").click();
  await expect.poll(position).toMatchObject({ bottom: true, vertical: false });
  await wheelInMargin(view, "right", -1000000);
  await expect(screen).toContainText("ORBIT-HISTORY-0000");
  await wheelInMargin(view, "right", 1000000);
  await expect(screen).toContainText("STATUS READY");
  await resize(user, view, 940, 1040);
  await aligned(true);
  await expandedHistory(user, view, hostPage, key);
  await key("x");
  await expect(title).toHaveText("로컬");
  await aligned(false);
  console.log(
    "PASS agent footer, selection, Korean preedit, shrink, overflow and shell return",
  );
}
async function checkPreedit(screen, view) {
  await screen.locator("textarea").focus();
  await expect(screen.locator(".xterm-cursor")).toBeVisible();
  const cdp = await view.context().newCDPSession(view);
  try {
    await cdp.send("Input.imeSetComposition", {
      text: "한",
      selectionStart: 1,
      selectionEnd: 1,
    });
    const composing = screen.locator(".composition-view.active");
    await expect(composing).toHaveText("한");
    await expect
      .poll(async () => {
        const ime = await composing.boundingBox();
        const current = await screen.locator(".xterm-cursor").boundingBox();
        if (!ime || !current) return Infinity;
        return Math.max(
          Math.abs(ime.x - current.x),
          Math.abs(ime.y - current.y),
        );
      })
      .toBeLessThan(2);
    await cdp.send("Input.insertText", { text: "한" });
    await expect(composing).toHaveCount(0);
  } finally {
    await cdp.detach();
  }
}
// Only replace the native write in this disposable Electron process. The
// button, preload, IPC permission checks and invitation are the product paths.
async function copyInvite({ app, page }) {
  await app.evaluate(({ clipboard }) => {
    const original = clipboard.writeText;
    globalThis.inviteClipboard = {
      fail: true,
      restore: () => {
        clipboard.writeText = original;
      },
    };
    const write = (text) => {
      if (globalThis.inviteClipboard.fail) throw Error("Clipboard unavailable");
      globalThis.inviteClipboard.text = text;
    };
    clipboard.writeText = write;
    if (clipboard.writeText !== write) throw Error("No isolated clipboard");
  });
  try {
    await button(page, "연결키 발급").click();
    const field = page.getByLabel("일회용 연결키");
    await field.waitFor();
    await button(page, "연결키 복사").click();
    await expect(page.locator(".account-panel [role=alert]")).toContainText(
      /Ctrl\+C|⌘C/,
    );
    assert(
      await field.evaluate(
        (input) =>
          document.activeElement === input &&
          input.selectionStart === 0 &&
          input.selectionEnd === input.value.length &&
          input.value.length > 0,
      ),
    );
    await app.evaluate(() => {
      globalThis.inviteClipboard.fail = false;
    });
    await button(page, "연결키 복사").click();
    await expect(page.locator(".account-panel [role=status]")).toHaveText(
      "연결키를 복사했습니다.",
    );
    const copied = await app.evaluate(() => globalThis.inviteClipboard.text);
    assert(
      copied && copied === (await field.inputValue()),
      "Invitation copy mismatch",
    );
    await button(page, "숨기기").click();
    await expect(field).toHaveCount(0);
    console.log(
      "PASS invitation copy via IPC, unavailable clipboard selection, retry and hide",
    );
    return copied;
  } finally {
    await app.evaluate(() => {
      globalThis.inviteClipboard.restore();
      delete globalThis.inviteClipboard;
    });
  }
}
async function holdHistory(view) {
  const screen = view.locator(".remote-screen");
  // A fast host may already have supplied every block by the time Playwright
  // attaches to the window. Subscribe before opening the pane again.
  await button(view, "시작").click();
  await expect(screen).toHaveCount(0);
  await view.evaluate(() => {
    const observer = new MutationObserver(() => {
      const pane = document.querySelector(".remote-screen");
      if (!pane?.querySelector(".xterm")) return;
      observer.disconnect();
      pane.dispatchEvent(new PointerEvent("pointerdown"));
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await view.locator(".workspace-select").first().click();
  await expect(screen).toContainText("작성 중");
}
async function searchDuringHistory(view) {
  const screen = view.locator(".remote-screen");
  const rows = screen.locator(".xterm-rows");
  const field = view.getByLabel("터미널 출력 검색");
  const count = view.locator(".search-count");
  const shortcut = "ControlOrMeta+Shift+f";
  const query = "ORBIT-HISTORY-2";
  // Reaching the initial tail's top should still reach the actual first
  // line once the rest arrives, without needing another wheel event.
  await holdHistory(view);
  await wheelInMargin(view, "top", -1000000);
  await expect(rows).toContainText("ORBIT-HISTORY-2");
  await expect(rows).not.toContainText("ORBIT-HISTORY-0000");
  await screen.dispatchEvent("pointercancel", { bubbles: true });
  await expect(rows).toContainText("ORBIT-HISTORY-0000", { timeout: 15000 });
  // Hold the insertion until the search has selected the first match in
  // the initial tail. The complete history contains rows 2000 through 2399.
  await holdHistory(view);
  await view.keyboard.press(shortcut);
  await field.fill(query);
  await expect(count).toHaveText(/^1\/[1-9]\d*$/);
  const matches = Number((await count.textContent()).split("/")[1]);
  assert(matches > 1 && matches < 400, "Initial tail matches " + matches);
  const first = 2400 - matches;
  const selected = "ORBIT-HISTORY-" + first;
  await expect(rows).toContainText(selected);
  await screen.dispatchEvent("pointercancel", { bubbles: true });
  await expect(count).toHaveText(first - 1999 + "/400", { timeout: 15000 });
  await expect(rows).toContainText(selected);
  await field.press("Enter");
  await expect(count).toHaveText(first - 1998 + "/400");
  await view.keyboard.press(shortcut);
  await expect(field).toHaveValue(query);
  await expect(field).toBeFocused();
  await expect(count).toHaveText(first - 1998 + "/400");
  await field.press("Escape");
  await view.keyboard.press(shortcut);
  await expect(field).toHaveValue("");
  await expect(count).toHaveText("0/0");
  await field.press("Escape");
  console.log(
    "PASS search selection, result index and shortcut during history load",
  );
}

// Exercise the same view at two depths. Every pane measures glyphs, so an
// expensive global CSS selector can compound across the entire split tree.
async function paneStartup(host, user, id) {
  const page = host.station.page;
  const panes = page.locator(".terminal-pane");
  const win = process.platform === "win32";
  await resize(host, page, 2120, 1360);
  await button(page, "새 로컬 터미널").click();
  await expect(panes).toHaveCount(1);
  const readyShells = new Map();
  for (const count of [2, 4, 8, 16]) {
    // Split from the end so the remaining locators keep their indices.
    const horizontal = count === 2 || count === 8;
    for (let i = count / 2 - 1; i >= 0; i--) {
      await button(panes.nth(i), "터미널 분할").click();
      await button(page, horizontal ? "좌우 분할" : "상하 분할").click();
      await button(page, "로컬 터미널 열기").click();
      await expect(panes).toHaveCount(count - i);
    }
    const connected = async () =>
      (await call(page, "bootstrap")).sessionStates.filter(
        (s) => s.status === "connected",
      );
    await expect
      .poll(async () => (await connected()).length, { timeout: 16000 })
      .toBe(count);
    const sessions = await connected();
    const marker = (i) => "P" + count + "-" + i + "-";
    const rows = (s) =>
      page.locator('.terminal-pane[data-pane-id="' + s.id + '"] .xterm-rows');
    // Wait for each new shell before subdividing it. ConPTY can clip the
    // previous PowerShell prompt when a long working directory is narrowed.
    // Check reused shells by their new output and remote input below.
    for (const s of sessions) {
      if (readyShells.has(s.id) && readyShells.get(s.id) === s.generation)
        continue;
      await expect(rows(s)).toContainText(win ? />\s*$/ : /[$%]\s*$/, {
        timeout: 12000,
      });
      readyShells.set(s.id, s.generation);
    }
    if (horizontal) continue;
    for (const [i, s] of sessions.entries()) {
      const data = win
        ? '[Console]::WriteLine(((1..800 | ForEach-Object { "' +
          marker(i) +
          '$_ 한글" }) -join "`r`n"));[Console]::WriteLine("작성 중")\r'
        : "printf '" +
          marker(i) +
          "%s 한글\\n' {1..800}; printf '작성 중\\n'\r";
      await call(page, "session.input", {
        id: s.id,
        sessionInstanceId: s.generation,
        data,
      });
    }
    for (const [i, s] of sessions.entries())
      await expect(rows(s)).toContainText(marker(i) + "800 한글", {
        timeout: 15000,
      });

    const start = Date.now();
    const [view] = await Promise.all([
      user.station.app.waitForEvent("window"),
      user.commands.open({ id, identity: "작성 중" }),
    ]);
    const opened = Date.now() - start;
    view.on("pageerror", (e) => errors.push(e.name));
    const controlled = view.locator(".remote-pane.controlled");
    await expect(controlled).toHaveCount(count, { timeout: 12000 });
    const ready = Date.now() - start;
    console.log("Orbit panes", { count, openedMs: opened, readyMs: ready });
    assert(ready < 12000, "All panes should accept input within 12 seconds");
    await resize(user, view, 2120, 1360);
    const pane = (s) => view.locator('.remote-pane[data-pane="' + s.id + '"]');
    const target = pane(sessions[Math.floor(count / 2)]);
    await button(target, "집중 보기").click();
    await expect(view.locator(".remote-pane:visible")).toHaveCount(1);
    await button(target, "분할 복원").click();
    await expect(view.locator(".remote-pane.controlled:visible")).toHaveCount(
      count,
    );
    for (const [i, s] of sessions.entries()) {
      const p = pane(s);
      // Send a distinct, harmless command through the actual remote keyboard.
      // Its result must arrive in this pane, even if backfill is still running.
      const reply = "입력확인" + i;
      await p.locator(".xterm-helper-textarea").focus();
      await view.keyboard.insertText(
        win ? "echo ('입력'+'확인" + i + "')" : "echo '입력''확인" + i + "'",
      );
      await view.keyboard.press("Enter");
      await expect(p.locator(".xterm-rows")).toContainText(reply);
      await button(p, "터미널 검색").click();
      const first = marker(i) + "1 한글";
      await p.getByLabel("터미널 출력 검색").fill(first);
      await expect(p.locator(".xterm-rows")).toContainText(first, {
        timeout: 12000,
      });
      await button(p, "검색 닫기").click();
    }
    await button(view, "외형").click();
    await view
      .getByRole("combobox", { name: "화면 맞춤" })
      .selectOption("original");
    const changed = sessions.at(-1);
    const input = page.locator(
      `[data-pane-id="${changed.id}"] .xterm-helper-textarea`,
    );
    await input.press("ControlOrMeta+Minus");
    const slider = view.getByRole("slider", { name: "글자 크기" });
    for (const s of [changed, ...sessions]) {
      const size = s === changed ? 13 : 14;
      await pane(s).locator(".xterm-helper-textarea").focus();
      await expect(pane(s).locator(".xterm-rows")).toHaveCSS(
        "font-size",
        size + "px",
      );
      await expect(slider).toHaveValue(String(size));
    }
    await input.press("ControlOrMeta+0");
    await expect(slider).toHaveValue("14");
    console.log("PASS independent original font sizes across", count, "panes");
    await user.commands.closeView();
    await expect.poll(() => host.commands.live()).toBe(0);
  }
  assert.deepEqual(errors, []);
  for (const a of apps) assert(!(await a.commands.visible()));
  console.log("PASS 4 and 16 live panes, focus, restore and first-row search");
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
  await button(hp, "원격 접속").click();
  const request = await w.join({
    name: "Office-" + "W".repeat(40),
    text: await copyInvite(host.station),
  });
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
  await button(hp, "내 기기").click();
  await expect(hp.locator('.device-item[data-presence="online"]')).toHaveCount(
    2,
  );
  await expect(hp.locator(".remote-menu details")).toHaveCount(0);
  await layout(hp);
  await button(hp, "서버 설정").click();
  await expect(url).toHaveValue(original);
  await button(hp, "전원 관리").click();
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
  if (process.argv.includes("--panes")) return paneStartup(host, user, id);
  await h.sshHost();
  await theme(user, "light");
  const selectionOnly = process.argv.includes("--selection");
  if (selectionOnly) await resize(host, hp, 1180, 810);
  const initial = await h.start({
    history: selectionOnly,
    agent: selectionOnly,
  });
  const created = user.station.app.waitForEvent("window");
  await w.open({ id, identity: initial.identity });
  const view = await created;
  view.on("pageerror", (e) => errors.push(e.name));
  if (selectionOnly) await searchDuringHistory(view);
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
  const dragSample = initial.identity.slice(12, 30);
  const small = await selectText(view, dragSample);
  await selectText(view, "bytes=", true);
  assert.equal(small.zoom, "1");
  if (selectionOnly) {
    assert(small.font < 14 && small.font >= 7);
    const rows = view.locator(".remote-screen .xterm-rows");
    const hostRows = hp.locator(".xterm-rows").last();
    const hostGrid = () =>
      hostRows.evaluate((el) => [
        el.childElementCount,
        el.offsetWidth,
        el.offsetHeight,
      ]);
    const original = await hostGrid();
    const history = async () => {
      await expect(rows).toContainText(initial.identity, { timeout: 20000 });
      await view.locator(".remote-screen .xterm-screen").hover();
      await view.mouse.wheel(0, -120);
      await expect(rows).toContainText("ORBIT-HISTORY-2399");
      const scroll = async (top) => {
        const track = view.locator(".remote-screen .scrollbar.vertical");
        const slider = await track.locator(".slider").boundingBox();
        const bounds = await track.boundingBox();
        assert(slider && bounds);
        const x = slider.x + slider.width / 2;
        await view.mouse.move(x, slider.y + slider.height / 2);
        await view.mouse.down();
        await view.mouse.move(
          x,
          top ? bounds.y + 1 : bounds.y + bounds.height - 1,
          { steps: 8 },
        );
        await view.mouse.up();
      };
      await scroll(true);
      await expect(rows).toContainText("ORBIT-HISTORY-0000");
      await selectText(view, "ORBIT-HISTORY-0002");
      await expect(hostRows).toContainText(initial.identity);
      assert.deepEqual(await hostGrid(), original);
      await scroll(false);
      await expect(rows).toContainText(initial.identity);
    };
    await linkHeading(view, true);
    await button(view, "입력 및 네트워크 진단").click();
    const toggle = view.getByRole("checkbox", {
      name: "원격 기기 CPU·메모리 표시",
    });
    await expect(toggle).toBeChecked();
    await expect(view.locator(".orbit-usage-option span")).toContainText("CPU");
    await toggle.uncheck();
    await expect(view.locator(".orbit-device-usage")).toHaveCount(0);
    await expect(view.locator(".orbit-status")).not.toHaveAttribute(
      "data-tooltip",
      /CPU/,
    );
    await toggle.check();
    await view.keyboard.press("Escape");
    await linkHeading(view, true);
    await history();
    await resize(user, view, 2120, 1360);
    await linkHeading(view, false);
    const full = await selectText(view, dragSample, true);
    assert(full.font > 14 && full.font <= 36);
    assert.equal(full.rows, small.rows);
    await fitModes(user, view, original, hostGrid, dragSample);
    await resize(user, view, 1040, 660);
    const medium = await selectText(view, dragSample);
    assert(medium.font > small.font && medium.font < full.font);
    await expect(view.locator(".remote-pane.controlled")).toHaveCount(1);
    await selectText(view, "작성 중");
    await button(hp, "원격 접속").click();
    await button(hp, "연결 끊기").first().click();
    await expect(hp.locator(".remote-launch.live")).toHaveCount(0);
    await button(view, "다시 연결").click();
    await history();
    assert.equal((await h.info()).hash, initial.hash);
    await agentAlignment(user, view, dragSample, hp);
    assert.deepEqual(await hostGrid(), original);
    assert.deepEqual(errors, []);
    console.log(
      "PASS exact bidirectional drag at three sizes, Korean selection, 2400 pre-connection rows before/after reconnect, host grid, viewport and input unchanged",
    );
    return;
  }
  const sidebar = view.locator(".workspace-sidebar");
  const sideActions = (page) =>
    page
      .locator(".workspace-sidebar .app-tab.fixed")
      .evaluateAll((items) =>
        items.map((item) => item.getAttribute("aria-label")),
      );
  assert.deepEqual(await sideActions(view), await sideActions(hp));
  await expect(sidebar.locator(".remote-window")).toHaveCount(0);
  await expect(sidebar.locator(".workspace-close")).toHaveCount(1);
  await expect(view.locator(".workspace-bar select")).toHaveCount(0);
  await expect(button(view, "새 탭")).toHaveCount(0);
  await button(view, "탭 설정").click();
  await view.getByLabel("작업 탭 이름").fill("조작 테스트");
  await button(view, "적용").click();
  await expect(button(sidebar, "조작 테스트")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    button(hp.locator(".workspace-sidebar"), "조작 테스트"),
  ).toBeVisible();
  await button(sidebar, "조작 테스트").click({ button: "right" });
  await view.getByRole("menuitem", { name: "탭 편집" }).click();
  await expect(view.getByLabel("작업 탭 이름")).toHaveValue("조작 테스트");
  await button(view.getByRole("dialog"), "취소").click();
  await button(view, "템플릿 저장").click();
  await view.getByLabel("템플릿 이름").fill("조작 테스트 배치");
  await button(view.getByRole("dialog"), "저장").click();
  await expect
    .poll(async () =>
      (await call(hp, "bootstrap")).document.workspaceTemplates.map(
        (t) => t.name,
      ),
    )
    .toContain("조작 테스트 배치");
  await button(sidebar, "조작 테스트 탭 닫기").click();
  await button(
    view.getByRole("dialog", { name: "작업 탭 닫기" }),
    "취소",
  ).click();
  console.log(
    "PASS shared sidebar, tab menu, editor, template save and close cancellation",
  );
  await button(view, "터미널 검색").click();
  await view.getByLabel("터미널 출력 검색").fill("작성 중");
  await expect(view.getByLabel("검색 결과", { exact: true })).toHaveText("1/1");
  // Move focus before the reply can arrive, even on a loopback connection.
  const controlled = view.locator(".remote-pane.controlled");
  await expect(controlled).toHaveCount(1);
  await h.reclaim();
  const resume = button(view, "입력 재개");
  await expect(resume).toBeEnabled();
  await resume.evaluate((button) => {
    button.click();
    document.querySelector('input[aria-label="터미널 출력 검색"]').focus();
  });
  await expect(controlled).toHaveCount(1);
  await expect(view.getByLabel("터미널 출력 검색")).toBeFocused();
  await button(view, "외형").click();
  const toolbox = view.locator(".toolbox");
  await expect(toolbox).toBeVisible();
  const fitMode = toolbox.getByRole("combobox", { name: "화면 맞춤" });
  await expect(fitMode).toHaveValue("both");
  const fontSlider = toolbox.getByRole("slider", { name: "글자 크기" });
  await fontSlider.press("End");
  await expect(fitMode).toHaveValue("manual");
  await fontSlider.press("ArrowLeft");
  await expect(fontSlider).toHaveValue("35");
  await expect(view.locator(".remote-screen .xterm")).toHaveCSS("zoom", "1");
  await expect(view.locator(".remote-screen .xterm-rows")).toHaveCSS(
    "font-size",
    "35px",
  );
  await toolbox.locator(".theme-item").nth(1).click();
  await expect(toolbox.locator(".theme-item").nth(1)).toHaveClass(/selected/);
  await view.keyboard.press("ControlOrMeta+0");
  await toolbox.locator(".theme-item").first().click();
  await fitMode.selectOption("both");
  await button(view, "도구 패널 닫기").click();
  await expect(controlled).toHaveCount(1);
  await h.reclaim();
  await expect(resume).toBeEnabled();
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
  await w.resume();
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
  // Exercise a multi-block paste without touching either system clipboard.
  const pasteImage = (broken) =>
    view
      .locator(".remote-screen .xterm-helper-textarea")
      .evaluate(async (el, broken) => {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 256;
        const ctx = canvas.getContext("2d");
        const pixels = ctx.createImageData(canvas.width, canvas.height);
        for (let i = 0; i < pixels.data.length; i += 65536)
          crypto.getRandomValues(pixels.data.subarray(i, i + 65536));
        ctx.putImageData(pixels, 0, 0);
        const blob = broken
          ? new Blob(["invalid"], { type: "image/png" })
          : await new Promise((done) => canvas.toBlob(done, "image/png"));
        const paste = (clipboardData) =>
          el.dispatchEvent(
            new ClipboardEvent("paste", {
              clipboardData,
              bubbles: true,
              cancelable: true,
            }),
          );
        const screenshot = new DataTransfer();
        screenshot.items.add(
          new File([blob], "example.png", { type: blob.type }),
        );
        screenshot.setData("text/plain", "ignored image caption");
        paste(screenshot);
        const following = new DataTransfer();
        following.setData("text/plain", " 이 이미지 설명");
        paste(following);
        return blob.size;
      }, broken);
  await pasteImage(true);
  const failed = view.getByRole("alert").filter({ hasText: "이미지가 손상" });
  await expect(failed).toBeVisible();
  await button(failed, "닫기").click();
  const imageSize = await pasteImage(false);
  assert(imageSize > 192 * 1024);
  const images = path.join(host.station.dir, "profile", "paste-images");
  await expect
    .poll(async () => (await fs.readdir(images).catch(() => [])).length)
    .toBe(1);
  const [filename] = await fs.readdir(images);
  assert.match(filename, /^[a-f0-9-]{36}\.png$/);
  const imagePath = path.join(images, filename);
  bytes.push(
    Buffer.from(
      "\x1b[200~'" + imagePath + "'\x1b[201~\x1b[200~ 이 이미지 설명\x1b[201~",
    ),
  );
  await expect
    .poll(async () => (await h.info()).hash, { timeout: 15000 })
    .toBe(createHash("sha256").update(Buffer.concat(bytes)).digest("hex"));
  if (process.platform === "win32")
    assert.match(
      await fs.readFile(imagePath + ":Zone.Identifier", "utf8"),
      /ZoneId=3/,
    );
  assert.deepEqual(
    await host.station.app.evaluate(
      ({ nativeImage }, file) => nativeImage.createFromPath(file).getSize(),
      imagePath,
    ),
    { width: 320, height: 256 },
  );
  console.log(
    "PASS invalid image discards pending text, protected PNG, host-local path, ordered text and no automatic Enter",
  );
  // Restore the disconnected sibling through the viewer. The original PTY,
  // its current generation and its input owner must survive the recovery.
  await button(view, "터미널 분할").click();
  await button(view, "좌우 분할").click();
  await button(view, "로컬 터미널 열기").click();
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
  await view.keyboard.press("Alt+ArrowRight");
  await expect(view.locator(".remote-pane.focused")).toHaveAttribute(
    "data-pane",
    sibling.id,
  );
  await view.keyboard.press("Alt+ArrowLeft");
  await expect(view.locator(".remote-pane.focused")).toHaveAttribute(
    "data-pane",
    initial.id,
  );
  const divider = view.getByRole("separator", { name: "분할 크기 조절" });
  await divider.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "55");
  await expect
    .poll(
      async () =>
        (await call(hp, "bootstrap")).document.workspaces[0].root.ratio,
    )
    .toBe(0.55);
  const handle = await divider.boundingBox();
  await view.mouse.move(handle.x + 2, handle.y + 20);
  await view.mouse.down();
  await view.mouse.move(handle.x - 28, handle.y + 20);
  await view.mouse.up();
  await expect
    .poll(
      async () =>
        (await call(hp, "bootstrap")).document.workspaces[0].root.ratio,
    )
    .toBeLessThan(0.55);
  // A tall, narrow window leaves room for each pane to grow horizontally
  // when focused. Restoring the split must refit both original grids.
  await resize(user, view, 1040, 1360);
  const paneFonts = () =>
    view
      .locator(".remote-pane:visible .xterm-rows")
      .evaluateAll((rows) =>
        rows.map((row) => parseFloat(getComputedStyle(row).fontSize)),
      );
  // setContentSize updates innerWidth before ResizeObserver has fitted the
  // terminals. Sample the painted cells, just like the selection probes.
  await view.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
  const splitFonts = await paneFonts();
  assert.equal(splitFonts.length, 2);
  await button(view, "집중 보기").first().click();
  await expect(view.locator(".remote-pane:visible")).toHaveCount(1);
  await expect
    .poll(async () => (await paneFonts())[0])
    .toBeGreaterThan(splitFonts[0]);
  await button(view, "분할 복원").click();
  await expect(view.locator(".remote-pane:visible")).toHaveCount(2);
  await expect.poll(paneFonts).toEqual(splitFonts);
  console.log("PASS split fonts restored", splitFonts);
  await resize(user, view, 880, 580);
  const originalPane = view.locator(".remote-pane").first();
  await expect(view.locator(".remote-pane.controlled")).toHaveCount(2);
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
  await button(view, "새 탭으로 분리").last().click();
  await expect(sidebar.locator(".workspace-select")).toHaveCount(2);
  await expect(view.locator(".remote-pane")).toHaveCount(1);
  await expect(view.locator(".remote-pane")).toHaveAttribute(
    "data-pane",
    sibling.id,
  );
  await sidebar.evaluate((el) => {
    const [first, second] = el.querySelectorAll(".workspace-tab");
    const dataTransfer = new DataTransfer();
    const drag = (target, type) =>
      target.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
      );
    drag(second, "dragstart");
    drag(first, "dragover");
    drag(first, "drop");
    drag(second, "dragend");
  });
  await expect(sidebar.locator(".workspace-select").first()).toHaveAttribute(
    "aria-current",
    "page",
  );
  await button(view, "패널 위치 이동").click();
  await view.getByLabel("옮길 위치").selectOption(initial.id);
  await view.getByLabel("배치 방향").selectOption("bottom");
  await button(view.getByRole("dialog"), "이동").click();
  await expect(sidebar.locator(".workspace-select")).toHaveCount(1);
  await expect(view.locator(".remote-split.vertical")).toHaveCount(1);
  await view.locator(".remote-split.vertical").evaluate((el) => {
    const [first, second] = el.querySelectorAll(".remote-pane");
    const dataTransfer = new DataTransfer();
    const rect = first.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      dataTransfer,
      clientX: rect.right - 4,
      clientY: rect.top + rect.height / 2,
    };
    second
      .querySelector(".pane-title")
      .dispatchEvent(new DragEvent("dragstart", init));
    first.dispatchEvent(new DragEvent("dragover", init));
    first.dispatchEvent(new DragEvent("drop", init));
  });
  await expect(view.locator(".remote-split.horizontal")).toHaveCount(1);
  await expect(originalPane.locator(".xterm-rows")).toContainText(
    initial.identity,
  );
  assert.equal(
    (await sessions()).find((s) => s.id === initial.id).generation,
    initial.generation,
  );
  assert.equal(
    (await sessions()).find((s) => s.id === sibling.id).generation,
    restored.find((s) => s.id === sibling.id).generation,
  );
  console.log(
    "PASS detach, sidebar reorder and vertical pane move preserve both PTYs",
  );
  await button(view, "터미널 닫기").last().click();
  await button(
    view.getByRole("dialog", { name: "터미널 닫기" }),
    "확인",
  ).click();
  await expect(view.locator(".remote-pane")).toHaveCount(1);
  console.log(
    "PASS Orbit navigation, search, focus and disconnected-only recovery with intact live PTY and control",
  );
  await hp.locator(".workspace-sidebar .workspace-select").first().click();
  await button(view, "새 로컬 터미널").click();
  await expect(sidebar.locator(".workspace-tab")).toHaveCount(2);
  await expect(sidebar.locator(".workspace-select").last()).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(view.locator(".workspace-bar .pill")).toHaveText("1 / 1 연결", {
    timeout: 15000,
  });
  await backgroundTabFonts(view, hp);
  await button(view, "현재 탭 연결 종료").click();
  await button(view.getByRole("dialog"), "확인").click();
  await expect(view.locator(".workspace-bar .pill")).toHaveText("0 / 1 연결");
  await sidebar.locator(".workspace-close").last().click();
  await button(view.getByRole("dialog"), "확인").click();
  await expect(sidebar.locator(".workspace-tab")).toHaveCount(1);
  await expect(originalPane.locator(".xterm-rows")).toContainText(
    initial.identity,
  );
  console.log(
    "PASS sidebar new tab, disconnect and close keep original tab intact",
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
  await button(view, "터미널 닫기").click();
  await button(
    view.getByRole("dialog", { name: "터미널 닫기" }),
    "확인",
  ).click();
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
  const panel = view.getByRole("region", { name: "오른쪽 파일 패널" });
  const field = view.getByLabel("오른쪽 경로");
  await field.fill(folder);
  const started = Date.now();
  await field.press("Enter");
  const entry = panel.getByText(name, { exact: true });
  await entry.click();
  await expect(panel.locator(".file-name")).toHaveCount(501);
  console.log("PASS 501 file entries and selection ms", Date.now() - started);
  await layout(view);
  const missing = path.join(folder, "missing");
  await field.fill(missing);
  await field.press("Enter");
  await view.locator(".remote-alert").waitFor();
  await expect(button(panel, "이 기기로 가져오기")).toBeDisabled();
  await expect(field).toHaveValue(missing);
  await field.press("Escape");
  await expect(field).toHaveValue(folder);
  await button(view, "닫기").click();
  await expect(panel.locator("tr.selected")).toContainText(name);
  await view.getByLabel("오른쪽 연결").selectOption({ label: "Lab SSH" });
  await expect(entry).toHaveCount(0);
  await expect(panel.locator("tr.selected")).toHaveCount(0);
  assert.equal(await fs.readFile(path.join(folder, name), "utf8"), "fixture");
  await expect(button(view, "왼쪽 ← 오른쪽")).toBeDisabled();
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
  await button(sidebar, "조작 테스트").click();
  await expect(originalPane.locator(".xterm-rows")).toContainText(
    initial.identity,
  );
  await h.windows();
  await w.count(2);
  await w.popout(initial.identity);
  await w.move(initial.identity);
  console.log(
    "PASS multi-window sidebar, tab menu popout and round-trip window move",
  );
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
