import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { expect } from "@playwright/test";

// Exercise the real interactive editor, without the raw-mode PTY fixture.
export function inlineCommands(station, getViewer) {
  const { page, dir } = station;
  const home = path.join(dir, "home");
  const win = process.platform === "win32";
  const rows = (p) => p.locator(".xterm-rows");
  const line = (p) =>
    p.locator(".xterm-rows > div").filter({ has: p.locator(".xterm-cursor") });
  const input = (p) => p.locator(".xterm-helper-textarea");
  const read = (file) =>
    fs.readFile(path.join(home, file), "utf8").then(
      (s) => s.replaceAll("\r", ""),
      () => "",
    );
  return {
    async inlineStart() {
      const identity = "QA_REMOTE_HOST";
      const shell = win ? "passport-bash" : "zsh";
      await fs.writeFile(path.join(home, "example-only.txt"), "file-ok\n");
      await fs.writeFile(
        path.join(home, win ? ".bash_profile" : ".zshrc"),
        "HISTFILE=/dev/null\n" +
          (win ? "" : "bindkey -e\n") +
          "PS1='qa> '\nprintf '%s\\n' '" +
          identity +
          " 작성 중'\n",
      );
      await page.evaluate(
        async ({ home, shell }) => {
          const b = await window.passport.call("bootstrap");
          const t = b.document.settings.terminal;
          Object.assign(t, {
            shell,
            cwd: home,
            inlineAutosuggestions: true,
            profileIds: ["qa-profile"],
          });
          t.profiles.push({
            id: "qa-profile",
            name: "QA",
            revision: 1,
            origin: "user",
            platforms: ["win32", "darwin"],
            shells: ["passport-bash", "zsh"],
            entries: [
              {
                kind: "env",
                name: "QA_MARK",
                value: "프로파일",
                overwrite: true,
              },
              {
                kind: "alias",
                name: "qaalias",
                command: "echo",
                args: ["ok"],
                overwrite: true,
              },
            ],
          });
          await window.passport.call("save", b.document);
        },
        { home, shell },
      );
      await page
        .getByRole("button", { name: "새 로컬 터미널", exact: true })
        .click();
      await expect(rows(page)).toContainText("qa>", { timeout: 30000 });
      await input(page).focus();
      await page.keyboard.type("echo history-ok >> result");
      await page.keyboard.press("Enter");
      await expect.poll(() => read("result")).toBe("history-ok\n");
      await expect(line(page)).toContainText(/qa>\s*$/);
      return identity;
    },
    async inlineEdit({ bash }) {
      const p = getViewer();
      await input(p).focus();
      const hint = bash ? p.locator(".remote-screen .readline-hint") : line(p);
      const type = async (text, suffix) => {
        await p.keyboard.type(text, { delay: 25 });
        await expect(hint).toContainText(suffix, { timeout: 8000 });
      };
      const accept = async (complete) => {
        await p.keyboard.press("ArrowRight");
        if (bash) await expect(hint).toHaveCount(0);
        await expect(line(p)).toContainText(complete);
      };
      const enter = async () => {
        await p.keyboard.press("Enter");
        await expect(line(p)).toContainText(/qa>\s*$/);
      };
      await type("cat exa", "mple-only.txt");
      if (bash) {
        await expect(rows(p)).not.toContainText("example-only.txt");
        await p.keyboard.press("ArrowLeft");
        await expect(hint).toHaveCount(0);
        await p.keyboard.press("ArrowRight");
        await expect(hint).toHaveText("mple-only.txt");
      }
      await accept("cat example-only.txt");
      await p.keyboard.type(" > file");
      await enter();
      await type("echo hist", "ory-ok >> result");
      await accept("echo history-ok >> result");
      await enter();
      // Enter on its own executes only the typed prefix in either editor.
      await type("echo hist", "ory-ok >> result");
      await enter();
      await expect(
        rows(p)
          .locator(":scope > div")
          .filter({ hasText: /^hist\s*$/ }),
      ).toHaveCount(1);
      await p.keyboard.type("echo ac");
      await p.keyboard.press("ArrowLeft");
      await p.keyboard.type("b");
      await p.keyboard.press("ArrowRight");
      await p.keyboard.type("d > edited");
      await enter();
      await p.keyboard.type('echo "$QA_MARK" ');
      await p.keyboard.insertText("한글");
      await p.keyboard.type(" > korean");
      await enter();
      if (bash) {
        await type("qaal", "ias");
        await accept("qaalias");
        await p.keyboard.type(" > alias");
        await enter();
        await type("cat exa", "mple-only.txt");
      } else {
        await expect(p.locator(".readline-hint")).toHaveCount(0);
      }
    },
    async inlineCheck() {
      await expect.poll(() => read("file")).toBe("file-ok\n");
      await expect.poll(() => read("result")).toBe("history-ok\nhistory-ok\n");
      await expect.poll(() => read("edited")).toBe("abcd\n");
      await expect.poll(() => read("korean")).toBe("프로파일 한글\n");
      if (win) {
        await expect.poll(() => read("alias")).toBe("ok\n");
        await expect(page.locator(".readline-hint")).toHaveCount(0);
      }
    },
    async inlineRevoked() {
      await expect(getViewer().locator(".readline-hint")).toHaveCount(0);
    },
    async inlineLocal() {
      await input(page).focus();
      await expect(page.locator(".readline-hint")).toHaveText(
        "mple-only.txt > file",
      );
      await page.keyboard.press("ArrowRight");
      await expect(line(page)).toContainText("cat example-only.txt > file");
      await page.keyboard.press("Control+u");
      await expect(line(page)).toContainText(/qa>\s*$/);
    },
    async inlineResume() {
      const p = getViewer();
      await input(p).focus();
      await p.keyboard.press("Control+u");
      await expect(line(p)).toContainText(/qa>\s*$/);
      await p.keyboard.type("cat exa");
      // The earlier file command now matches history ahead of the filename.
      await expect(p.locator(".readline-hint")).toHaveText(
        "mple-only.txt > file",
      );
      await p.keyboard.press("ArrowRight");
      await expect(line(p)).toContainText("cat example-only.txt > file");
      await p.keyboard.press("Control+u");
      await expect(p.locator(".readline-hint")).toHaveCount(0);
    },
  };
}
