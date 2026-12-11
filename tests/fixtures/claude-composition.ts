import { expect, type Page } from "@playwright/test";

// Exercise Chromium's composition path in a hidden Mac window. AppKit's
// two-set keyboard needs a separate test with a native input context.
export async function verifyClaudeComposition(
  page: Page,
  histories: () => string[],
  capture: (phase: string, image: Buffer) => Promise<void>,
) {
  const terminal = page.locator(".view:not([hidden]) .xterm").last();
  const keyboard = terminal.locator(".xterm-helper-textarea");
  const preedit = terminal.locator(".composition-view.active");
  const lines = terminal.locator(".xterm-rows > div");
  await keyboard.focus();
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const [jamo, syllable] of [
      ["ㅇ", "이"],
      ["ㄱ", "거"],
    ]) {
      for (const text of [jamo, syllable]) {
        await cdp.send("Input.imeSetComposition", {
          text,
          selectionStart: text.length,
          selectionEnd: text.length,
        });
        await expect(preedit).toHaveText(text);
      }
      if (syllable === "거") {
        const first = lines.filter({ hasText: /^\s*❯\s*이\s*$/u }).last();
        await expect(first).toBeVisible();
        // Compare the actual preedit overlay with the right edge of the
        // committed Hangul syllable. Both strings can be right but overlap.
        await expect
          .poll(() =>
            first.evaluate((line) => {
              const overlay = line
                .closest(".xterm")
                ?.querySelector(".composition-view.active");
              if (!overlay) return false;
              const walker = document.createTreeWalker(
                line,
                NodeFilter.SHOW_TEXT,
              );
              while (walker.nextNode()) {
                const node = walker.currentNode;
                const offset = node.textContent?.indexOf("이") ?? -1;
                if (offset < 0) continue;
                const range = document.createRange();
                range.setStart(node, offset);
                range.setEnd(node, offset + 1);
                const cell = range.getBoundingClientRect();
                const ime = overlay.getBoundingClientRect();
                return (
                  Math.abs(ime.left - cell.right) <= 2 &&
                  ime.top < cell.bottom &&
                  ime.bottom > cell.top
                );
              }
              return false;
            }),
          )
          .toBe(true);
        await capture("composing", await terminal.screenshot());
      }
      await cdp.send("Input.insertText", { text: syllable });
      await expect(preedit).toHaveCount(0);
    }
    await cdp.send("Input.insertText", { text: " " });
    await expect(
      lines.filter({ hasText: /^\s*❯\s*이거\s*$/u }).last(),
    ).toBeVisible();
    await capture("committed", await terminal.screenshot());
  } finally {
    await cdp.detach();
  }
  const before = histories().length;
  await keyboard.press("Enter");
  await expect
    .poll(
      () =>
        histories()
          .slice(before)
          .some((history) => {
            const messages = JSON.parse(history) as {
              role: string;
              content: string | { type: string; text?: string }[];
            }[];
            const message = messages.at(-1);
            if (message?.role !== "user") return false;
            const text =
              typeof message.content === "string"
                ? message.content
                : message.content
                    .filter((part) => part.type === "text")
                    .map((part) => part.text)
                    .join("");
            return text.trimEnd() === "이거";
          }),
      { timeout: 15000 },
    )
    .toBe(true);
}
