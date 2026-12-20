import { test, expect } from "@playwright/test";
import { randomUUID as id } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { reusableApp } from "../fixtures/reusable-app";
import { hostSchema, type Pane, type Workspace } from "../../src/shared/model";
import { LOCAL_HOST_ID } from "../../src/shared/advanced";
import { cloneWorkspaces } from "../../src/shared/workspace-templates";

const suite = reusableApp({ name: "workspace-identity", isolatedShell: true });
const local = (): Pane => ({
  kind: "pane",
  id: id(),
  hostId: LOCAL_HOST_ID,
  local: {
    shell: process.platform === "win32" ? "passport-bash" : "zsh",
    cwd: "",
  },
});
const split = (
  children: [Workspace["root"], Workspace["root"]],
): Workspace["root"] => ({
  kind: "split",
  id: id(),
  direction: "horizontal",
  ratio: 0.5,
  children,
});

test("plain terminals detect typed AI commands without notification or resume profiles", async () => {
  const { page, application, directory } = suite;
  const bin = path.join(directory, "plain-agent-bin");
  await fs.mkdir(bin);
  const script = path.join(bin, "plain-agent.cjs");
  await fs.writeFile(
    script,
    `
if (process.argv.includes('--version')) { console.log('plain agent fixture'); process.exit(0); }
process.stdin.setRawMode(true);
process.stdin.resume();
process.stdin.on('data', data => { if (data.includes(3)) process.exit(0); });
console.log('PLAIN_AGENT_READY_' + process.argv[2] + ' ' + JSON.stringify(process.argv.slice(3)));
`,
  );
  const quote = (text: string) => "'" + text.replaceAll("'", "'\"'\"'") + "'";
  for (const agent of ["codex", "claude"])
    await fs.writeFile(
      path.join(bin, agent + (process.platform === "win32" ? ".cmd" : "")),
      process.platform === "win32"
        ? `@"${process.execPath}" "${script}" ${agent} %*\r\n`
        : `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} ${agent} "$@"\n`,
      { mode: 0o755 },
    );
  const previousEnvironment = await application.evaluate(({}, bin) => {
    const previous = {
      PATH: process.env.PATH,
      ZDOTDIR: process.env.ZDOTDIR,
      LANG: process.env.LANG,
      LC_ALL: process.env.LC_ALL,
    };
    process.env.PATH =
      bin + (process.platform === "win32" ? ";" : ":") + previous.PATH;
    // A user's zsh startup (for example nvm) may put a real AI CLI before
    // the fixture. Isolate shell startup without changing Electron's HOME.
    if (process.platform === "darwin") {
      process.env.ZDOTDIR = bin;
      process.env.LANG = "en_US.UTF-8";
      process.env.LC_ALL = "en_US.UTF-8";
    }
    return previous;
  }, bin);
  try {
    for (const shell of process.platform === "win32"
      ? (["pwsh", "windows-powershell", "cmd", "passport-bash"] as const)
      : (["zsh", "bash"] as const)) {
      await page.evaluate(async (shell) => {
        const boot = await window.passport.call("bootstrap", undefined);
        if (!boot.shells.some((s) => s.id === shell && s.available))
          throw new Error(`Required shell unavailable: ${shell}`);
        boot.document.settings.terminal.shell = shell;
        boot.document.settings.terminal.profileIds = [];
        boot.document.settings.notifications.codex = false;
        boot.document.settings.notifications.claude = false;
        boot.document.settings.sessionResume = false;
        await window.passport.call("save", boot.document);
      }, shell);
      await page
        .getByRole("button", { name: "새 로컬 터미널", exact: true })
        .click();
      const prompt = shell.includes("bash")
        ? /\$\s*$/
        : shell === "zsh"
          ? /[%#]\s*$/
          : />\s*$/;
      await expect(
        page.locator(".view:not([hidden]) .xterm-rows"),
      ).toContainText(prompt);
      const area = page
        .locator(".view:not([hidden]) .xterm-helper-textarea")
        .first();
      const tab = page.locator(".workspace-tab.active");
      for (const agent of ["codex", "claude"] as const) {
        await area.focus();
        await page.keyboard.type(`${agent} "space 한글"`);
        await page.keyboard.press("Enter");
        await expect(tab.locator(`.local-icon.${agent}`)).toBeVisible();
        await expect(
          page.locator(".view:not([hidden]) .xterm-rows"),
        ).toContainText(`PLAIN_AGENT_READY_${agent} ["space 한글"]`);
        // The real PTY sends Ctrl+C to a raw-mode CLI; the shell must survive.
        await page.keyboard.press("Control+c");
        await expect(
          tab.locator(".local-icon"),
          `${shell} ${agent} exits on Ctrl+C`,
        ).toHaveCount(0);
        await expect(
          page.locator(".view:not([hidden]) .xterm-rows"),
        ).toContainText(prompt);
      }
      expect(
        await page.evaluate(() =>
          window.passport.call("activity.list", undefined),
        ),
      ).toEqual([]);
      await page.evaluate(async () => {
        const boot = await window.passport.call("bootstrap", undefined);
        boot.document.workspaces = [];
        await window.passport.call("save", boot.document);
      });
      await expect(page.locator(".workspace-tab")).toHaveCount(0);
    }
  } finally {
    await application.evaluate(({}, previous) => {
      for (const name of ["PATH", "ZDOTDIR", "LANG", "LC_ALL"] as const) {
        if (previous[name] === undefined) delete process.env[name];
        else process.env[name] = previous[name];
      }
    }, previousEnvironment);
  }
});

test("live pane paths follow plain shells, profile shortcuts and Codex independently", async () => {
  const { page, directory } = suite;
  const root = await fs.realpath(directory);
  const win = process.platform === "win32";
  const bin = path.join(root, "path-bin");
  const project = "한글 & project";
  const folder = path.join(root, project);
  const agent = path.join(folder, "agent");
  await fs.mkdir(bin);
  await fs.mkdir(agent, { recursive: true });
  const script = path.join(bin, "fixture.cjs");
  await fs.writeFile(
    script,
    `
const fs = require("node:fs"), path = require("node:path");
if (process.argv.includes("--version")) { console.log("fixture"); process.exit(0); }
const args = process.argv.slice(2);
if (!["--profile work -C agent", "--profile work --cd=agent"].includes(args.join(" "))) process.exit(2);
process.chdir(args.at(-1).replace(/^--cd=/, ""));
fs.writeFileSync(path.join(__dirname, "running"), process.cwd());
const end = Date.now() + 15000;
setInterval(() => {
  if (!fs.existsSync(path.join(__dirname, "running")) || Date.now() > end) process.exit(0);
}, 50);
`,
  );
  await fs.writeFile(
    path.join(bin, win ? "codex.cmd" : "codex"),
    win
      ? `@"${process.execPath}" "${script}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`,
    { mode: 0o755 },
  );
  for (const shell of win
    ? (["cmd", "pwsh", "windows-powershell", "passport-bash"] as const)
    : (["zsh", "bash"] as const)) {
    await test.step(shell, async () => {
      const plain = local(),
        custom = local();
      plain.local = { shell, cwd: root, profiles: { mode: "none", ids: [] } };
      custom.local = { shell, cwd: root };
      const workspace = { id: id(), name: shell, root: split([plain, custom]) };
      await page.evaluate(
        async ({ workspace, shell, bin, project, plain, custom }) => {
          const b = await window.passport.call("bootstrap", undefined);
          const settings = b.document.settings;
          settings.sessionResume = false;
          settings.notifications.codex = false;
          settings.terminal.profiles = [
            {
              id: "path-probe",
              name: "Project",
              revision: 1,
              origin: "user",
              platforms: ["win32", "darwin"],
              shells: [shell],
              entries: [
                { kind: "path", value: bin, position: "prepend" },
                {
                  kind: "alias",
                  name: "jump",
                  command:
                    shell === "pwsh" || shell === "windows-powershell"
                      ? "Set-Location"
                      : "cd",
                  args: [project],
                  overwrite: true,
                },
                {
                  kind: "alias",
                  name: "projectai",
                  command: "codex",
                  args: ["--profile", "work", "-C", "agent"],
                  overwrite: true,
                },
              ],
            },
          ];
          settings.terminal.profileIds = ["path-probe", "ai-notifications"];
          b.document.workspaces = [workspace];
          await window.passport.call("save", b.document);
          for (const pane of [plain, custom])
            await window.passport.call("session.connect", {
              id: pane.id,
              hostId: pane.hostId,
            });
        },
        { workspace, shell, bin, project, plain, custom },
      );
      await page.locator(".workspace-select").click();
      const state = async (pane: Pane) =>
        page.evaluate(
          async (id) =>
            (
              await window.passport.call("bootstrap", undefined)
            ).sessionStates.find((s) => s.id === id),
          pane.id,
        );
      const input = (pane: Pane, data: string) =>
        page.evaluate((args) => window.passport.call("session.input", args), {
          id: pane.id,
          data: data + "\r",
        });
      const header = (pane: Pane) =>
        page.locator(`[data-pane-id="${pane.id}"] .pane-title span`);
      for (const pane of [plain, custom])
        await expect
          .poll(async () => (await state(pane))?.currentCwd, { timeout: 15000 })
          .toBe(root);
      await input(plain, "pushd path-bin");
      await expect(header(plain)).toHaveText(bin);
      await input(custom, "jump");
      await expect(header(custom)).toHaveText(folder);
      await expect(header(custom)).toHaveAttribute("title", folder);
      await input(custom, "cd nonexistent-folder");
      const running = path.join(bin, "running");
      for (const command of ["projectai", "codex --profile work --cd=agent"]) {
        await input(custom, command);
        await expect
          .poll(() => fs.readFile(running, "utf8").catch(() => ""))
          .toBe(agent);
        await expect(header(custom)).toHaveText(agent);
        expect((await state(custom))?.environment?.cwd).toBe(root);
        await expect(header(plain)).toHaveText(bin);
        await fs.unlink(running);
        await expect(header(custom)).toHaveText(folder);
      }
      await input(plain, "popd");
      await expect(header(plain)).toHaveText(root);
      await page.evaluate(async () => {
        const b = await window.passport.call("bootstrap", undefined);
        b.document.workspaces = [];
        await window.passport.call("save", b.document);
      });
      await expect(page.locator(".workspace-tab")).toHaveCount(0);
    });
  }
});

test("AI tab icons follow live runs while manual choices templates and window moves preserve identity", async () => {
  const { page, application, directory } = suite;
  const bin = path.join(await fs.realpath(directory), "identity-bin");
  await fs.mkdir(bin);
  const script = path.join(bin, "agent.cjs");
  await fs.writeFile(
    script,
    `
const net = require('node:net');
if (process.argv.includes('--version')) { console.log('identity fixture'); process.exit(0); }
const agent = process.argv[2];
console.log('IDENTITY_READY_' + agent);
process.stdin.setEncoding('utf8');
process.stdin.on('data', data => {
  if (data.includes('exit')) process.exit(0);
  if (data.includes('complete')) {
    const socket = net.createConnection(process.env.PASSPORT_ENDPOINT, () =>
      socket.end(JSON.stringify({
        token: process.env.PASSPORT_TOKEN,
        generation: process.env.PASSPORT_GENERATION,
        agentRun: process.env.PASSPORT_AGENT_RUN,
        source: agent, event: 'completed', cwd: __dirname
      }) + '\\n'));
    socket.on('error', error => { throw error; });
    socket.on('close', () => console.log('IDENTITY_WAITING'));
    socket.resume();
  }
});
`,
  );
  const quote = (text: string) => "'" + text.replaceAll("'", "'\"'\"'") + "'";
  for (const agent of ["codex", "claude"])
    await fs.writeFile(
      path.join(bin, agent + (process.platform === "win32" ? ".cmd" : "")),
      process.platform === "win32"
        ? `@"${process.execPath}" "${script}" ${agent} %*\r\n`
        : `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} ${agent} "$@"\n`,
      { mode: 0o755 },
    );
  const pane = local();
  const workspace: Workspace = { id: id(), name: "AI 아이콘", root: pane };
  await page.evaluate(
    async ({ workspace, bin }) => {
      const boot = await window.passport.call("bootstrap", undefined);
      boot.document.settings.sessionResume = false;
      boot.document.settings.notifications.codex = false;
      boot.document.settings.notifications.claude = false;
      boot.document.settings.notifications.desktop = "off";
      boot.document.settings.terminal.profiles.push({
        id: "identity-path",
        name: "Identity fixture",
        revision: 1,
        origin: "user",
        platforms: ["darwin", "win32"],
        shells: ["zsh", "passport-bash"],
        entries: [{ kind: "path", value: bin, position: "prepend" }],
      });
      boot.document.settings.terminal.profileIds = ["identity-path"];
      boot.document.workspaces = [workspace];
      await window.passport.call("save", boot.document);
    },
    { workspace, bin },
  );
  const tab = page.locator(".workspace-tab");
  const input = (data: string) =>
    page.evaluate(
      ({ id, data }) => window.passport.call("session.input", { id, data }),
      { id: pane.id, data },
    );
  for (const agent of ["codex", "claude"] as const) {
    await page.evaluate(
      async ({ pane, agent }) => {
        const boot = await window.passport.call("bootstrap", undefined);
        boot.document.workspaces[0].root = {
          ...pane,
          local: { ...pane.local!, agent },
        };
        boot.document.workspaces[0].icon = undefined;
        await window.passport.call("save", boot.document);
        await window.passport.call("session.connect", {
          id: pane.id,
          hostId: pane.hostId,
        });
      },
      { pane, agent },
    );
    await tab.locator(".workspace-select").click();
    await expect(page.locator(".xterm-rows")).toContainText(
      `IDENTITY_READY_${agent}`,
    );
    await expect(tab.locator(`.local-icon.${agent}`)).toBeVisible();
    await input("complete\r");
    await expect(page.locator(".xterm-rows")).toContainText("IDENTITY_WAITING");
    await expect(page.locator(".pane-title span")).toHaveText(bin);
    await expect(tab.locator(`.local-icon.${agent}`)).toBeVisible();
    await page.reload();
    // Renderer navigation deliberately releases connections in Passport.
    await expect(tab.locator(".local-icon")).toHaveCount(0);
    await page.evaluate(
      (pane) =>
        window.passport.call("session.connect", {
          id: pane.id,
          hostId: pane.hostId,
        }),
      pane,
    );
    await expect(tab.locator(`.local-icon.${agent}`)).toBeVisible();
    await expect(page.locator(".xterm-rows")).toContainText(
      `IDENTITY_READY_${agent}`,
    );
    await input("complete\r");
    await expect(page.locator(".pane-title span")).toHaveText(bin);
    await page.getByRole("button", { name: "탭 설정", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "작업 탭 편집" });
    await expect(
      editor.getByLabel("탭 미리보기").locator(`.local-icon.${agent}`),
    ).toBeVisible();
    await editor
      .getByRole("button", { name: "터미널 아이콘", exact: true })
      .click();
    await editor.getByRole("button", { name: "적용", exact: true }).click();
    await expect(tab.locator(".local-icon")).toHaveCount(0);
    await page.getByRole("button", { name: "탭 설정", exact: true }).click();
    await editor
      .getByRole("button", { name: "자동 · 첫 번째 패널", exact: true })
      .click();
    await editor.getByLabel("작업 탭 이름").fill("이름을 바꾼 AI");
    await editor.getByRole("button", { name: "적용", exact: true }).click();
    await expect(tab.locator(`.local-icon.${agent}`)).toBeVisible();
    await page.evaluate(async (extra) => {
      const boot = await window.passport.call("bootstrap", undefined);
      const workspace = boot.document.workspaces[0];
      workspace.color = "#14b8a6";
      workspace.root = {
        kind: "split",
        id: crypto.randomUUID(),
        direction: "horizontal",
        ratio: 0.5,
        children: [workspace.root, extra],
      };
      await window.passport.call("save", boot.document);
    }, local());
    await expect(tab.locator(".local-icon")).toHaveCount(0);
    await page.evaluate(async () => {
      const boot = await window.passport.call("bootstrap", undefined);
      const workspace = boot.document.workspaces[0];
      if (workspace.root.kind === "split")
        workspace.root = workspace.root.children[0];
      await window.passport.call("save", boot.document);
    });
    await expect(tab.locator(`.local-icon.${agent}`)).toBeVisible();
    await page.getByRole("button", { name: "템플릿", exact: true }).click();
    await page.getByRole("button", { name: "탭 저장", exact: true }).click();
    await page.getByRole("dialog").getByRole("textbox").fill(`저장 ${agent}`);
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(
      page.locator(".workspace-template-row .local-icon"),
    ).toHaveCount(0);
    const boot = await page.evaluate(() =>
      window.passport.call("bootstrap", undefined),
    );
    expect(
      boot.document.workspaceTemplates.every((t) => !t.workspaces[0].icon),
    ).toBe(true);
    expect(boot.sessionStates.find((s) => s.id === pane.id)?.activeAgent).toBe(
      agent,
    );
    expect(
      await page.evaluate(() =>
        window.passport.call("activity.list", undefined),
      ),
    ).toEqual([]);
    const nextWindow = application.waitForEvent("window");
    await page.evaluate(
      (workspaceId) => window.passport.call("window.move", { workspaceId }),
      workspace.id,
    );
    const target = await nextWindow;
    await expect(
      target.locator(`.workspace-tab .local-icon.${agent}`),
    ).toBeVisible();
    await expect(target.locator(".pane-title span")).toHaveText(bin);
    await target.evaluate(
      ({ workspaceId, target }) =>
        window.passport.call("window.move", { workspaceId, target }),
      { workspaceId: workspace.id, target: boot.windowId },
    );
    await expect(tab.locator(`.local-icon.${agent}`)).toBeVisible();
    await expect(page.locator(".pane-title span")).toHaveText(bin);
    await target.close();
    if (agent === "codex") {
      await input("exit\r");
      await expect(tab.locator(".local-icon")).toHaveCount(0);
      await expect
        .poll(
          async () =>
            (
              await page.evaluate(() =>
                window.passport.call("bootstrap", undefined),
              )
            ).sessionStates.find((s) => s.id === pane.id)?.status,
        )
        .toBe("connected");
    }
    await page.evaluate(
      (id) => window.passport.call("session.close", { id }),
      pane.id,
    );
    await expect(tab.locator(".local-icon")).toHaveCount(0);
  }
});

test("template cards combine saved marks layout previews and accurate wrapping composition tags", async () => {
  const { page, application } = suite;
  const hosts = ["VTM", "TI"].map((name) =>
    hostSchema.parse({
      id: id(),
      name,
      address: "localhost",
      username: "tester",
    }),
  );
  const remote = (hostId: string): Pane => ({ kind: "pane", id: id(), hostId });
  const workspaces: Workspace[] = [
    {
      id: id(),
      name: "Agent Build",
      color: "#14b8a6",
      icon: { kind: "local", local: "codex" },
      root: split([
        remote(hosts[0].id),
        split([remote(hosts[0].id), remote(hosts[1].id)]),
      ]),
    },
    {
      id: id(),
      name: "개발 [VTM, TI]",
      color: "#d6a755",
      icon: { kind: "local", local: "package" },
      root: split([remote(hosts[0].id), remote(hosts[1].id)]),
    },
    {
      id: id(),
      name: "혼합 작업 · 긴 이름에서도 구성 태그가 카드 안에서 자연스럽게 이어집니다",
      icon: { kind: "emoji", value: "🛠️" },
      root: split([split([remote(hosts[0].id), remote(hosts[0].id)]), local()]),
    },
    { id: id(), name: "로컬 전용", root: local() },
  ];
  const templates = workspaces.map((workspace) => ({
    id: id(),
    name: workspace.name,
    ...cloneWorkspaces([workspace], workspace.id, "", id),
  }));
  await page.evaluate(
    async ({ hosts, templates }) => {
      const boot = await window.passport.call("bootstrap", undefined);
      boot.document.hosts = hosts;
      boot.document.workspaceTemplates = templates;
      await window.passport.call("save", boot.document);
    },
    { hosts, templates },
  );
  await page.getByRole("button", { name: "템플릿", exact: true }).click();
  const cards = page.locator(".workspace-template-row");
  await expect(cards.nth(0).locator(".template-tag")).toHaveText([
    "SSH 3",
    "호스트 2",
  ]);
  await expect(cards.nth(0).locator(".local-icon.codex")).toBeVisible();
  await expect(cards.nth(0).locator(".workspace-extra")).toHaveText("+2");
  await expect(cards.nth(1).locator(".local-icon.package")).toBeVisible();
  await expect(cards.nth(1).locator(".template-preview-pane")).toHaveCount(2);
  await expect(cards.nth(2).locator(".template-tag")).toHaveText([
    "SSH 2",
    "호스트 1",
    "로컬 1",
  ]);
  await expect(cards.nth(2).locator(".workspace-emoji")).toHaveText("🛠️");
  await expect(cards.nth(3).locator(".template-tag")).toHaveText(["로컬 1"]);
  await expect(cards.nth(3).locator(".workspace-extra")).toHaveCount(0);
  for (const mode of ["dark", "light"] as const) {
    await page.evaluate(async (mode) => {
      const boot = await window.passport.call("bootstrap", undefined);
      boot.document.settings.colorMode = mode;
      await window.passport.call("save", boot.document);
    }, mode);
    for (const width of [1100, 1024]) {
      await application.evaluate(
        ({ BrowserWindow }, width) =>
          BrowserWindow.getAllWindows()[0].setContentSize(width, 760),
        width,
      );
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
      await expect
        .poll(() =>
          cards.evaluateAll((elements) =>
            elements.every((el) => el.scrollWidth <= el.clientWidth),
          ),
        )
        .toBe(true);
      for (const tag of await page.locator(".template-tag").all()) {
        const box = await tag.boundingBox();
        const card = await tag.locator("xpath=ancestor::section").boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(card!.x + card!.width);
      }
      await page.screenshot({
        path: test.info().outputPath(`templates-${mode}-${width}.png`),
      });
    }
  }
  await page.reload();
  await page.getByRole("button", { name: "템플릿", exact: true }).click();
  await expect(cards.nth(1).locator(".local-icon.package")).toBeVisible();
  await page
    .getByRole("button", { name: "개발 [VTM, TI] 배치만 열기", exact: true })
    .click();
  await expect(
    page.locator(".workspace-tab .local-icon.package"),
  ).toBeVisible();
  const boot = await page.evaluate(() =>
    window.passport.call("bootstrap", undefined),
  );
  expect(boot.document.workspaces[0].color).toBe("#d6a755");
  expect(boot.sessionStates).toEqual([]);
});
