import assert from "node:assert/strict";
import { adminAuth } from "./admin-session.mjs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

export async function checkDiagnostics(host, viewer, view, legacy) {
  const url = await host.testAdmin();
  const headers = { Authorization: await adminAuth(url) };
  const state = async () =>
    (await fetch(url.origin + "/api/state", { headers })).json();
  const file = path.join(viewer.station.dir, "orbit.json");
  await viewer.station.app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, file);
  const click = (name) =>
    view.getByRole("button", { name, exact: true }).click();
  const label = "입력 및 네트워크 진단";
  const icon = view
    .locator(".remote-heading")
    .getByRole("button", { name: label });
  await expect(icon).toHaveText("");
  await expect(icon.locator("svg")).toBeVisible();
  await expect(icon).toHaveAttribute("aria-haspopup", "dialog");
  await icon.hover();
  await expect(view.getByRole("tooltip")).toHaveText(label);
  await icon.click();
  const modal = view.getByRole("dialog", { name: label });
  await expect(modal).toBeVisible();
  await click("파일로 저장");
  await expect(modal).toContainText("저장했습니다");
  const report = JSON.parse(await readFile(file, "utf8"));
  assert.equal(report.format, 1);
  assert.deepEqual(Object.keys(report).sort(), [
    "format",
    "platform",
    "samples",
    "version",
  ]);
  assert(report.samples.length > 0 && report.samples.length <= 120);
  for (const item of report.samples)
    assert(Object.values(item).every(Number.isSafeInteger));
  for (const metric of [
    "inputs",
    "replies",
    "hostMs",
    "replyMs",
    "queueMs",
    "renderMs",
    "rttMs",
    "receivedKiB",
    "sentKiB",
    "slowReplies",
  ])
    assert(
      report.samples.some((r) => r[metric] !== undefined),
      metric,
    );
  const peak = Math.max(...report.samples.map((r) => r.replyMs ?? 0));
  assert(peak >= 1000, "1.8 second interruption missing");
  assert.equal((await state()).diagnostics?.length ?? 0, 0);
  await assert.rejects(
    view.evaluate(
      (samples) =>
        window.remotePassport.request({
          kind: "diagnostics.send",
          samples: [{ ...samples[0], text: "synthetic" }],
        }),
      report.samples,
    ),
    /진단 기록/,
  );
  await click("진단 기록 보내기");
  if (legacy) {
    await expect(modal).toContainText("업데이트");
    await expect(view.locator(".orbit-status")).toContainText("직결");
    console.log("PASS old guide: file only, still connected");
    return;
  }
  await expect(modal).toContainText("접수 번호");
  await expect(
    modal.getByRole("button", { name: "진단 기록 보내기" }),
  ).toBeDisabled();
  const result = await state();
  assert.equal(result.diagnostics.length, 1);
  const [{ id, replyMs }] = result.diagnostics;
  assert.equal(replyMs, peak);
  await expect(modal).toContainText(id);
  await click("닫기");
  await click("입력 및 네트워크 진단");
  await click("진단 기록 보내기");
  await expect(modal).toContainText("30초");
  assert.equal((await state()).diagnostics.length, 1);
  const route = url.origin + "/api/diagnostics/" + id;
  assert.equal(
    (await fetch(route, { method: "POST", headers: { Origin: url.origin } }))
      .status,
    401,
  );
  assert.equal((await fetch(route, { method: "POST", headers })).status, 403);
  const other = await fetch(url.origin + "/api/accounts", {
    method: "POST",
    headers: {
      ...headers,
      Origin: url.origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name: "Other diagnostic group" }),
  });
  assert.equal(other.status, 200);
  const { account } = await other.json();
  for (const path of [route, route + "/delete"]) {
    const cross = await fetch(path, {
      method: "POST",
      headers: {
        ...headers,
        Origin: url.origin,
        "X-Passport-Account": account,
      },
    });
    assert.equal(cross.status, 404);
  }
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const admin = await browser.newPage();
    await admin.goto(url.href);
    await admin.locator("#reports").click();
    await admin.locator("#reportQuery").fill(id);
    const row = admin.locator("#diagnostics .item").filter({ hasText: id });
    await expect(row).toContainText(peak + " ms");
    const pending = admin.waitForEvent("download");
    await row.getByText("JSON 저장").click();
    const download = await pending;
    assert.equal(
      download.suggestedFilename(),
      "Passport-Orbit-" + id + ".json",
    );
    const received = JSON.parse(await readFile(await download.path(), "utf8"));
    assert.deepEqual(received.report, report);
    admin.once("dialog", (d) => d.accept());
    await row.getByText("삭제").click();
    await expect(row).toHaveCount(0);
    assert.equal((await state()).diagnostics.length, 0);
  } finally {
    await browser.close();
  }
  console.log(
    "PASS diagnostics: blocked unsolicited fields, explicit upload, receipt, cooldown, admin download, delete. Peak ms",
    peak,
  );
}
