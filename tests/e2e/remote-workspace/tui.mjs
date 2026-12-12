import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { expect } from "@playwright/test";

// Keep one real Codex TUI alive across viewer disconnects. Only the disposable
// CLI's own user-message digests and the displayed markers are checked.
export async function soak({
  view,
  rows,
  button,
  rtc,
  delta,
  connect,
  state,
  owners,
  digest,
}) {
  const screen = async () => (await rows().textContent()).replace(/\s/g, "");
  const keyboard = () => view().keyboard;
  const until = async (predicate, timeout = 20000) => {
    await expect
      .poll(async () => predicate(await screen()), {
        timeout,
        intervals: [250, 500, 1000],
      })
      .toBe(true);
  };
  const take = async () => {
    const before = await owners();
    await button("조작하기").click();
    const panel = view().locator(".remote-pane.controlled");
    try {
      await panel.waitFor({ timeout: 3000 });
    } catch (error) {
      const busy = await view()
        .locator(".remote-alert")
        .filter({ hasText: "다른 기기가 이 패널을 조작 중입니다." })
        .count();
      log("control blocked", { before, now: await owners(), busy });
      // Only this pair of isolated test apps can participate. Do not take
      // control from anyone: wait until the previous viewer is gone.
      if (!busy) throw error;
      await expect.poll(owners, { timeout: 28000 }).toEqual([0]);
      await button("조작하기").click();
      await panel.waitFor();
      log("control after second click");
    }
  };
  const paste = async (text) => {
    await view()
      .locator(".xterm-helper-textarea")
      .evaluate((element, value) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", value);
        element.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData,
            bubbles: true,
            cancelable: true,
          }),
        );
      }, text);
  };
  const type = async (text) => {
    for (const c of text) {
      await keyboard().insertText(c);
      await wait(34);
    }
  };
  let started = Date.now(),
    leg;
  const bytes = { rx: 0, tx: 0, dataRx: 0, dataTx: 0 };
  const elapsed = () => Date.now() - started;
  const log = (event, values = {}) =>
    console.log(JSON.stringify({ event, elapsed: elapsed(), ...values }));
  const snapshot = async () => {
    const end = await rtc();
    if (leg) {
      const part = delta(leg, end);
      for (const k of Object.keys(bytes)) bytes[k] += part[k];
    }
    leg = end;
  };
  const reconnect = async () => {
    await snapshot();
    await view().evaluate(() => window.close());
    await expect.poll(() => view().isClosed()).toBe(true);
    await wait(5000);
    const now = Date.now();
    log("before reconnect", { owners: await owners() });
    await connect();
    await take();
    leg = await rtc();
    log("reconnected", { ms: Date.now() - now });
  };
  let session;
  const submitted = [];
  async function checkpoint() {
    await snapshot();
    const s = await state();
    const inputs = s.entries.filter((x) => x.type === "user_message");
    const outputs = s.entries.filter((x) => x.type === "agent_message");
    if (s.sessions.length) {
      assert.equal(s.sessions.length, 1, "Multiple Codex conversations");
      session ??= s.sessions[0];
      assert.equal(session, s.sessions[0], "Codex conversation changed");
    }
    log("checkpoint", {
      turns: submitted.length,
      inputs: inputs.length,
      outputs: outputs.length,
      matches:
        inputs.length === submitted.length &&
        inputs.every((m, i) => m.hash === submitted[i]),
      screenLocked: s.lock.locked,
      events: s.lock.events.map((e) => e.type),
      memoryKiB: s.memory,
      bytes,
    });
    if (inputs.length > submitted.length)
      throw Error("Unexpected extra user input");
    if (
      !s.sessions.length ||
      inputs.length !== submitted.length ||
      !inputs.every((m, i) => m.hash === submitted[i])
    )
      process.exitCode = 1;
  }
  async function draft(i) {
    const text = "한글 입력 점검 " + i;
    await type(text + "X");
    await wait(300);
    await keyboard().press("Backspace");
    await until(
      (s) =>
        s.includes(text.replaceAll(" ", "")) &&
        !s.includes(text.replaceAll(" ", "") + "X"),
    );
    if (i === 10 || i === 40) {
      await reconnect();
      await until((s) => s.includes(text.replaceAll(" ", "")));
    }
    await keyboard().press("Control+u");
    await until((s) => !s.includes(text.replaceAll(" ", "")));
  }
  async function turn(n) {
    const code = String(3200 + n);
    const marker = "TUI-" + code;
    const memory = "솔바람" + String(5713);
    const prefix =
      n === 0
        ? "이 대화의 암호가 아닌 기억용 단어는 " + memory + "입니다. "
        : n === 10
          ? "첫 메시지의 기억용 단어를 먼저 써주세요. "
          : "";
    const samples =
      n === 2 || n === 7
        ? Array.from(
            { length: 150 },
            (_, i) =>
              String(i + 1).padStart(3, "0") +
              " 한글과 English 입력 점검 0123456789 ",
          )
            .join("\n")
            .trim() + "\n"
        : "";
    const question =
      samples +
      prefix +
      "도구나 파일을 사용하지 마세요. 터미널 작업 팁을 한국어로 " +
      (n === 4 ? "20" : "3") +
      "줄만 쓰고 끝에 TUI- 와 " +
      code +
      "을 공백 없이 붙여 쓰세요.";
    await type("이거");
    await until((s) => s.includes("이거"));
    await keyboard().press("Control+u");
    await wait(400);
    if (samples) await paste(question);
    else await type(question);
    await wait(1000);
    const start = Date.now();
    await keyboard().press("Enter");
    submitted.push(digest(question));
    if (n === 1 || n === 4 || n === 8) await reconnect();
    await until((s) => s.includes(marker), 85000);
    if (n === 10) await until((s) => s.includes(memory));
    log("reply", {
      turn: n + 1,
      input: Buffer.byteLength(question),
      ms: Date.now() - start,
      pasteLines: samples ? 150 : 0,
    });
    await wait(1750);
    await checkpoint();
  }
  try {
    await take();
    await until(
      (s) => /OpenAICodex|[?？]forshortcuts|contextleft/i.test(s),
      30000,
    );
    started = Date.now();
    await snapshot();
    log("started");
    for (let i = 0; i <= 60; i++) {
      await wait(Math.max(0, i * 30000 - elapsed()));
      if (i % 6 === 0) await turn(i / 6);
      else {
        await draft(i);
        if (i % 2 === 0) await checkpoint();
      }
    }
    assert(session, "Missing isolated Codex history");
    log("complete", { bytes });
    await type("/exit");
    await wait(600);
    await keyboard().press("Enter");
    await wait(1000);
  } catch (error) {
    const text = await rows()
      .textContent({ timeout: 2500 })
      .catch(() => "");
    log("failure", {
      indicators: text
        .match(
          /trust|sign in|login|sandbox|reconnect|quota|error|retry|OpenAI Codex|update|TUI-\d+|Pasted text|unavailable|unauthorized|model|limit|approval|continue|keyboard|permission|for shortcuts|confirm|upgrade|welcome|install|select|failed|project|directory|Not now/gi,
        )
        ?.slice(-18),
      length: text.length,
    });
    throw error;
  }
}
