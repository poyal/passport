import { it, expect, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { Store } from "../src/main/store";
import { LocalSessions } from "../src/main/local";
import { ActivityService, OscNotifications } from "../src/main/activity";
import {
  prepareLaunch,
  previewEnvironment,
  psQuote,
  shQuote,
  cmdValue,
} from "../src/main/startup";
import { helperPath } from "../src/main/shells";
import { quotePastePaths } from "../src/shared/paste";
import {
  defaultTerminalSettings,
  selectedProfiles,
  notificationSettingsSchema,
  startupProfileSchema,
} from "../src/shared/terminal-config";
import {
  emptyDocument,
  documentSchema,
  type Activity,
} from "../src/shared/model";
import { migrateDocument } from "../src/shared/migration";
import {
  decodePortable,
  encodePortable,
  mergePortable,
} from "../src/main/portable";

const folders: string[] = [];
it.runIf(process.platform === "win32").each(["windows-powershell", "pwsh"] as const)(
  "keeps Unicode quotation marks intact in pasted paths and startup profiles on %s", (shell) => {
    const cwd = directory();
    const name = "한글 O'Brien ‘책’ ‚‛";
    const file = path.join(cwd, name);
    fs.writeFileSync(file, "ok");
    const settings = defaultTerminalSettings("win32");
    settings.profiles = [startupProfileSchema.parse({
      id: "unicode", name, platforms: ["win32"], shells: [shell], entries: [
        { kind: "env", name: "PASSTESTVALUE", value: name, overwrite: true },
        { kind: "alias", name: "GetQuoted", command: "Write-Output", args: [name] }
      ]
    })];
    settings.profileIds = ["unicode"];
    const launch = prepareLaunch({ shell, cwd }, settings, notificationSettingsSchema.parse({}), cwd, {});
    try {
      const args = launch.args as string[];
      const command = args[args.length - 1] + "; [IO.File]::WriteAllText(" + psQuote(path.join(cwd, "result")) +
        ", ($env:PASSTESTVALUE + [char]10 + (GetQuoted) + [char]10 + [IO.File]::ReadAllText(" + quotePastePaths([file], shell) + ")))";
      const result = spawnSync(launch.executable, ["-NoProfile", "-NonInteractive", "-Command", command],
        { cwd, env: launch.env, encoding: "utf8", timeout: 20000 });
      expect(result.status, result.stderr).toBe(0);
      expect(fs.readFileSync(path.join(cwd, "result"), "utf8")).toBe(name + "\n" + name + "\nok");
    } finally { launch.cleanup(); }
  }, 25000
);
const directory = () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "passport-startup-"));
  folders.push(folder);
  return folder;
};
afterEach(() => {
  for (const folder of folders.splice(0))
    fs.rmSync(folder, { recursive: true, force: true });
});
const vault = {
  isEncryptionAvailable: () => false,
  encryptString: () => Buffer.alloc(0),
  decryptString: () => "",
};

it
  .skipIf(process.platform !== "win32")
  .each(["pwsh", "windows-powershell"] as const)(
  "%s loads supported inline predictions with isolated history and preserves a usable prompt",
  async (shell) => {
    const cwd = directory();
    const config = { shell, cwd };
    const settings = defaultTerminalSettings("win32");
    settings.profileIds = [];
    expect(settings.inlineAutosuggestions).toBe(false);
    const plain = prepareLaunch(
      config,
      settings,
      notificationSettingsSchema.parse({}),
      cwd,
      {},
    );
    expect(plain.args).toContain("-NoLogo");
    expect(plain.args).not.toContain("-ExecutionPolicy");
    expect(plain.snapshot.status).toBe("ready");
    settings.inlineAutosuggestions = true;
    const launch = prepareLaunch(
      config,
      settings,
      notificationSettingsSchema.parse({}),
      cwd,
      {},
    );
    if (!Array.isArray(launch.args))
      throw new Error("Expected PowerShell arguments");
    launch.args.unshift("-NoProfile");
    const script = launch.args.pop();
    launch.args.push(
      "Import-Module PSReadLine; Set-PSReadLineOption -HistorySavePath " +
        psQuote(path.join(cwd, "isolated-history")) +
        "; " +
        script +
        "; $o=Get-PSReadLineOption; [IO.File]::WriteAllText(" +
        psQuote(path.join(cwd, "capability")) +
        ", [string]$o.PredictionSource + '|' + [string]((Get-Command Set-PSReadLineOption).Parameters.ContainsKey('PredictionViewStyle')))",
    );
    let output = "";
    const local = new LocalSessions((event) => {
      if (event.kind === "output") {
        output += event.data;
        local.ack(event.id, event.bytes);
        if (event.data.includes("\x1b[6n")) local.input(event.id, "\x1b[1;1R");
      }
    });
    const read = (file: string) =>
      fs.existsSync(path.join(cwd, file))
        ? fs.readFileSync(path.join(cwd, file), "utf8")
        : undefined;
    try {
      local.open("pane", config, launch);
      await expect
        .poll(() => read("capability"), { timeout: 15000 })
        .toBeDefined();
      const [source, hasPluginApi] = read("capability")!.split("|");
      if (shell === "pwsh" && hasPluginApi === "True") {
        expect(source).toBe("HistoryAndPlugin");
        fs.mkdirSync(path.join(cwd, "example 한글"));
        local.input("pane", "cd exa");
        await expect.poll(() => output).toContain("한글");
        local.input("pane", "\x1b[C\r");
      }
      local.input(
        "pane",
        "[IO.File]::WriteAllText(" +
          psQuote(path.join(cwd, "folder")) +
          ",(Get-Location).Path)\r",
      );
      await expect
        .poll(() => read("folder"))
        .toBe(
          source === "HistoryAndPlugin" ? path.join(cwd, "example 한글") : cwd,
        );
      if (source.startsWith("History")) {
        const marker = path.relative(
          cwd,
          path.join(read("folder")!, "history-marker"),
        );
        local.input("pane", "Add-Content history-marker ok\r");
        await expect.poll(() => read(marker)?.trim()).toBe("ok");
        output = "";
        // The existing file also matches this prefix. The history result
        // includes the value; accepting just the path cannot append a line.
        local.input("pane", "Add-Content hist");
        await expect.poll(() => output).toContain("marker ok");
        local.input("pane", "\x1b[C\r");
        await expect
          .poll(() => read(marker)?.trim().split(/\r?\n/))
          .toEqual(["ok", "ok"]);
      }
    } finally {
      await local.shutdown();
    }
  },
  30000,
);

it.each(["codex", "claude"])(
  "native %s launcher skips itself and preserves missing CLI and child exit codes",
  (agent) => {
    const bundled = path.dirname(helperPath());
    const launcher = path.join(
      bundled,
      agent + (process.platform === "win32" ? ".exe" : ""),
    );
    const env = {
      ...process.env,
      PATH: bundled + path.delimiter + bundled,
      PASSPORT_ENDPOINT: "",
      PASSPORT_RESUME: "0",
      PASSPORT_CLAUDE: "0",
      PASSPORT_CODEX: "0",
    };
    const missing = spawnSync(launcher, [], {
      env,
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
    });
    expect(missing.error).toBeUndefined();
    expect(missing.status).toBe(127);
    expect(missing.stderr).toContain("실행 파일을 찾지 못했습니다");
    const otherBundle = directory();
    fs.copyFileSync(launcher, path.join(otherBundle, path.basename(launcher)));
    fs.copyFileSync(
      path.join(bundled, "passport-agent-launchers.json"),
      path.join(otherBundle, "passport-agent-launchers.json"),
    );
    env.PATH += path.delimiter + otherBundle;
    const inherited = spawnSync(launcher, [], {
      env,
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
    });
    expect(inherited.error).toBeUndefined();
    expect(inherited.status).toBe(127);
    const bin = directory();
    fs.writeFileSync(
      path.join(bin, agent + (process.platform === "win32" ? ".cmd" : "")),
      process.platform === "win32" ? "@exit /b 7\r\n" : "#!/bin/sh\nexit 7\n",
      { mode: 0o755 },
    );
    env.PATH += path.delimiter + bin;
    const exited = spawnSync(launcher, [], {
      env,
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
    });
    expect(exited.error).toBeUndefined();
    expect(exited.status).toBe(7);
  },
);

it("keeps shell and foreground workspace paths bound to the live generation", async () => {
  const store = new Store(directory(), vault);
  const changes = vi.fn();
  const service = new ActivityService(store.db, {
    workspace: () => "workspace",
    changed: vi.fn(),
    notify: vi.fn(),
    ready: vi.fn(),
    error: vi.fn(),
    runtimeChanged: changes,
  });
  try {
    const generation = randomUUID();
    const { PASSPORT_TOKEN: token } = service.register("pane", generation);
    const shell = directory(),
      project = path.join(shell, "project"),
      next = path.join(shell, "next");
    const current = () => service.currentCwd("pane", generation);
    const prompt = {
      generation,
      token,
      source: "terminal",
      event: "cwd",
      cwd: shell,
    };
    service.receive({ ...prompt, generation: randomUUID() });
    service.receive({ ...prompt, token: "f".repeat(64) });
    service.receive({ ...prompt, cwd: "relative" });
    service.receive({ ...prompt, cwd: shell + "\x1b]0;title" });
    expect(current()).toBeUndefined();
    service.receive(prompt);
    service.receive(prompt);
    expect(current()).toBe(shell);
    expect(changes).toHaveBeenCalledTimes(1);
    for (const source of ["codex", "claude"]) {
      const run = { generation, token, source, agentRun: source + "-run" };
      service.receive({
        ...run,
        event: "run-start",
        cwd: shell,
        displayCwd: project,
      });
      service.receive({
        ...run,
        event: "session-start",
        cwd: next,
        agentRun: "nested",
      });
      service.receive({ ...run, event: "tool-done", cwd: next });
      service.receive({ ...prompt, cwd: next });
      expect(current()).toBe(project);
      service.receive({ ...run, event: "turn-start", cwd: shell });
      expect(current()).toBe(shell);
      service.receive({ ...run, event: "run-end" });
      service.receive({ ...run, event: "completed", cwd: project });
      expect(current()).toBe(next);
      service.receive(prompt);
    }
    const fresh = randomUUID();
    service.register("pane", fresh);
    service.shellCwd("pane", generation, project);
    service.receive(prompt);
    expect(current()).toBeUndefined();
    expect(service.currentCwd("pane", fresh)).toBeUndefined();
    expect(store.db.prepare("SELECT * FROM session_resume").all()).toEqual([]);
    expect(service.list()).toEqual([]);
  } finally {
    await service.close();
    store.close();
  }
});

it("tracks authenticated outer AI runs independently of notifications without persisting runtime identity", async () => {
  const store = new Store(directory(), vault);
  const changes: (string | undefined)[] = [];
  const notify = vi.fn();
  const service = new ActivityService(store.db, {
    workspace: () => "workspace",
    changed: () => {},
    notify,
    ready: () => {},
    error: () => {},
    runtimeChanged: (pane, generation) =>
      changes.push(service.activeAgent(pane, generation)),
  });
  try {
    const generation = randomUUID();
    const credentials = service.register("pane", generation);
    const base = {
      generation,
      token: credentials.PASSPORT_TOKEN,
      source: "codex",
      agentRun: "outer",
    };
    service.receive({ ...base, token: "0".repeat(64), event: "run-start" });
    service.receive({ ...base, generation: randomUUID(), event: "run-start" });
    expect(changes).toEqual([]);
    service.receive({ ...base, event: "run-start" });
    service.receive({ ...base, event: "run-start" });
    service.receive({ ...base, event: "completed" });
    service.receive({ ...base, event: "session-end" });
    service.receive({
      ...base,
      event: "run-start",
      source: "claude",
      agentRun: "nested",
    });
    service.receive({
      ...base,
      event: "run-end",
      source: "claude",
      agentRun: "nested",
    });
    service.receive({ ...base, event: "run-end", source: "claude" });
    expect(changes).toEqual(["codex"]);
    expect(service.activeAgent("pane", randomUUID())).toBeUndefined();
    service.receive({ ...base, event: "run-end" });
    service.receive({
      ...base,
      event: "run-start",
      source: "claude",
      agentRun: "next",
    });
    service.receive({ ...base, event: "run-end" });
    expect(changes).toEqual(["codex", undefined, "claude"]);
    service.restrictAgents({ codex: false, claude: false });
    expect(service.activeAgent("pane", generation)).toBe("claude");
    const nextGeneration = randomUUID();
    const next = service.register("pane", nextGeneration);
    expect(changes.at(-1)).toBeUndefined();
    service.receive({ ...base, event: "run-start" });
    expect(service.activeAgent("pane", nextGeneration)).toBeUndefined();
    service.receive({
      ...base,
      generation: nextGeneration,
      token: next.PASSPORT_TOKEN,
      event: "run-start",
    });
    service.unregister("pane");
    expect(changes).toEqual([
      "codex",
      undefined,
      "claude",
      undefined,
      "codex",
      undefined,
    ]);
    expect(notify).not.toHaveBeenCalled();
    expect(service.list()).toEqual([]);
    expect(store.db.prepare("SELECT value FROM activity").all()).toEqual([]);
  } finally {
    await service.close();
    store.close();
  }
});

it("keeps at most 500 notifications for seven days and never re-emits historical records", async () => {
  const store = new Store(directory(), vault);
  let now = Date.now();
  const emitted: Activity[] = [];
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  const callbacks = {
    workspace: () => "w",
    changed: () => {},
    notify: (item: Activity) => emitted.push(item),
    ready: () => {},
    error: () => {},
  };
  const service = new ActivityService(store.db, callbacks);
  try {
    const generation = randomUUID(),
      auth = service.register("p", generation, { claude: false, codex: true });
    const base = {
      generation,
      token: auth.PASSPORT_TOKEN,
      source: "codex",
      run: "run",
    };
    service.receive({ ...base, event: "run-start", agentRun: "run" });
    for (let i = 0; i < 520; i++) {
      now += 1001;
      service.receive({ ...base, event: "completed", turn: String(i) });
    }
    expect(service.list()).toHaveLength(500);
    const restored = new ActivityService(store.db, callbacks);
    expect(emitted).toHaveLength(520);
    expect(restored.list().every((r) => !r.available)).toBe(true);
    now += 8 * 86400000;
    expect(restored.list()).toEqual([]);
    await restored.close();
  } finally {
    clock.mockRestore();
    await service.close();
    store.close();
  }
});

it("migrates v1, rejects future formats, and preserves startup fields through encrypted export", async () => {
  const old = { ...emptyDocument(), version: 1, settings: { autoLog: true } };
  const document = migrateDocument(old, "win32");
  expect(document.version).toBe(2);
  expect(document.settings.terminal).toEqual(
    defaultTerminalSettings("win32", true),
  );
  expect(() => documentSchema.parse(old)).toThrow();
  expect(() => migrateDocument({ ...old, version: 3 })).toThrow();
  const legacy = await decodePortable(
    JSON.stringify({
      format: "passport",
      version: 1,
      document: old,
      profiles: [],
    }),
  );
  expect(legacy.version).toBe(2);
  document.settings.terminal.profiles.push(
    startupProfileSchema.parse({
      id: "custom",
      name: "프로젝트",
      platforms: ["darwin"],
      shells: ["zsh"],
      entries: [{ kind: "env", name: "PROJECT_NAME", value: "한글 ' $()" }],
    }),
  );
  document.settings.terminal.profileIds = ["custom"];
  const encoded = await encodePortable(
    { format: "passport", version: 2, document, profiles: [] },
    "test-passphrase",
  );
  expect(JSON.parse(encoded).version).toBe(1); // crypto envelope stays compatible
  expect((await decodePortable(encoded, "test-passphrase")).document).toEqual(
    document,
  );
});
it("preserves the opt-in Unicode width in portable panes and resolves it only for local macOS zsh", async () => {
  const doc = emptyDocument();
  doc.workspaces = [
    {
      id: randomUUID(),
      name: "Unicode",
      root: {
        kind: "pane",
        id: randomUUID(),
        hostId: randomUUID(),
        local: { shell: "zsh", cwd: "", unicodeWidth: "macos-zsh" },
      },
    },
  ];
  const restored = await decodePortable(
    await encodePortable({
      format: "passport",
      version: 2,
      document: doc,
      profiles: [],
    }),
  );
  expect(restored.document.workspaces[0].root).toMatchObject({
    local: { unicodeWidth: "macos-zsh" },
  });
  const settings = defaultTerminalSettings(process.platform);
  const standard = previewEnvironment(
    { shell: settings.shell, cwd: directory() },
    settings,
  );
  expect(standard.unicodeWidth).toBe("unicode11");
  const fallback = previewEnvironment(
    {
      shell: process.platform === "darwin" ? "bash" : settings.shell,
      cwd: directory(),
      unicodeWidth: "macos-zsh",
    },
    settings,
  );
  expect(fallback.unicodeWidth).toBe("unicode11");
  expect(fallback.results.join(" ")).toContain("지원하지 않아");
  if (process.platform === "darwin")
    expect(
      previewEnvironment(
        { shell: "zsh", cwd: directory(), unicodeWidth: "macos-zsh" },
        settings,
      ).unicodeWidth,
    ).toBe("macos-zsh");
});
it("backs up v3 before migrating and keeps the original database on validation failure", () => {
  const dir = directory();
  let store = new Store(dir, vault);
  const old = { ...store.read(), version: 1 };
  store.db.prepare("UPDATE metadata SET value=?").run(JSON.stringify(old));
  store.db.pragma("user_version=3");
  store.close();
  store = new Store(dir, vault);
  expect(store.read().version).toBe(2);
  expect(
    fs
      .readdirSync(dir)
      .some((f) => f.startsWith("before-v7-") && f.endsWith(".sqlite")),
  ).toBe(true);
  expect(store.db.pragma("user_version", { simple: true })).toBe(7);
  store.close();
});
it("resolves pane/global profile precedence and remaps imported profile collisions", () => {
  const settings = defaultTerminalSettings("darwin");
  settings.profileIds = ["unix-shortcuts"];
  expect(selectedProfiles(settings, { mode: "none", ids: [] })).toEqual([]);
  expect(
    selectedProfiles(settings, {
      mode: "custom",
      ids: ["ai-notifications", "unix-shortcuts"],
    }).map((p) => p.id),
  ).toEqual(["ai-notifications", "unix-shortcuts"]);
  expect(() =>
    selectedProfiles(settings, { mode: "custom", ids: ["missing"] }),
  ).toThrow();
  const current = emptyDocument(),
    incoming = emptyDocument();
  const p = startupProfileSchema.parse({
    id: "same",
    name: "one",
    platforms: ["darwin"],
    shells: ["zsh"],
    entries: [],
  });
  current.settings.terminal.profiles = [p];
  incoming.settings.terminal.profiles = [{ ...p, name: "two" }];
  incoming.settings.terminal.profileIds = [p.id];
  incoming.workspaces = [
    {
      id: randomUUID(),
      name: "imported",
      root: {
        id: randomUUID(),
        kind: "pane",
        hostId: randomUUID(),
        local: { shell: "zsh", cwd: "/tmp" },
      },
    },
  ];
  const result = mergePortable(
    current,
    [],
    { format: "passport", version: 2, document: incoming, profiles: [] },
    "skip",
  ).document;
  expect(result.settings.terminal.profiles).toHaveLength(2);
  expect(
    result.workspaces[0].root.kind === "pane" &&
      result.workspaces[0].root.local?.profiles?.ids[0],
  ).not.toBe("same");
  expect(
    result.workspaces[0].root.kind === "pane" &&
      result.workspaces[0].root.local?.needsReview,
  ).toBe(true);
});
it("migrates legacy project defaults into existing panes and templates without overriding explicit values", () => {
  const doc = emptyDocument();
  const first = {
    kind: "pane" as const,
    id: randomUUID(),
    hostId: randomUUID(),
    local: {
      shell: "default",
      cwd: "",
      profiles: { mode: "inherit", ids: [] },
    },
  };
  const second = {
    ...first,
    id: randomUUID(),
    local: {
      shell: "default",
      cwd: "/explicit",
      profiles: { mode: "none", ids: [] },
    },
  };
  const workspace = {
    id: randomUUID(),
    name: "legacy",
    project: {
      cwd: "/legacy",
      profiles: { mode: "custom", ids: ["unix-shortcuts"] },
    },
    root: {
      kind: "split",
      id: randomUUID(),
      direction: "horizontal",
      ratio: 0.5,
      children: [first, second],
    },
  };
  const restored = migrateDocument({
    ...doc,
    workspaces: [workspace],
    workspaceTemplates: [
      {
        id: randomUUID(),
        name: "legacy template",
        workspaces: [workspace],
        activeWorkspaceId: workspace.id,
        activePaneId: first.id,
      },
    ],
  });
  for (const w of [
    restored.workspaces[0],
    restored.workspaceTemplates[0].workspaces[0],
  ]) {
    expect(w).not.toHaveProperty("project");
    if (w.root.kind !== "split") throw new Error("Expected split");
    expect(w.root.children[0]).toMatchObject({
      local: {
        cwd: "/legacy",
        profiles: { mode: "custom", ids: ["unix-shortcuts"] },
      },
    });
    expect(w.root.children[1]).toMatchObject({
      local: { cwd: "/explicit", profiles: { mode: "none", ids: [] } },
    });
  }
  expect(restored.settings.terminal.cwd).toBe("");
  expect(workspace.root.children[0].local.cwd).toBe("");
  expect(migrateDocument(restored)).toEqual(restored);
});
it("uses the global working directory for inherited panes while respecting explicit folders", () => {
  const settings = defaultTerminalSettings(process.platform);
  settings.cwd = directory();
  const explicit = directory();
  expect(
    previewEnvironment({ shell: settings.shell, cwd: "" }, settings).cwd,
  ).toBe(settings.cwd);
  expect(
    previewEnvironment({ shell: settings.shell, cwd: explicit }, settings).cwd,
  ).toBe(explicit);
  expect(() =>
    documentSchema.parse({
      ...emptyDocument(),
      settings: { terminal: { ...settings, cwd: "bad\npath" } },
    }),
  ).toThrow();
});
it("limits OSC parsing and handles split BEL/ST sequences without inferring approval", () => {
  const found: string[] = [],
    parser = new OscNotifications((value) => found.push(value));
  for (const part of [
    "plain\x1b",
    "]9;hello",
    "\x1b",
    "\\",
    "\x1b]777;notify;title;body\x07",
    `\x1b]9;${"x".repeat(5000)}\x07`,
    "\x1b]0;not-an-alert\x07",
  ])
    parser.push(part);
  expect(found).toEqual(["9;hello", "777;notify;title;body"]);
});
it("authenticates generations, separates read/resolve, and bounds duplicate notifications", async () => {
  const store = new Store(directory(), vault);
  const notified: Activity[] = [];
  const service = new ActivityService(store.db, {
    workspace: () => "workspace",
    changed: () => {},
    notify: (item) => notified.push(item),
    ready: () => {},
    error: () => {},
  });
  try {
    const generation = randomUUID(),
      auth = service.register("pane", generation, {
        claude: true,
        codex: true,
      });
    const event = {
      token: auth.PASSPORT_TOKEN,
      generation,
      source: "claude",
      run: "run",
      session: "s",
      request: "r",
    };
    service.receive({ ...event, event: "run-start", agentRun: "run" });
    service.receive({ ...event, token: "f".repeat(64), event: "permission" });
    expect(notified).toHaveLength(0);
    service.receive({ ...event, event: "permission-candidate" });
    expect(notified).toHaveLength(0);
    service.receive({ ...event, event: "permission" });
    service.receive({ ...event, event: "permission" });
    expect(notified).toHaveLength(1);
    const pending = service.list()[0];
    service.read(pending.id);
    expect(service.list()[0]).toMatchObject({ read: true, resolved: false });
    service.receive({ ...event, event: "tool-done", request: "other" });
    expect(service.list()[0].resolved).toBe(false);
    service.receive({ ...event, event: "tool-done" });
    expect(service.list()[0].resolved).toBe(true);
    service.receive({ ...event, event: "permission", request: "next" });
    expect(service.list()[0].resolved).toBe(false);
    service.restrictAgents({ claude: false, codex: true });
    expect(service.list()[0].resolved).toBe(true);
    service.receive({ ...event, event: "completed" });
    service.restrictAgents({ claude: true, codex: true });
    service.receive({ ...event, event: "permission", request: "revoked" });
    expect(notified).toHaveLength(2);
    service.unregister("pane");
    service.register("pane", randomUUID(), { claude: true, codex: true });
    service.receive({ ...event, event: "completed" });
    expect(notified).toHaveLength(2);
    expect(() => service.active(pending.id)).toThrow("종료된");
    expect(
      JSON.stringify(store.db.prepare("SELECT value FROM activity").all()),
    ).not.toContain(auth.PASSPORT_TOKEN);
  } finally {
    await service.close();
    store.close();
  }
});
it.skipIf(process.platform === "win32")(
  "applies zsh startup once, preserves user files, launches AI after initialization, then returns to shell",
  async () => {
    const dir = directory(),
      user = path.join(dir, "한글 ' $() user"),
      bin = path.join(user, "bin");
    fs.mkdirSync(bin, { recursive: true });
    const trace = path.join(dir, "trace");
    for (const file of [".zshenv", ".zprofile", ".zshrc", ".zlogin"])
      fs.writeFileSync(
        path.join(user, file),
        `printf '%s\\n' ${shQuote(file)} >> ${shQuote(trace)}\n${file === ".zlogin" ? `export PATH=${shQuote(bin)}:"$PATH"\n` : ""}${file === ".zshrc" ? "alias ll='printf KEEP_ALIAS'\n" : ""}`,
      );
    const before = fs
      .readdirSync(user)
      .filter((f) => f.startsWith("."))
      .map((f) => [f, fs.readFileSync(path.join(user, f), "utf8")]);
    fs.writeFileSync(
      path.join(bin, "claude"),
      `#!/bin/sh\nprintf 'FAKE_%s\\n' AI_STARTED\n${shQuote(helperPath())} claude-hook <<'EVENT'\n{"hook_event_name":"Notification","notification_type":"permission_prompt","session_id":"test","tool_use_id":"request"}\nEVENT\nexit 7\n`,
      { mode: 0o755 },
    );
    const store = new Store(dir, vault);
    let output = "",
      ready = false;
    const local = new LocalSessions((e) => {
      if (e.kind === "output") {
        output += e.data;
        local.ack(e.id, e.bytes);
      }
    });
    const service = new ActivityService(store.db, {
      workspace: () => "w",
      changed: () => {},
      notify: () => {},
      ready: (id, generation, result) => {
        local.ready(id, generation, result);
        if (!result) ready = true;
      },
      error: () => {},
    });
    try {
      await service.start();
      const config = {
        shell: "zsh" as const,
        cwd: user,
        agent: "claude" as const,
      };
      const settings = defaultTerminalSettings("darwin");
      settings.profileIds = ["unix-shortcuts", "ai-notifications"];
      const snapshot = previewEnvironment(config, settings);
      const auth = service.register("pane", snapshot.sessionInstanceId, {
        claude: true,
        codex: false,
      });
      const launch = prepareLaunch(
        config,
        settings,
        notificationSettingsSchema.parse({ claude: true }),
        path.join(dir, "sessions"),
        auth,
        snapshot,
      );
      launch.env.PASSPORT_USER_ZDOTDIR = user;
      launch.env.PASSPORT_HAD_ZDOTDIR = "1";
      local.open("pane", config, launch);
      await expect.poll(() => ready, { timeout: 10000 }).toBe(true);
      await expect.poll(() => output).toContain("FAKE_AI_STARTED");
      await expect
        .poll(() => service.list().map((item) => item.kind))
        .toEqual(["failed", "permission"]);
      local.input("pane", "ll; printf 'SHELL_%s\\n' RETURNED\r");
      await expect.poll(() => output).toContain("KEEP_ALIAS");
      await expect.poll(() => output).toContain("SHELL_RETURNED");
      expect(fs.readFileSync(trace, "utf8").trim().split("\n")).toEqual([
        ".zshenv",
        ".zprofile",
        ".zshrc",
        ".zlogin",
      ]);
      for (const [name, text] of before)
        expect(fs.readFileSync(path.join(user, name), "utf8")).toBe(text);
      expect(snapshot.results.some((r) => r.includes("기존 명령 유지"))).toBe(
        true,
      );
    } finally {
      await local.shutdown();
      await service.close();
      store.close();
    }
  },
);
it("receives native Codex argv notifications without persisting assistant messages", async () => {
  const store = new Store(directory(), vault);
  const notified: Activity[] = [];
  const service = new ActivityService(store.db, {
    workspace: () => "workspace",
    changed: () => {},
    notify: (item) => notified.push(item),
    ready: () => {},
    error: () => {},
  });
  try {
    await service.start();
    const generation = randomUUID();
    const credentials = service.register("pane", generation, {
      claude: false,
      codex: true,
    });
    service.receive({
      generation,
      token: credentials.PASSPORT_TOKEN,
      source: "codex",
      event: "run-start",
      agentRun: "codex-run",
    });
    const child = spawn(
      helperPath(),
      [
        "codex-notify",
        JSON.stringify({
          type: "agent-turn-complete",
          "thread-id": "thread",
          "turn-id": "turn",
          "last-assistant-message": "PRIVATE_TRANSCRIPT_MUST_NOT_PERSIST",
        }),
      ],
      {
        env: {
          ...process.env,
          ...credentials,
          PASSPORT_AGENT_RUN: "codex-run",
        },
        stdio: "ignore",
      },
    );
    expect(
      await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", resolve);
      }),
    ).toBe(0);
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ source: "codex", kind: "completed" });
    expect(
      JSON.stringify(store.db.prepare("SELECT value FROM activity").all()),
    ).not.toContain("PRIVATE_TRANSCRIPT_MUST_NOT_PERSIST");
  } finally {
    await service.close();
    store.close();
  }
});

it("receives every concurrent native hook when several restored CLIs start together", async () => {
  const store = new Store(directory(), vault);
  const received: string[] = [];
  const service = new ActivityService(store.db, {
    workspace: () => "workspace",
    changed: () => {},
    notify: () => {},
    ready: () => {},
    error: () => {},
    resume: (_id, event) => {
      if (event.session) received.push(event.session);
    },
  });
  try {
    await service.start();
    const credentials = service.register("pane", randomUUID(), {
      claude: false,
      codex: false,
    });
    for (let round = 0; round < 4; round++) {
      const sessions = Array.from({ length: 16 }, () => randomUUID());
      await Promise.all(
        sessions.map(
          (session) =>
            new Promise<void>((resolve, reject) => {
              const child = spawn(helperPath(), ["codex-hook"], {
                env: {
                  ...process.env,
                  ...credentials,
                  PASSPORT_AGENT_RUN: session,
                },
                stdio: ["pipe", "ignore", "ignore"],
              });
              child.once("error", reject);
              child.once("exit", (code) =>
                code === 0
                  ? resolve()
                  : reject(new Error(`Hook exited ${code}`)),
              );
              child.stdin.end(
                JSON.stringify({
                  hook_event_name: "SessionStart",
                  session_id: session,
                  source: "resume",
                }),
              );
            }),
        ),
      );
      expect(received.slice(round * 16).sort()).toEqual(sessions.sort());
    }
  } finally {
    await service.close();
    store.close();
  }
});

it("native hook adapter returns neutrally within its deadline on unclosed stdin and malformed payloads", async () => {
  const started = Date.now();
  const child = spawn(helperPath(), ["claude-hook"], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.write("{");
  const code = await new Promise((resolve) => child.once("exit", resolve));
  expect(code).toBe(0);
  expect(Date.now() - started).toBeLessThan(2000);
  expect(cmdValue("a %PATH% ! & ^")).toBe("a %%PATH%% ! & ^");
  expect(() => cmdValue('a"b')).toThrow();
});
