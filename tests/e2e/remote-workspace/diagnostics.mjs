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
  const events = process.argv.includes("--events");
  if (events) {
    const h = host.station;
    const incoming = (await host.commands.state()).connections.find(
      (c) => c.incoming && c.ready,
    );
    assert.equal(incoming?.eventLog, true);
    await assert.rejects(
      view.evaluate(
        (sid) =>
          window.remotePassport.request({ kind: "diagnostics.share", sid }),
        incoming.sid,
      ),
    );
    await h.app.evaluate(({ dialog }) => {
      let calls = 0;
      const original = dialog.showMessageBox;
      dialog.showMessageBox = async (_window, options) => {
        if (options?.cancelId !== 0 || options.buttons?.[1] !== "한 번 공유")
          return original(_window, options);
        if (calls) dialog.showMessageBox = original;
        return { response: calls++ === 0 ? 0 : 1 };
      };
    });
    await h.page.evaluate(
      (sid) =>
        window.remotePassport.request({ kind: "diagnostics.share", sid }),
      incoming.sid,
    );
    assert.equal(
      await view
        .locator(".remote-alert")
        .filter({ hasText: "기록을 받았습니다" })
        .count(),
      0,
    );
    await h.page.locator(".remote-launch").click();
    await h.page
      .getByRole("button", { name: "진단 공유", exact: true })
      .click();
    const shared = view
      .locator(".remote-alert")
      .filter({ hasText: "기록을 받았습니다" });
    await expect(shared).toBeVisible();
    await shared.getByRole("button", { name: "닫기" }).click();
    await view.evaluate(() =>
      window.dispatchEvent(
        new ErrorEvent("error", {
          message: "synthetic-secret-never-upload",
          filename: "private-path",
        }),
      ),
    );
  }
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
  let report = JSON.parse(await readFile(file, "utf8"));
  assert.equal(report.format, 1);
  assert.deepEqual(Object.keys(report).sort(), [
    "format",
    "platform",
    "samples",
    "version",
  ]);
  assert(report.samples.length > 0 && report.samples.length <= 120);
  if (events) {
    const local = modal.getByLabel("내 오류·연결 기록 포함");
    const peer = modal.getByLabel("상대 기기 기록 포함");
    await expect(local).not.toBeChecked();
    await expect(peer).not.toBeChecked();
    for (const checkbox of [local, peer]) {
      const aligned = await checkbox.evaluate((box) => {
        const row = box.closest("label");
        const rect = (el) => el.getBoundingClientRect();
        const middle = (el) => rect(el).top + rect(el).height / 2;
        return (
          rect(box).right < rect(row.children[1]).left &&
          Math.abs(middle(box) - middle(row.children[1])) < 2 &&
          row.scrollWidth <= row.clientWidth
        );
      });
      assert(aligned, "diagnostic checkbox and label should share a row");
    }
    await expect(modal.locator(".diagnostic-events summary")).toContainText(
      "중 0건 선택",
    );
    await modal.getByText("기록 미리 보기", { exact: false }).click();
    await expect(
      modal.getByRole("list", { name: "오류·연결 기록" }),
    ).toContainText("앱 오류");
    await expect(modal).toContainText("연결 끊김 상세");
    // A new error after opening must not enter the reviewed snapshot.
    await view.evaluate(() => window.dispatchEvent(new Event("offline")));
    await local.check();
    await click("파일로 저장");
    await expect
      .poll(
        async () =>
          JSON.parse((await readFile(file, "utf8")) || "{}").events?.length ??
          0,
      )
      .toBeGreaterThan(0);
    const localReport = JSON.parse(await readFile(file, "utf8"));
    assert(localReport.events.every((e) => e.source === "local"));
    const codes = localReport.events.map((e) => e.code);
    assert(!codes.includes("offline"));
    assert(
      codes.indexOf("workspaceReady") >= 0 &&
        codes.indexOf("workspaceReady") < codes.indexOf("rtcDisconnects"),
    );
    assert(
      codes.indexOf("rtcDisconnects") < codes.indexOf("retry") &&
        codes.indexOf("retry") < codes.lastIndexOf("workspaceReady"),
    );
    assert(localReport.samples.some((r) => r.rtcDisconnects === 1));
    assert(localReport.samples.some((r) => r.reconnectMs > 0));
    await peer.check();
    const count = await modal.locator(".diagnostic-events li").count();
    await expect(modal.locator(".diagnostic-events summary")).toContainText(
      count + "건 중 " + count + "건 선택",
    );
    await click("파일로 저장");
    await expect
      .poll(
        async () =>
          JSON.parse((await readFile(file, "utf8").catch(() => "")) || "{}")
            .events?.length ?? 0,
      )
      .toBeGreaterThan(localReport.events.length);
    const json = await readFile(file, "utf8");
    assert(
      !json.includes("synthetic-secret") && !json.includes("private-path"),
    );
    report = JSON.parse(json);
    assert.deepEqual(
      report.events.filter((e) => e.source === "local"),
      localReport.events,
    );
    assert(
      report.events.some((e) => e.source === "peer" && e.code === "linkClosed"),
    );
    assert(report.events.length <= 100);
    assert(
      report.events.some((e) => e.source === "peer" && e.code === "connected"),
    );
    assert(
      report.events.some((e) => e.source === "local" && e.code === "appError"),
    );
    assert(
      report.events.every(
        (e, i) =>
          e.agoMs < 600000 &&
          e.agoMs >= 0 &&
          (!i || e.agoMs <= report.events[i - 1].agoMs),
      ),
    );
    await assert.rejects(
      view.evaluate(
        (samples) =>
          window.remotePassport.request({
            kind: "diagnostics.send",
            samples,
            events: [
              {
                source: "local",
                agoMs: 1,
                code: "appError",
                secret: "private",
              },
            ],
          }),
        report.samples,
      ),
      /진단 기록/,
    );
  }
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
  if (process.argv.includes("--stages")) {
    const active = report.samples.filter((r) => r.replies);
    console.log("Input stages", JSON.stringify(active));
    const [network, main, queue] = active;
    assert(
      queue.peerQueueMs >= 800 && queue.outsideMs < 300,
      "host send queue wait",
    );
    assert(
      report.samples.some((row) => row.probeGapMs >= 400),
      "matched comparison bypassed the stalled queue",
    );
    assert(
      network.outsideMs >= 1000 && network.peerMs < 300,
      "data channel interruption",
    );
    assert(
      main.peerMs >= 500 && main.hostMs < 200 && main.outsideMs < 300,
      "IPC wait before admission",
    );
    for (const key of [
      "probes",
      "probeTimeouts",
      "orderedMs",
      "unorderedMs",
      "probeGapMs",
      "peerQueueMs",
      "peerLagMs",
      "viewerLagMs",
      "decodeMs",
    ])
      assert(
        report.samples.some((r) => r[key] !== undefined),
        key,
      );
    await modal.getByText("입력 지연 상세 분석", { exact: true }).click();
    await expect(modal).toContainText("전송 및 미측정");
    await modal.getByText("입력 지연 상세 분석", { exact: true }).click();
  }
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
  const basic = process.argv.includes("--basic-guide");
  if (basic)
    await expect(modal).toContainText(
      events ? "통계만 보냈습니다" : "기본 통계만 지원",
    );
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
    const slowest = report.samples.find((entry) => entry.replyMs === peak);
    if (!basic && slowest?.peerMs !== undefined) {
      await expect(row).toContainText("상대 앱 체류 " + slowest.peerMs + " ms");
      await expect(row).toContainText(
        "전송 및 미측정 " + slowest.outsideMs + " ms",
      );
    }
    const pending = admin.waitForEvent("download");
    await row.getByText("JSON 저장").click();
    const download = await pending;
    assert.equal(
      download.suggestedFilename(),
      "Passport-Orbit-" + id + ".json",
    );
    const received = JSON.parse(await readFile(await download.path(), "utf8"));
    if (basic) {
      assert.equal(received.report.events, undefined);
      assert(report.samples.some((row) => row.peerMs !== undefined));
      assert(
        received.report.samples.every(
          (row) => row.peerMs === undefined && row.probes === undefined,
        ),
      );
      assert(received.report.samples.some((row) => row.replyMs === peak));
    } else {
      assert.deepEqual(received.report, report);
      if (events)
        await expect(row).toContainText(
          "오류·연결 기록 " + report.events.length + "건",
        );
    }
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
