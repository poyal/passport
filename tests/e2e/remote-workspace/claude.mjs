import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { expect } from "@playwright/test";

// Real, tool-free interactive CLI. Never report the terminal contents or
// account information. Only synthetic markers, timings and totals leave it.
export async function soak({
  smoke,
  fixture,
  digest,
  view,
  rows,
  button,
  connect,
  state,
  rtc,
  delta,
  owners,
}) {
  const screen = async () =>
    (await rows().textContent({ timeout: 3000 })).replace(/\s/g, "");
  const keyboard = () => view().keyboard;
  const prompt = /forshortcuts|❯|›/;
  const blocked =
    /trustthisfolder|doyoutrust|log[-_]?in|sign[-_]?in|select(?:a|your)?theme|no,exit/i;
  const until = async (fn, timeout = 16000) =>
    expect
      .poll(async () => fn(await screen()), {
        timeout,
        intervals: [180, 300, 750],
      })
      .toBe(true);
  const take = async () => {
    await button("조작하기").click();
    await view().locator(".remote-pane.controlled").waitFor({ timeout: 4500 });
  };
  const signals = async () => {
    const text = await screen().catch(() => "");
    return {
      length: text.length,
      prompt: prompt.test(text),
      blocked: blocked.test(text),
      hints: text
        .match(
          /ClaudeCode|log(in|out)|trust|sample|workspace|project|folder|directory|confirm|permission|allow|enter|enterFor|theme|choose|ready|continue|skip|restrict|safemode|disabled|error|invalid|unknown|failed|oauth|sign(in|up)|connect|option|usage|session|welcome|shortcuts|planmode|update|select|model|autoupdate|rate.limit|limit|esc|paste|thinking|retry|yes|no,exit|response|pp[a-z0-9]{4}end|❯|›|⏺|신뢰|확인|거부|로그인/gi,
        )
        ?.slice(-24),
    };
  };
  const paste = (value) =>
    view()
      .locator(".xterm-helper-textarea")
      .evaluate((field, text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", text);
        field.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData,
            bubbles: true,
            cancelable: true,
          }),
        );
      }, value);
  const type = async (text) => {
    for (const ch of text) {
      await keyboard().insertText(ch);
      await wait(26);
    }
  };
  let started = Date.now(),
    original,
    leg,
    turns = 0,
    edits = 0,
    reopens = 0,
    bytes = 0;
  const log = (event, info = {}) =>
    console.log(
      JSON.stringify({
        event,
        seconds: Math.round((Date.now() - started) / 1000),
        ...info,
      }),
    );
  const sample = async () => {
    const s = await state();
    original ??= s;
    assert.equal(s.pid, original.pid);
    assert.equal(s.generation, original.generation);
    const now = await rtc();
    if (leg) {
      const part = delta(leg, now);
      bytes += part.rx + part.tx;
    }
    leg = now;
    log("sample", {
      turns,
      edits,
      reopens,
      bytes,
      locked: s.lock.locked,
      memoryMiB: s.metrics.workingMiB,
    });
  };
  const reopen = async () => {
    await sample();
    await view().evaluate(() => window.close());
    await expect.poll(() => view().isClosed()).toBe(true);
    const before = Date.now();
    await connect();
    await take();
    leg = await rtc();
    reopens++;
    log("reopen", { ms: Date.now() - before });
  };
  const word = "기린" + randomBytes(2).toString("hex");
  const turn = async (n) => {
    const code = randomBytes(2).toString("hex");
    const marker = "PP" + code + "END";
    const token =
      n === 0
        ? "첫 단어는 " + word + " 입니다. "
        : n === 6
          ? "첫 단어도 기억해서 답의 첫 줄에 써 주세요. "
          : "";
    const bulk =
      n === 2 || n === 5
        ? Array.from(
            { length: 150 },
            (_, i) =>
              String(i + 1).padStart(3, "0") +
              " 한글과 영문 paste 012345 테스트",
          ).join("\n") + "\n"
        : "";
    const message =
      bulk +
      token +
      "도구를 쓰지 마세요. " +
      (n === 3 ? "터미널 사용 팁을 12줄로 쓰고 " : "") +
      "마지막 줄에 PP와 " +
      code +
      "와 END를 공백 없이 이어 써 주세요.";
    if (bulk) await paste(message);
    else await type(message);
    await wait(950);
    const before = Date.now();
    await keyboard().press("Enter");
    if ([1, 3, 5].includes(n)) await reopen();
    await until((s) => s.includes(marker), 95000);
    if (n === 6) await until((s) => s.includes(word));
    turns++;
    log("reply", {
      turns,
      pasteLines: bulk ? 150 : 0,
      bytes: Buffer.byteLength(message),
      ms: Date.now() - before,
    });
    await wait(1700);
    await sample();
  };
  try {
    await take();
    await wait(2000);
    log("startup", await signals());
    const first = await screen();
    if (
      /trustthisfolder|doyoutrustthefiles|trustthisdirectory/i.test(first) &&
      first.includes("No,exit")
    ) {
      const folder = first.match(
        /Accessingworkspace:(\/[A-Za-z0-9/_.-]+\/station-[A-Za-z0-9_-]+\/sample)Quicksafetycheck/i,
      );
      assert(
        folder && digest(folder[1]) === fixture,
        "Unexpected Claude workspace",
      );
      if (first.includes("❯No,exit")) await keyboard().press("ArrowDown");
      await until((s) => s.includes("❯Yes,Itrust"), 3500);
      await keyboard().press("Enter");
      await wait(1700);
      log("own empty fixture ready", await signals());
    }
    await until((s) => prompt.test(s) && !blocked.test(s), 19000);
    await type("이거");
    await until((s) => s.includes("이거"));
    await keyboard().press("Control+u");
    await until((s) => !s.includes("이거"));
    await sample();
    started = Date.now();
    log("ready");
    const steps = smoke ? [6] : Array.from({ length: 61 }, (_, i) => i);
    for (const i of steps) {
      if (!smoke) await wait(Math.max(0, started + i * 30000 - Date.now()));
      if (i % 10 === 0) {
        await turn(i / 10);
        continue;
      }
      const text = "편집" + i + "한글ABC";
      await type(text + "X");
      await until((s) => s.includes(text + "X"));
      await keyboard().press("Backspace");
      await until((s) => s.includes(text) && !s.includes(text + "X"));
      if (i === 6 || i === 37) {
        await reopen();
        await until((s) => s.includes(text));
      }
      await keyboard().press("Control+u");
      await until((s) => !s.includes(text));
      edits++;
      if (i % 2 === 0) await sample();
    }
    assert.equal(turns, smoke ? 0 : 7);
    assert.equal(edits, smoke ? 1 : 54);
    assert.equal(reopens, smoke ? 1 : 5);
    log(smoke ? "PASS Claude draft" : "PASS Claude interactive", {
      turns,
      edits,
      reopens,
      bytes,
    });
    await keyboard().press("Control+c");
    await wait(240);
    await keyboard().press("Control+c");
    await wait(500);
  } catch (e) {
    log("failed", {
      ...(await signals()),
      owners: await owners().catch(() => []),
    });
    throw e;
  }
}
