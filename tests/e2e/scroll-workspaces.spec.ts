import { electron } from "../../scripts/e2e-electron.mjs";
import {
  test,
  expect,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { hostSchema, type Workspace } from "../../src/shared/model";
import { panes } from "../../src/shared/layout";
import { cloneWorkspaces } from "../../src/shared/workspace-templates";
import { closeCleanly } from "../fixtures/electron-exit";
import { sshFixture } from "../fixtures/ssh-server";

let application: ElectronApplication,
  page: Page,
  directory: string,
  server: Awaited<ReturnType<typeof sshFixture>>;
const errors: string[] = [];
const hostId = randomUUID(),
  profileId = randomUUID();
const original: Workspace[] = [
  {
    id: randomUUID(),
    name: "Build servers",
    root: {
      kind: "split",
      id: randomUUID(),
      direction: "horizontal",
      ratio: 0.32,
      children: [
        { kind: "pane", id: randomUUID(), hostId },
        { kind: "pane", id: randomUUID(), hostId },
      ],
    },
  },
  {
    id: randomUUID(),
    name: "Monitoring",
    root: { kind: "pane", id: randomUUID(), hostId },
  },
];
const launch = async () => {
  application = await electron.launch({
    executablePath: process.env.PASSPORT_E2E_EXECUTABLE,
    args: process.env.PASSPORT_E2E_EXECUTABLE ? [] : ["."],
    env: {
      ...process.env,
      PASSPORT_DATA_DIR: path.join(directory, "data"),
      PASSPORT_DISABLE_UPDATE_CHECK: "1",
    },
  });
  page = await application.firstWindow();
  await page.getByRole("button", { name: "호스트", exact: true }).click();
  page.on("pageerror", (e) => errors.push(e.message));
  await expect(page.locator(".hosts-view")).toBeVisible();
  await application.evaluate(({ safeStorage, dialog }) => {
    safeStorage.isEncryptionAvailable = () => true;
    safeStorage.encryptString = (text) => Buffer.from(text);
    safeStorage.decryptString = (buffer) => buffer.toString();
    dialog.showMessageBox = async () => ({
      response: 1,
      checkboxChecked: false,
    });
  });
};
const resize = async (width: number, height: number) => {
  await application.evaluate(
    ({ BrowserWindow }, [width, height]) =>
      BrowserWindow.getAllWindows()[0].setSize(width, height),
    [width, height],
  );
};
test.beforeAll(async () => {
  directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "passport-scroll-workspaces-"),
  );
  server = await sshFixture(directory);
  await Promise.all(
    Array.from({ length: 160 }, (_, i) =>
      fs.writeFile(
        path.join(directory, `entry-${String(i).padStart(3, "0")}.txt`),
        "fixture",
      ),
    ),
  );
  await launch();
  const host = hostSchema.parse({
    id: hostId,
    name: "Fixture CentOS",
    address: "127.0.0.1",
    port: server.port,
    username: "tester",
    authId: profileId,
  });
  await page.evaluate(
    async ({ host, profileId, original }) => {
      await window.passport.call("auth.save", {
        id: profileId,
        name: "Fixture credentials",
        username: "tester",
        secret: {
          type: "password",
          password: "test-only-password",
          privateKey: "",
          passphrase: "",
        },
      });
      const { document } = await window.passport.call("bootstrap", undefined);
      document.hosts = [
        host,
        ...Array.from({ length: 100 }, (_, i) => ({
          ...host,
          id: crypto.randomUUID(),
          name: `Fixture Linux ${String(i).padStart(3, "0")}`,
        })),
      ];
      document.workspaces = original;
      document.settings.confirmNewHostKeys = false;
      await window.passport.call("save", document);
    },
    { host, profileId, original },
  );
  await application.evaluate(async ({ app }) => {
    const { createRequire } = process.getBuiltinModule(
        "module",
      ) as typeof import("node:module"),
      fs = process.getBuiltinModule("fs") as typeof import("node:fs"),
      path = process.getBuiltinModule("path") as typeof import("node:path"),
      { randomUUID } = process.getBuiltinModule(
        "crypto",
      ) as typeof import("node:crypto");
    const require = createRequire(path.join(app.getAppPath(), "package.json"));
    const Database = require("better-sqlite3");
    const directory = app.getPath("userData"),
      db = new Database(path.join(directory, "passport.sqlite"));
    const text = Array.from(
      { length: 2500 },
      (_, i) => `LOG LINE ${String(i).padStart(4, "0")} normal output 한글\r\n`,
    ).join("");
    for (let i = 0; i < 70; i++) {
      const id = randomUUID(),
        name = `Fixture server ${i} · tester@localhost`,
        started = Date.now() - i * 1000;
      fs.writeFileSync(path.join(directory, "logs", `${id}.log`), text);
      db.transaction(() => {
        db.prepare(
          "INSERT INTO session_logs(id,name,started,bytes) VALUES(?,?,?,?)",
        ).run(id, name, started, Buffer.byteLength(text));
        db.prepare(
          "INSERT INTO session_log_groups(id,name,started,next_ordinal) VALUES(?,?,?,1)",
        ).run(id, name, started);
        db.prepare(
          "INSERT INTO session_log_segments(id,group_id,ordinal,reason) VALUES(?,?,0,'start')",
        ).run(id, id);
      })();
    }
    db.close();
  });
});
test.afterAll(async () => {
  try {
    if (application) await closeCleanly(application);
  } finally {
    await server?.close();
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  }
});

test("file action triggers toggle, dismiss, restore focus and stay in bounds while scrolling", async ({}, info) => {
  await page.getByRole("button", { name: "파일", exact: true }).click();
  for (const label of ["왼쪽 경로", "오른쪽 경로"]) {
    await page.getByLabel(label).fill(directory);
    await page.getByLabel(label).press("Enter");
  }
  // Enter starts asynchronous disk reads. Assert the layout only after both
  // listings settle, including on an intermittently slow Windows filesystem.
  for (const label of ["왼쪽 파일 패널", "오른쪽 파일 패널"])
    await expect(page.getByRole("region", { name: label })).toHaveAttribute(
      "aria-busy",
      "false",
      { timeout: 30_000 },
    );
  await expect(
    page
      .locator(".file-panel")
      .first()
      .getByText("entry-159.txt", { exact: true }),
  ).toBeAttached();
  await expect(
    page
      .locator(".file-panel")
      .last()
      .getByText("entry-159.txt", { exact: true }),
  ).toBeAttached();
  for (const size of [
    [1024, 680],
    [1440, 900],
  ]) {
    await resize(size[0], size[1]);
    const heights = await page
      .locator(
        ".files-toolbar :is(button, select), .file-panel-header button, .path-toolbar :is(button, form)",
      )
      .evaluateAll((controls) =>
        controls.map((el) => el.getBoundingClientRect().height),
      );
    expect([...new Set(heights)]).toEqual([28]);
    for (const label of ["왼쪽 파일 패널", "오른쪽 파일 패널"]) {
      const panel = page.getByRole("region", { name: label }),
        trigger = panel.getByRole("button", { name: "작업", exact: true });
      await trigger.click();
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await trigger.click();
      await expect(page.getByRole("menu")).toHaveCount(0);
      await trigger.click();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await trigger.press("Enter");
      await expect(page.getByRole("menu")).toBeVisible();
      const rect = await page.getByRole("menu").boundingBox();
      expect(rect!.y + rect!.height).toBeLessThanOrEqual(
        await page.evaluate(() => innerHeight),
      );
      await page.locator(".files-toolbar").click();
      await expect(page.getByRole("menu")).toHaveCount(0);
      await trigger.click();
      await panel.locator(".file-table-scroll").evaluate((e) => {
        e.scrollTop += 100;
      });
      await expect(page.getByRole("menu")).toHaveCount(0);
    }
  }
  await page.screenshot({
    path: info.outputPath("file-panels.png"),
    animations: "disabled",
  });
});

test("log list and output fit and scroll independently at both themes and window sizes", async ({}, info) => {
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await page
    .locator(".settings-sidebar")
    .getByRole("button", { name: "세션 로그", exact: true })
    .click();
  await expect(page.locator(".log-list button")).toHaveCount(70);
  for (const mode of ["light", "dark"] as const) {
    await page.evaluate(async (mode) => {
      const { document } = await window.passport.call("bootstrap", undefined);
      document.settings.colorMode = mode;
      await window.passport.call("save", document);
    }, mode);
    for (const [width, height] of [
      [1024, 680],
      [1440, 900],
      [1920, 1200],
    ]) {
      await resize(width, height);
      await page.locator(".log-list").evaluate((e) => {
        e.scrollTop = 0;
      });
      await page.locator(".log-list button").first().click();
      await expect(page.locator(".log-reader pre")).toContainText(
        "LOG LINE 2499",
      );
      await expect
        .poll(() =>
          page.evaluate(() => {
            const list = document.querySelector(".log-list")!,
              reader = document.querySelector(".log-reader")!,
              output = reader.querySelector("pre")!,
              content = document.querySelector(".settings-content")!;
            const a = list.getBoundingClientRect(),
              b = reader.getBoundingClientRect(),
              status = document
                .querySelector(".app-status")!
                .getBoundingClientRect();
            const stacked = Math.abs(a.left - b.left) < 2;
            return {
              aligned: stacked
                ? a.bottom <= b.top
                : Math.abs(a.bottom - b.bottom) < 2,
              fitsWindow: a.bottom < status.top && b.bottom < status.top,
              usableHeight: a.height >= (stacked ? 80 : 200) && b.height > 200,
              readableOutput: output.clientHeight >= 72,
              listScrolls: list.scrollHeight > list.clientHeight,
              outputScrolls: output.scrollHeight > output.clientHeight,
              contentFits: content.scrollHeight <= content.clientHeight + 1,
            };
          }),
        )
        .toEqual({
          aligned: true,
          fitsWindow: true,
          usableHeight: true,
          readableOutput: true,
          listScrolls: true,
          outputScrolls: true,
          contentFits: true,
        });
      await page.locator(".log-reader pre").hover();
      await page.mouse.wheel(0, 1500);
      await expect
        .poll(() =>
          page.locator(".log-reader pre").evaluate((e) => e.scrollTop),
        )
        .toBeGreaterThan(100);
      expect(await page.locator(".log-list").evaluate((e) => e.scrollTop)).toBe(
        0,
      );
      const outputPosition = await page
        .locator(".log-reader pre")
        .evaluate((e) => e.scrollTop);
      await page.locator(".log-list").hover();
      await page.mouse.wheel(0, 100000);
      await expect
        .poll(() => page.locator(".log-list").evaluate((e) => e.scrollTop))
        .toBeGreaterThan(100);
      expect(
        await page.locator(".log-reader pre").evaluate((e) => e.scrollTop),
      ).toBe(outputPosition);
      await expect(page.locator(".log-list button").last()).toBeInViewport();
      await page.screenshot({
        path: info.outputPath(`logs-${mode}-${width}.png`),
        animations: "disabled",
      });
    }
  }
});

test("plus opens a local tab immediately using defaults and focuses input", async ({}, info) => {
  await page
    .getByRole("button", { name: "새 로컬 터미널", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".workspace-tab")).toHaveCount(3);
  await expect(
    page.locator(".view:not([hidden]) .xterm-helper-textarea"),
  ).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.passport.call("bootstrap", undefined)).sessionStates.some(
          (s) => s.status === "connected",
        ),
      ),
    )
    .toBe(true);
  const boot = await page.evaluate(() =>
    window.passport.call("bootstrap", undefined),
  );
  const createdPane = panes(boot.document.workspaces.at(-1)!.root)[0];
  expect(createdPane.local).toMatchObject({
    cwd: "",
    shell: boot.document.settings.terminal.shell,
    profiles: { mode: "inherit", ids: [] },
  });
  expect(
    boot.sessionStates.find((state) => state.id === createdPane.id)?.environment
      ?.cwd,
  ).toBe(boot.document.settings.terminal.cwd || boot.home);
  // A single pane should line up with both toolbars above it, even at minimum width.
  await resize(1024, 680);
  const active = page.locator(".view:not([hidden])");
  const rows = [
    page.locator(".window-actions"),
    active.locator(".workspace-bar > .row").last(),
    active.locator(".pane-header"),
  ];
  await active.getByRole("button", { name: "터미널 검색" }).click();
  rows.push(active.locator(".terminal-search"));
  for (const row of rows) {
    const controls = await row
      .locator("button:not(.unread-dot)")
      .evaluateAll((buttons) =>
        buttons.map((button, index) => {
          const rect = button.getBoundingClientRect();
          const svg = button.querySelector("svg")!.getBoundingClientRect();
          return {
            height: rect.height,
            width: rect.width,
            icon: [svg.width, svg.height],
            gap: index
              ? rect.left - buttons[index - 1].getBoundingClientRect().right
              : null,
            inset: innerWidth - rect.right,
          };
        }),
      );
    expect(controls.length).toBeGreaterThan(1);
    expect(controls.at(-1)!.inset).toBe(14);
    for (const [index, control] of controls.entries()) {
      expect(control.height).toBe(28);
      expect(control.icon).toEqual([16, 16]);
      // The remote launch button has a text label.
      if (row !== rows[0] || index > 0) expect(control.width).toBe(28);
      if (index > 0) expect(control.gap).toBe(4);
    }
  }
  await active.getByRole("button", { name: "검색 닫기" }).click();
  await page.screenshot({ path: info.outputPath("local-tab.png") });
  await page
    .getByRole("button", { name: "로컬 터미널 탭 닫기", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "확인", exact: true })
    .click();
  await expect(page.locator(".workspace-tab")).toHaveCount(2);
});

test("workspace save button preserves only that tab, focus and splits; templates open directly and persist", async ({}, info) => {
  await page
    .locator(".workspace-tab")
    .first()
    .locator("button")
    .first()
    .click();
  await page.locator(".terminal-pane").nth(1).click();
  await page.getByRole("button", { name: "템플릿 저장", exact: true }).click();
  await page.getByRole("dialog").locator("input").fill("Build and monitor");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "저장", exact: true })
    .click();
  await page.getByRole("button", { name: "템플릿", exact: true }).click();
  await expect(page.locator(".workspace-template-row")).toHaveCount(1);
  const saved = await page.evaluate(
    async () =>
      (await window.passport.call("bootstrap", undefined)).document
        .workspaceTemplates[0],
  );
  expect(saved.workspaces.map((w) => w.name)).toEqual(["Build servers"]);
  expect(saved.workspaces[0].root).toMatchObject({
    direction: "horizontal",
    ratio: 0.32,
  });
  expect(saved.activePaneId).toBe(panes(saved.workspaces[0].root)[1].id);
  await page
    .getByRole("button", { name: "Build and monitor 배치만 열기", exact: true })
    .click();
  await expect(page.locator(".workspace-tab")).toHaveCount(3);
  expect(server.shells).toHaveLength(0);
  const restored = await page.evaluate(
    async () =>
      (await window.passport.call("bootstrap", undefined)).document.workspaces,
  );
  expect(restored[2].root).toMatchObject({ ratio: 0.32 });
  expect(
    new Set(restored.flatMap((w) => panes(w.root).map((p) => p.id))).size,
  ).toBe(5);
  await page.getByRole("button", { name: "템플릿", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Build and monitor 열기",
      exact: true,
    })
    .click();
  await expect.poll(() => server.shells.length).toBe(2);
  await expect(page.locator(".workspace-tab")).toHaveCount(4);
  await page.getByRole("button", { name: "템플릿", exact: true }).click();
  await page.screenshot({
    path: info.outputPath("workspace-library.png"),
    animations: "disabled",
  });
  await closeCleanly(application);
  await launch();
  await page.getByRole("button", { name: "템플릿", exact: true }).click();
  await expect(page.locator(".workspace-template-row")).toHaveCount(1);
  expect(server.shells).toHaveLength(2);
  await page
    .getByRole("button", { name: "Build and monitor 이름 변경", exact: true })
    .click();
  await page.getByRole("dialog").locator("input").fill("Daily operations");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "적용", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Daily operations 배치만 열기",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Daily operations 템플릿 삭제",
      exact: true,
    })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "확인", exact: true })
    .click();
  await expect(page.locator(".workspace-template-row")).toHaveCount(0);
  await expect(page.locator(".workspace-tab")).toHaveCount(4);
  expect(errors).toEqual([]);
});

test("saving the selected tab refuses a closed source", async () => {
  await page
    .locator(".workspace-tab")
    .filter({ hasText: "Monitoring" })
    .locator("button")
    .first()
    .click();
  await page.getByRole("button", { name: "템플릿 저장", exact: true }).click();
  await expect(page.getByLabel("저장할 탭")).toHaveValue(original[1].id);
  await expect(page.getByLabel("템플릿 이름")).toHaveValue("Monitoring");
  await page.evaluate(async (id) => {
    const { document } = await window.passport.call("bootstrap", undefined);
    document.workspaces = document.workspaces.filter((w) => w.id !== id);
    await window.passport.call("save", document);
  }, original[1].id);
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "탭이 닫혔거나",
  );
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "저장", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "취소", exact: true })
    .click();
  await expect(page.locator(".workspace-template-row")).toHaveCount(0);
});

test("long workspace libraries scroll without moving controls and refuse to exceed terminal capacity", async ({}, info) => {
  const templates = Array.from({ length: 60 }, (_, i) => ({
    id: randomUUID(),
    name: `Saved workspace ${String(i).padStart(2, "0")}`,
    ...cloneWorkspaces(
      [original[0]],
      original[0].id,
      panes(original[0].root)[0].id,
      randomUUID,
    ),
  }));
  await page.evaluate(async (templates) => {
    const { document } = await window.passport.call("bootstrap", undefined);
    document.workspaceTemplates = templates;
    document.workspaces = Array.from({ length: 32 }, (_, i) => ({
      id: crypto.randomUUID(),
      name: `Capacity ${i}`,
      root: {
        kind: "pane",
        id: crypto.randomUUID(),
        hostId: document.hosts[0].id,
      },
    }));
    await window.passport.call("save", document);
  }, templates);
  await page.getByRole("button", { name: "템플릿", exact: true }).click();
  for (const [width, height] of [
    [1024, 680],
    [1440, 900],
  ]) {
    await resize(width, height);
    await page.locator(".workspace-template-list").hover();
    await page.mouse.wheel(0, 100000);
    await expect(
      page.locator(".workspace-template-row").last(),
    ).toBeInViewport();
    await expect(
      page.getByRole("button", { name: "탭 저장", exact: true }),
    ).toBeInViewport();
    expect(
      await page
        .locator(".workspace-library")
        .evaluate(
          (e) =>
            e.scrollHeight <= e.clientHeight + 1 &&
            e.scrollWidth <= e.clientWidth + 1,
        ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`workspace-scroll-${width}.png`),
      animations: "disabled",
    });
  }
  await page
    .getByRole("button", {
      name: "Saved workspace 59 배치만 열기",
      exact: true,
    })
    .click();
  await expect(page.locator(".toast")).toContainText("최대 32개");
  await expect(page.locator(".workspace-tab")).toHaveCount(32);
  await page
    .getByRole("button", { name: "새 로컬 터미널", exact: true })
    .click();
  await expect(page.locator(".toast")).toContainText("최대 32개");
  await expect(page.locator(".workspace-tab")).toHaveCount(32);
  expect(server.shells).toHaveLength(2);
  await page
    .getByRole("button", {
      name: "Saved workspace 59 탭으로 갱신",
      exact: true,
    })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "갱신", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (
            await window.passport.call("bootstrap", undefined)
          ).document.workspaceTemplates.at(-1)!.workspaces.length,
      ),
    )
    .toBe(1);
  expect(errors).toEqual([]);
});
