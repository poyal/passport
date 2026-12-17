import assert from "node:assert/strict";
import { expect } from "@playwright/test";

const button = (parent, name) =>
  parent.getByRole("button", { name, exact: true });

// All timestamps come from the same viewer clock. The instrumented channel
// belongs to the isolated raw-mode fixture and carries synthetic input only.
export async function measure(page, base, interval, count) {
  await page.evaluate((base) => {
    const rows = document.querySelector(".remote-screen .xterm-rows");
    const clock = () => performance.now();
    const keys = [],
      batches = new Map();
    let sent = 0,
      received = 0,
      drawn = 0;
    const advance = (field, total) => {
      let next = field === "output" ? received : drawn;
      const t = clock();
      while (next < total - base && next < keys.length) keys[next++][field] = t;
      if (field === "output") received = next;
      else drawn = next;
    };
    const onKey = (e) => {
      if (e.key === "a") keys.push({ key: clock() });
    };
    window.addEventListener("keydown", onKey, true);
    const observer = new MutationObserver(() => {
      const value = /bytes=(\d+)/.exec(rows.children[2]?.textContent);
      if (value) advance("dom", Number(value[1]));
    });
    observer.observe(rows, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    const decode = (data) => {
      const bytes = new Uint8Array(data);
      if (bytes[0] !== 123) return;
      try {
        return JSON.parse(new TextDecoder().decode(bytes));
      } catch {}
    };
    const handler = (e) => {
      const packet = decode(e.data);
      if (packet?.kind === "output") {
        for (const match of packet.data.matchAll(/bytes=(\d+)/g))
          advance("output", Number(match[1]));
      }
      if (packet?.kind === "reply") {
        const t = clock();
        for (const key of batches.get(packet.seq) ?? []) key.reply = t;
      }
    };
    const original = RTCDataChannel.prototype.send;
    let channel;
    RTCDataChannel.prototype.send = function (data) {
      if (!channel && this.label === "passport-v1") {
        channel = this;
        channel.addEventListener("message", handler, true);
      }
      const packet = decode(data);
      if (packet?.kind === "input" && /^a+$/.test(packet.input.data)) {
        const t = clock();
        const batch = keys.slice(sent, sent + packet.input.data.length);
        sent += batch.length;
        for (const key of batch) key.sent = t;
        batches.set(packet.seq, batch);
      }
      return original.call(this, data);
    };
    window.typingSample = {
      ready: (n) => drawn === n && received === n && keys.every((k) => k.reply),
      close() {
        observer.disconnect();
        window.removeEventListener("keydown", onKey, true);
        channel?.removeEventListener("message", handler, true);
        RTCDataChannel.prototype.send = original;
        delete window.typingSample;
        return { keys, frames: batches.size };
      },
    };
  }, base);
  let result;
  try {
    await page.keyboard.type("a".repeat(count), { delay: interval });
    await page.waitForFunction((n) => window.typingSample.ready(n), count, {
      timeout: 7000,
    });
  } finally {
    result = await page.evaluate(() => window.typingSample.close());
  }
  const { keys, frames } = result;
  assert.equal(keys.length, count);
  function stats(a, b) {
    const values = keys.map((k) => k[b] - k[a]).sort((a, b) => a - b);
    return [0.5, 0.95, 1].map(
      (p) => +values[Math.ceil(p * count) - 1].toFixed(1),
    );
  }
  console.log(
    "Typing ms (p50/p95/max)",
    JSON.stringify({
      count,
      frames,
      interval,
      toSend: stats("key", "sent"),
      toReply: stats("sent", "reply"),
      toEcho: stats("sent", "output"),
      echoToDom: stats("output", "dom"),
      total: stats("key", "dom"),
    }),
  );
}
export async function typing(host, page, initial, verify) {
  let bytes = initial;
  for (const [interval, count] of [
    [50, 40],
    [4, 120],
  ]) {
    await measure(page, bytes, interval, count);
    bytes += count;
    await verify("a".repeat(count));
  }
  // Force a commit, a subsequent insertText and its editing key into the
  // same event turn. CDP can otherwise yield to xterm's timeout in between.
  const area = page.locator(".remote-screen .xterm-helper-textarea");
  const immediate = async (field) => {
    await field.evaluate((el) => {
      const compose = (data) => {
        const send = (type, value) =>
          el.dispatchEvent(
            new CompositionEvent(type, { data: value, bubbles: true }),
          );
        send("compositionstart", "");
        send("compositionupdate", data);
        el.value += data;
        send("compositionend", data);
      };
      const append = (data) => {
        el.value += data;
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data,
          }),
        );
      };
      const enter = () => {
        for (const type of ["keydown", "keyup"])
          el.dispatchEvent(
            new KeyboardEvent(type, {
              bubbles: true,
              cancelable: true,
              keyCode: 13,
              code: "Enter",
              key: "Enter",
            }),
          );
      };
      compose("한");
      append("글A");
      enter();
      compose("한");
      compose("글");
      append("B");
      enter();
      compose("빠");
      compose("름");
      enter();
      compose("끝");
      enter();
    });
    await verify("한글A\r한글B\r빠름\r끝\r");
  };
  await immediate(area);
  const ime = await page.context().newCDPSession(page);
  let expected = "";
  try {
    for (let i = 0; i < 120; i++) {
      await ime.send("Input.imeSetComposition", {
        text: "ㅎ",
        selectionStart: 1,
        selectionEnd: 1,
      });
      await ime.send("Input.insertText", { text: "한" });
      await page.keyboard.insertText("글A");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Enter");
      expected += "한글A\x7f\r";
    }
  } finally {
    await ime.detach();
  }
  await verify(expected);
  console.log(
    "PASS ordered mixed composition, plain text, Backspace and Enter including exact PTY hash",
  );

  const notice = page.locator(".orbit-control-notice");
  const resume = button(page, "입력 재개");
  const controlled = page.locator(".remote-pane.controlled");
  await host.commands.reclaim();
  await expect(notice).toContainText("회수");
  await expect(notice).toHaveCount(0, { timeout: 6000 });
  await expect(resume).toBeEnabled();
  await area.focus();
  await page.keyboard.press("Shift");
  await expect(notice).toHaveCount(0);
  await page.keyboard.type("blocked");
  await expect(notice).toContainText("보기 전용");
  await expect(area).toBeFocused();
  await resume.click();
  await expect(controlled).toHaveCount(1);
  await expect(notice).toHaveCount(0);
  await page.keyboard.press("b");
  await verify("b");
  await host.station.page.locator(".xterm-helper-textarea").last().focus();
  await host.station.page.keyboard.insertText("L");
  await expect(notice).toContainText("회수");
  await expect(resume).toBeEnabled();
  await verify("L");
  await immediate(host.station.page.locator(".xterm-helper-textarea").last());
  await expect(notice).toHaveCount(0, { timeout: 6000 });
  await area.evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "never-forward");
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData,
      }),
    );
  });
  await expect(notice).toContainText("보기 전용");
  await resume.click();
  await expect(controlled).toHaveCount(1);
  await expect(notice).toHaveCount(0);
  await page.keyboard.press("c");
  await verify("c");
  console.log(
    "PASS view-only keyboard and paste notice, host reclaim, explicit resume, no replay on new grant",
  );
}
