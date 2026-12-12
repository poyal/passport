import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { createHash } from "node:crypto";
import { beginWindowsPtyAudit } from "../../../scripts/windows-pty-audit.mjs";
const root = path.resolve(process.argv[2]);
const stressInput = process.argv.includes("--repeat-input");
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
const host = await product();
let client;
const poll = (fn) =>
  expect.poll(fn, { timeout: 16000, intervals: [100, 200, 400, 600] });
try {
  client = await product();
  const h = host.commands;
  const text = await h.guide({ address: "127.0.0.1", port });
  const id = await h.join({ name: "Lab host", text });
  await poll(async () => (await h.state()).status).toBe("온라인");
  const cid = await client.commands.join({ name: "Lab client", text });
  assert(cid && id && cid !== id);
  await poll(async () =>
    (await h.state()).requests.some((r) => r.id === cid),
  ).toBe(true);
  await h.approve(cid);
  const initial = await h.start();
  const peers = async () =>
    (await h.state()).connections.filter((c) => c.device === cid && c.incoming);
  let expected = "작성 중";
  const verify = async () => {
    const digest = createHash("sha256").update(expected).digest("hex");
    try {
      await expect
        .poll(async () => (await h.info()).hash, {
          timeout: 4000,
          intervals: [10, 20, 40, 80],
        })
        .toBe(digest);
    } catch (error) {
      console.log(
        "synthetic input difference",
        await host.station.commands.mismatch(expected),
      );
      throw error;
    }
    const s = await h.info();
    assert.equal(s.pid, initial.pid);
    assert.equal(s.generation, initial.generation);
  };
  for (let i = 0; i <= (stressInput ? 0 : 3); i++) {
    const before = Date.now();
    if (i) {
      const meta = async () =>
        Promise.all(
          ["Local State", "remote-device.bin"].map((name) =>
            fs.stat(path.join(client.station.dir, "profile", name)).then(
              (v) => v.size,
              () => 0,
            ),
          ),
        );
      console.log("stored before crash", await meta());
      client = await client.restartViewer();
      const s = await client.commands.state();
      console.log(
        "restart",
        s.status,
        s.registered,
        s.id === cid,
        await meta(),
      );
    }
    const w = client.commands;
    await poll(
      async () => (await w.state()).devices.filter((d) => d.online).length,
    ).toBe(2);
    assert.equal((await w.state()).id, cid);
    assert.equal((await h.state()).requests.length, 0);
    const stale = (await peers()).filter((c) => c.panes).length;
    const next = client.station.app.waitForEvent("window");
    await w.open({ id, identity: initial.identity });
    const page = await next;
    await verify();
    assert.equal(await page.locator(".controlled").count(), 0);
    await page.getByRole("button", { name: "조작하기", exact: true }).click();
    await page.locator(".controlled,.remote-alert").first().waitFor();
    console.log(
      "attempt",
      i,
      "unreleased before open",
      stale,
      "ms",
      Date.now() - before,
    );
    assert.equal(
      await page.locator(".controlled").count(),
      1,
      "First control request after a viewer process restart was denied",
    );
    await poll(async () => (await peers()).map((c) => c.panes)).toEqual([1]);
    if (i || stressInput) {
      const ime = await page.context().newCDPSession(page);
      const mark = (text) =>
        ime.send("Input.imeSetComposition", {
          text,
          selectionStart: text.length,
          selectionEnd: text.length,
        });
      try {
        await mark("ㅇ");
        await ime.send("Input.insertText", { text: "이" });
        await mark("ㄱ");
        await ime.send("Input.insertText", { text: "거" });
        await w.submit();
        expected += "이거\r";
        await verify();
        await page.keyboard.type("dlrj");
        await w.submit();
        expected += "dlrj\r";
        await verify();
        for (let n = 0; n < (stressInput ? 200 : 1); n++) {
          await mark("ㅌ");
          await mark("");
          await page.keyboard.insertText("편집🙂X");
          await page.keyboard.press("Backspace");
          expected += "편집🙂X\x7f";
          if (n % 10 === 0) await verify();
        }
        await verify();
        const text = "붙여넣기 English\r\n다음 줄 " + i;
        await mark("끝");
        await page.locator(".xterm-helper-textarea").evaluate((el, text) => {
          const data = new DataTransfer();
          data.setData("text/plain", text);
          el.dispatchEvent(
            new ClipboardEvent("paste", {
              clipboardData: data,
              bubbles: true,
              cancelable: true,
            }),
          );
        }, text);
        expected += "끝\x1b[200~" + text.replace("\r\n", "\r") + "\x1b[201~";
        await verify();
      } finally {
        await ime.detach();
      }
    }
    const input = "한글 복구" + i;
    await page.keyboard.insertText(input);
    await w.submit();
    expected += input + "\r";
    await verify();
    assert.equal(await w.visible(), false);
  }
  console.log(
    stressInput
      ? "PASS 200 composition cancellations and edits"
      : "PASS three process crashes and restarts, one registration, no replay, first-click control",
  );
} catch (error) {
  console.error(String(error).slice(0, 240));
  throw error;
} finally {
  const results = await Promise.allSettled([client?.close(), host.close()]);
  if (audit) assert((await audit()).passed);
  for (const r of results) if (r.status === "rejected") throw r.reason;
}
