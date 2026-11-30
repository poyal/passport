import { test, expect } from "@playwright/test";
import { reusableApp } from "../fixtures/reusable-app";

const suite = reusableApp({
  name: "prompt-edit",
  env: { HISTFILE: "/dev/null" },
});

test("native shell editors delete and position the cursor in the real draft", async () => {
  test.setTimeout(120000);
  const { page } = suite;
  const shells =
    process.platform === "darwin"
      ? (["zsh", "bash"] as const)
      : (["passport-bash", "pwsh", "windows-powershell"] as const);
  await suite.application.evaluate(({ app }, directory) => {
    Object.assign(process.env, {
      HOME: directory,
      ZDOTDIR: directory,
    });
    if (process.platform !== "win32") return;
    // PSReadLine uses the Windows known folder even when APPDATA is overridden.
    // Set its history path before the first read, as in terminal-startup.test.ts.
    const require = process
      .getBuiltinModule("node:module")!
      .createRequire(app.getAppPath() + "/package.json");
    const pty: typeof import("node-pty") = require("node-pty");
    const spawn = pty.spawn;
    pty.spawn = (file, args, options) => {
      if (Array.isArray(args) && /(?:pwsh|powershell)\.exe$/i.test(file)) {
        const command = args.indexOf("-Command") + 1;
        if (!command)
          throw new Error("Expected the PowerShell editor startup command");
        args = [...args];
        args[command] =
          "Import-Module PSReadLine; Set-PSReadLineOption -HistorySavePath '" +
          directory.replaceAll("'", "''") +
          "/history.txt'; " +
          args[command];
        args.unshift("-NoProfile");
      }
      return spawn(file, args, options);
    };
  }, suite.directory);
  const modes = shells.map((shell) => ({ shell, suggestions: false }));
  modes.unshift({ shell: shells[0], suggestions: true });
  for (const { shell, suggestions } of modes) {
    await test.step(
      shell + (suggestions ? " with suggestions" : ""),
      async () => {
        await page.evaluate(
          async ({ shell, suggestions }) => {
            const b = await window.passport.call("bootstrap", undefined);
            b.document.settings.terminal.shell = shell;
            b.document.settings.terminal.profileIds = [];
            b.document.settings.terminal.inlineAutosuggestions = suggestions;
            const keys =
              b.document.settings.shortcuts[
                b.platform === "darwin" ? "darwin" : "win32"
              ];
            keys.deleteToLineStart = ["Ctrl+F8"];
            keys.clearPrompt = ["Ctrl+F7"];
            await window.passport.call("save", b.document);
          },
          { shell, suggestions },
        );
        await page
          .getByRole("button", { name: "새 로컬 터미널", exact: true })
          .first()
          .click();
        const pane = page.locator(".view:not([hidden]) .terminal-pane").last();
        await expect
          .poll(() =>
            pane.evaluate(
              async (el) =>
                (
                  await window.passport.call("bootstrap", undefined)
                ).sessionStates.find(
                  (s) => s.id === el.getAttribute("data-pane-id"),
                )?.environment?.shell,
            ),
          )
          .toBe(shell);
        const screen = pane.locator(".xterm-screen");
        const rows = screen.locator(".xterm-rows > div");
        const textarea = pane.locator("textarea.xterm-helper-textarea");
        const menu = page.getByRole("menuitem", { name: "입력 전체 지우기" });
        const clearViaMenu = async () => {
          await expect(async () => {
            await textarea.press("Shift+F10");
            try {
              await expect(menu).toBeEnabled({ timeout: 400 });
            } catch (e) {
              await page.keyboard.press("Escape");
              throw e;
            }
          }).toPass({ timeout: 15000 });
          await menu.click();
        };
        await clearViaMenu();
        const send = (data: string) =>
          pane.evaluate(async (el, data) => {
            await window.passport.call("session.input", {
              id: el.getAttribute("data-pane-id")!,
              data,
            });
          }, data);
        await send("echo '가나다라'");
        const draft = rows.filter({
          has: page.locator(".xterm-cursor"),
          hasText: "가나다라'",
        });
        await expect(draft).toBeVisible();
        // Hit the second cell of 다. Browser ranges work across syntax-coloured spans.
        const point = await draft.evaluate((el) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const i = node.textContent!.indexOf("다");
            if (i < 0) continue;
            const range = document.createRange();
            range.setStart(node, i);
            range.setEnd(node, i + 1);
            const box = range.getBoundingClientRect();
            return {
              x: box.left + box.width * 0.75,
              y: box.top + box.height / 2,
            };
          }
          throw new Error("Missing wide character");
        });
        await page.keyboard.down("Alt");
        try {
          await page.mouse.click(point.x, point.y);
        } finally {
          await page.keyboard.up("Alt");
        }
        await expect(screen.locator(".xterm-cursor")).toHaveText("다");
        await textarea.press("X");
        await textarea.press("Enter");
        await expect(rows.filter({ hasText: /^가나X다라\s*$/ })).toHaveCount(1);

        const ps = shell === "pwsh" || shell === "windows-powershell";
        // Quoted insertion is supported in old macOS Bash without bracketed paste.
        const multiline = async () => {
          await expect(
            rows.filter({ has: page.locator(".xterm-cursor") }),
          ).toContainText(/[$%#>]\s*$/);
          if (ps) {
            await send("echo '첫째 줄\r가나다라'");
          } else if (shell === "bash") {
            await send("echo '첫째 줄\x16\n가나다라'");
          } else {
            await send("\x1b[200~echo '첫째 줄\n가나다라'\x1b[201~");
          }
          await expect(
            rows.filter({ has: page.locator(".xterm-cursor") }),
          ).toContainText("가나다라");
        };
        await multiline();
        await send("\x1b[D".repeat(3));
        await textarea.press("Control+F8");
        await textarea.press(
          suggestions && shell === "passport-bash" ? "Control+j" : "Enter",
        );
        await expect
          .poll(async () => (await rows.allTextContents()).join("\n"))
          .toMatch(/^다라\s*$/m);
        await expect(rows.filter({ hasText: /^첫째 줄\s*$/ })).toHaveCount(1);

        await multiline();
        await clearViaMenu();
        await send("echo MENU-CLEARED");
        await textarea.press("Enter");
        await expect
          .poll(async () => (await rows.allTextContents()).join("\n"))
          .toMatch(/^MENU-CLEARED\s*$/m);
        await send("garbage ");
        await expect(
          rows.filter({ has: page.locator(".xterm-cursor") }),
        ).toContainText("garbage");
        await textarea.press("Control+F7");
        await send("echo KEY-CLEARED");
        await textarea.press("Enter");
        await expect(rows.filter({ hasText: /^KEY-CLEARED\s*$/ })).toHaveCount(
          1,
        );
      },
    );
  }
});
