import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { expect } from "@playwright/test";

const button = (p, name) => p.getByRole("button", { name, exact: true });
const file = (side, name) =>
  side.locator(".file-name").getByText(name, { exact: true });

// Chromium does not start a native drag loop in hidden windows. Exercise
// the actual drag handlers with the same DataTransfer across both panels.
async function drag(page, from) {
  await page.evaluate((index) => {
    const panels = document.querySelectorAll(".orbit-files .file-panel");
    const row = panels[index].querySelector("tr.selected");
    const to = panels[1 - index].querySelector(".file-table-scroll");
    const dataTransfer = new DataTransfer();
    const send = (target, type) =>
      target.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
      );
    send(row, "dragstart");
    send(to, "dragover");
    send(to, "drop");
    send(row, "dragend");
  }, from);
}

export async function deviceFiles(host, viewer, page) {
  const left = page.getByRole("region", { name: "왼쪽 파일 패널" });
  const right = page.getByRole("region", { name: "오른쪽 파일 패널" });
  const local = await fs.mkdtemp(path.join(viewer.station.dir, "viewer-"));
  const remote = await fs.mkdtemp(path.join(host.station.dir, "peer-"));
  const tree = "자료 폴더",
    bin = "자료.bin",
    one = "항목 1.txt",
    two = "항목 2.txt";
  const data = randomBytes(510041);
  await fs.mkdir(path.join(remote, tree, "하위", "빈 폴더"), {
    recursive: true,
  });
  await fs.writeFile(path.join(remote, tree, "하위", bin), data);
  await fs.writeFile(path.join(remote, tree, "빈 파일"), "");
  await fs.writeFile(path.join(remote, one), "원격지");
  await fs.writeFile(path.join(local, two), "이 기기");
  await viewer.station.app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, local);
  await button(page, "파일").click();
  await expect(page.getByLabel("왼쪽 연결")).toHaveValue("here");
  await expect(page.getByLabel("오른쪽 연결")).toHaveValue("local");
  await button(left, "폴더 선택").click();
  await expect(file(left, two)).toBeVisible();
  await expect(button(left, "상위 폴더")).toBeDisabled();
  const field = page.getByLabel("오른쪽 경로");
  await field.fill(remote);
  await field.press("Enter");
  await file(right, tree).click();
  await file(right, one).click({ modifiers: ["ControlOrMeta"] });
  await expect(right.locator("tr.selected")).toHaveCount(2);
  async function completed(n) {
    const rows = page.locator(".transfer-row");
    await expect(rows).toHaveCount(n);
    await expect(rows.first()).toHaveClass(/completed|error|cancelled/, {
      timeout: 20000,
    });
    assert.match(
      await rows.first().getAttribute("class"),
      /completed/,
      await rows.first().innerText(),
    );
  }
  await drag(page, 1);
  await completed(1);
  await expect(file(left, tree)).toBeVisible();
  assert.deepEqual(
    await fs.readFile(path.join(local, tree, "하위", bin)),
    data,
  );
  assert.deepEqual(
    await fs.readdir(path.join(local, tree, "하위", "빈 폴더")),
    [],
  );
  assert.equal((await fs.stat(path.join(local, tree, "빈 파일"))).size, 0);
  assert.equal(await fs.readFile(path.join(local, one), "utf8"), "원격지");
  assert.deepEqual(
    await fs.readFile(path.join(remote, tree, "하위", bin)),
    data,
  );
  console.log(
    "PASS remote to viewer drag, multiple selection, nested binary, empty file and directory",
  );

  await file(left, two).click();
  await drag(page, 0);
  await completed(2);
  await expect(file(right, two)).toBeVisible();
  assert.equal(await fs.readFile(path.join(remote, two), "utf8"), "이 기기");
  await fs.writeFile(path.join(local, two), "새 내용");
  await button(page, "왼쪽 → 오른쪽").click();
  await completed(3);
  await expect(page.locator(".transfer-row").first()).toContainText(
    "1개 건너뜀",
  );
  await page.getByLabel("파일 충돌 처리").selectOption("rename");
  await button(page, "왼쪽 → 오른쪽").click();
  await completed(4);
  assert.equal(await fs.readFile(path.join(remote, two), "utf8"), "이 기기");
  assert.equal(
    await fs.readFile(path.join(remote, "항목 2 (1).txt"), "utf8"),
    "새 내용",
  );
  await file(left, tree).click();
  await button(page, "왼쪽 → 오른쪽").click();
  await completed(5);
  assert.deepEqual(
    await fs.readFile(path.join(remote, tree + " (1)", "하위", bin)),
    data,
  );
  await expect(
    page.getByLabel("파일 충돌 처리").locator('option[value="overwrite"]'),
  ).toHaveCount(0);
  console.log(
    "PASS viewer to remote drag, skip / rename, folder round trip, sources intact",
  );

  // Pause after the first block has been written so a cancellation always
  // exercises the partial-directory case, even over a fast loopback link.
  await viewer.station.app.evaluate(({ ipcMain }) => {
    const handlers = ipcMain._invokeHandlers;
    const original = handlers.get("remote:request");
    handlers.set("remote:request", async (event, msg) => {
      const value = await original(event, msg);
      if (msg.kind === "file.part" && msg.data) {
        handlers.set("remote:request", original);
        await new Promise((resolve) => {
          globalThis.unblockFile = resolve;
          setTimeout(resolve, 12000).unref();
        });
      }
      return value;
    });
  });
  await file(right, tree).click();
  await button(page, "왼쪽 ← 오른쪽").click();
  await expect
    .poll(() =>
      viewer.station.app.evaluate(() => typeof globalThis.unblockFile),
    )
    .toBe("function");
  const partial = path.join(local, tree + " (1)", "하위");
  assert((await fs.readdir(partial)).some((n) => n.startsWith(".passport-")));
  await file(left, two).click();
  await button(page, "왼쪽 → 오른쪽").click();
  await expect(page.locator(".transfer-row.queued")).toHaveCount(1);
  await button(page.locator(".transfer-row.queued"), "전송 취소").click();
  await button(page.locator(".transfer-row.running"), "전송 취소").click();
  await viewer.station.app.evaluate(() => globalThis.unblockFile());
  await expect(page.locator(".transfer-row.cancelled")).toHaveCount(2);
  assert(
    !(await fs.readdir(partial)).some(
      (n) => n.startsWith(".passport-") || n === bin,
    ),
  );
  await button(
    page.locator(".transfer-row.cancelled").filter({ hasText: tree }),
    "전송 재시도",
  ).click();
  await completed(8);
  assert.deepEqual(await fs.readFile(path.join(partial, bin)), data);
  assert(!(await fs.readdir(local)).includes(tree + " (2)"));
  assert(!(await fs.readdir(remote)).includes("항목 2 (2).txt"));
  await button(left, "작업").click();
  await left.getByRole("menuitem", { name: "새 폴더" }).click();
  const modal = page.getByRole("dialog", { name: "새 폴더" });
  await modal.getByRole("textbox").fill("시험 폴더");
  await button(modal, "확인").click();
  await expect(file(left, "시험 폴더")).toBeVisible();
  assert.deepEqual(await fs.readdir(path.join(local, "시험 폴더")), []);
  console.log(
    "PASS cancel running and queued copies, resume partial renamed tree, native-style create folder menu",
  );

  // Both panels can still use peer-side endpoints and the host's queue.
  const target = await fs.mkdtemp(path.join(host.station.dir, "target-"));
  await page.getByLabel("왼쪽 연결").selectOption("local");
  const targetField = page.getByLabel("왼쪽 경로");
  await targetField.fill(target);
  await targetField.press("Enter");
  await file(right, one).click();
  await button(page, "왼쪽 ← 오른쪽").click();
  await expect(file(left, one)).toBeVisible();
  assert.equal(await fs.readFile(path.join(target, one), "utf8"), "원격지");
  await page.getByLabel("왼쪽 연결").selectOption("here");
  await expect(file(left, two)).toBeVisible();

  const desktop = host.station.page;
  await button(desktop, "파일").click();
  const other = await fs.mkdtemp(path.join(host.station.dir, "desktop-"));
  for (const [label, folder] of [
    ["왼쪽 경로", target],
    ["오른쪽 경로", other],
  ]) {
    const pathField = desktop.getByLabel(label);
    await pathField.fill(folder);
    await pathField.press("Enter");
  }
  await file(
    desktop.getByRole("region", { name: "왼쪽 파일 패널" }),
    one,
  ).click();
  await button(desktop, "왼쪽 → 오른쪽").click();
  await expect(
    file(desktop.getByRole("region", { name: "오른쪽 파일 패널" }), one),
  ).toBeVisible();
  assert.equal(await fs.readFile(path.join(other, one), "utf8"), "원격지");
  console.log(
    "PASS peer queue and regular Passport file panels with separate destinations",
  );
}
