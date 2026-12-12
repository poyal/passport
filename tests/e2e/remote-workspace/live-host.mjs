// Runs on the Mac in a disposable working copy over the same SSH control path
// as product.mjs. Prompts and terminal contents never enter the report.
import { product } from "./station.mjs";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import fs from "node:fs/promises";
import path from "node:path";
import { expect } from "@playwright/test";

const mode = process.argv[2];
if (
  !["hidden", "desktop", "locked", "tui", "claude"].includes(mode) ||
  process.platform !== "darwin"
)
  throw Error("Mac only");
const actualHome = process.env.PASSPORT_LAB_ACCOUNT;
delete process.env.PASSPORT_LAB_ACCOUNT;
const lab = await product(mode === "desktop" ? "passive" : "hidden");
const { app, page, dir } = lab.station;
const local = (op, input) =>
  page.evaluate(([op, input]) => window.passport.call(op, input), [op, input]);
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
const digest = (s) => createHash("sha256").update(s).digest("hex");
const sched = () => new Promise((resolve) => setTimeout(resolve, 250));
const panes = {};
const pwd = path.join(dir, "sample");
const codex = path.join(path.dirname(process.execPath), "codex");
const interactive = mode === "tui" || mode === "claude";
const primary = mode === "claude" ? "Claude" : "Codex";
const cli =
  mode === "claude" ? path.join(actualHome, ".local/bin/claude") : codex;
const claudeId = randomUUID();
const tuiHome = path.join(dir, "codex-tui");
const file = path.join(pwd, "text.txt");
const out = path.join(pwd, "answer.txt");
const sessionState = async (id) =>
  (await local("bootstrap")).sessionStates.find((s) => s.id === id);
const lockProbe = `import ctypes as c, json
cg=c.CDLL('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
cf=c.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
cg.CGSessionCopyCurrentDictionary.restype=c.c_void_p
session=cg.CGSessionCopyCurrentDictionary()
assert session
cf.CFStringCreateWithCString.restype=c.c_void_p
cf.CFDictionaryGetValue.argtypes=[c.c_void_p,c.c_void_p]
cf.CFDictionaryGetValue.restype=c.c_void_p
cf.CFBooleanGetValue.argtypes=[c.c_void_p]
def value(k):
 key=cf.CFStringCreateWithCString(None,k,0x08000100)
 v=cf.CFDictionaryGetValue(session,key)
 return bool(v and cf.CFBooleanGetValue(v))
print(json.dumps({'locked':value(b'CGSSessionScreenIsLocked'),'console':value(b'kCGSSessionOnConsoleKey')}))`;
async function lockState() {
  const flags = JSON.parse(
    execFileSync("/usr/bin/python3", ["-c", lockProbe], { encoding: "utf8" }),
  );
  const events = await app.evaluate(() => globalThis.labLocks);
  const io = execFileSync("/usr/sbin/ioreg", ["-n", "Root", "-d1"], {
    encoding: "utf8",
  });
  return {
    ...flags,
    ioLocked: /CGSSessionScreenIsLocked"\s*=\s*(Yes|1|true)/i.test(io),
    events,
  };
}
async function prepareTui() {
  await fs.mkdir(tuiHome, { mode: 0o700 });
  // The CLI uses the existing login locally. All conversations, logs, settings
  // and history live in this new, private directory.
  const auth = path.join(actualHome, ".codex", "auth.json");
  await fs.access(auth);
  await fs.symlink(auth, path.join(tuiHome, "auth.json"));
  await fs.writeFile(
    path.join(tuiHome, "config.toml"),
    [
      "check_for_update_on_startup=false",
      'model_reasoning_effort="low"',
      "project_doc_max_bytes=0",
      'history.persistence="none"',
      "[projects." + JSON.stringify(pwd) + "]",
      'trust_level="trusted"',
    ].join("\n"),
  );
  return [
    "#!/bin/bash",
    "set -eu",
    "cd " + quote(pwd),
    "export CODEX_HOME=" + quote(tuiHome),
    "export CODEX_SQLITE_HOME=" + quote(tuiHome),
    "export PATH=" + quote(path.dirname(process.execPath)) + ':"$PATH"',
    "exec " + quote(codex) + " --no-daemon --sandbox read-only",
  ].join("\n");
}
async function claudeState() {
  if (mode !== "claude") throw Error("Claude only");
  const p = panes.Claude;
  const state = await sessionState(p.id);
  if (
    !p.generation ||
    state?.status !== "connected" ||
    state.generation !== p.generation
  )
    throw Error("Claude PTY changed");
  const pid = Number(await fs.readFile(path.join(pwd, "pid"), "utf8"));
  if (!Number.isSafeInteger(pid) || pid <= 1) throw Error("Invalid CLI PID");
  process.kill(pid, 0);
  return {
    pid,
    generation: p.generation,
    lock: await lockState(),
    metrics: await lab.commands.metrics(),
  };
}
async function tuiState() {
  if (mode !== "tui") throw Error("TUI only");
  const p = panes.Codex;
  const state = await sessionState(p.id);
  if (
    !p.generation ||
    state?.status !== "connected" ||
    state.generation !== p.generation
  )
    throw Error("Lost original terminal");
  const folder = path.join(tuiHome, "sessions");
  const sessions = (
    await fs.readdir(folder, { recursive: true }).catch((e) => {
      if (e.code === "ENOENT") return [];
      throw e;
    })
  ).filter((s) => s.endsWith(".jsonl"));
  const entries = [];
  for (const s of sessions) {
    const transcript = await fs.readFile(path.join(folder, s), "utf8");
    const items = [],
      messages = [];
    for (const line of transcript.split("\n")) {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      const m = event.payload;
      if (
        event.type === "event_msg" &&
        ["user_message", "agent_message"].includes(m?.type) &&
        typeof m.message === "string"
      )
        messages.push({
          type: m.type,
          hash: digest(m.message),
          bytes: Buffer.byteLength(m.message),
        });
      if (
        event.type === "event_msg" &&
        m?.type === "item_completed" &&
        ["UserMessage", "AgentMessage"].includes(m.item?.type)
      ) {
        const text = m.item.content.map((part) => part.text ?? "").join("");
        items.push({
          type:
            m.item.type === "UserMessage" ? "user_message" : "agent_message",
          hash: digest(text),
          bytes: Buffer.byteLength(text),
        });
      }
    }
    entries.push(
      ...(items.some((e) => e.type === "user_message") ? items : messages),
    );
  }
  const memory = await app.evaluate(({ app }) =>
    app
      .getAppMetrics()
      .reduce((total, m) => total + m.memory.workingSetSize, 0),
  );
  return {
    sessions: sessions.map(digest),
    entries,
    memory,
    lock: await lockState(),
  };
}
function chromePids() {
  const ps = execFileSync("/bin/ps", ["-ax", "-o", "pid=,comm="], {
    encoding: "utf8",
  });
  return ps
    .split("\n")
    .filter(
      (s) =>
        s.includes("/ChromeRemoteDesktopHost.app/") &&
        /remoting_(me2me_host|desktop|agent|host)/.test(s),
    )
    .map((s) => Number.parseInt(s, 10));
}
async function sample() {
  const ids = await app.evaluate(({ app }) =>
    app.getAppMetrics().map((m) => m.pid),
  );
  const chrome = mode === "desktop" ? chromePids() : [];
  if (mode === "desktop" && !chrome.length)
    throw Error("Chrome Remote Desktop host is not running");
  const now = Date.now();
  const csv = execFileSync(
    "/usr/bin/nettop",
    [
      "-n",
      "-x",
      "-L",
      "1",
      "-J",
      "interface,bytes_in,bytes_out",
      ...[...ids, ...chrome].flatMap((id) => ["-p", String(id)]),
    ],
    { encoding: "utf8", timeout: 4000 },
  );
  const rows = [];
  let side, proc;
  const [header, ...body] = csv.trim().split("\n");
  const columns = header.split(",");
  for (const name of ["interface", "bytes_in", "bytes_out"])
    if (!columns.includes(name)) throw Error("Missing nettop column: " + name);
  for (const line of body) {
    const fields = line.split(","),
      key = fields[0];
    const pid = key.match(/\.(\d+)$/);
    if (pid && !key.includes("<->")) {
      proc = pid[1];
      side = ids.includes(Number(pid[1]))
        ? "passport"
        : chrome.includes(Number(pid[1]))
          ? "chrome"
          : undefined;
      continue;
    }
    if (!side || !key.includes("<->")) continue;
    const nic = fields[columns.indexOf("interface")];
    if (nic.startsWith("lo") || /127\.0\.0\.1|::1\./.test(key)) continue;
    if (/[.:](?:5353|1900)\b|<->224\.|<->ff0/i.test(key)) continue;
    // WebRTC can use an unconnected UDP socket (*:port<->*:*) on a named interface.
    if (!nic && !/[0-9a-f]:\d+<->[0-9a-f]/i.test(key)) continue;
    const rx = Number(fields[columns.indexOf("bytes_in")]),
      tx = Number(fields[columns.indexOf("bytes_out")]);
    if (!Number.isSafeInteger(rx + tx) || rx < 0 || tx < 0)
      throw Error("Invalid network counters");
    const flow = digest(proc + " " + nic + " " + key).slice(0, 16);
    const prior = rows.find((row) => row.flow === flow);
    if (prior) {
      prior.rx += rx;
      prior.tx += tx;
    } else rows.push({ side, flow, nic, proto: key.slice(0, 3), rx, tx });
  }
  return { now, rows };
}
async function setup() {
  await app.evaluate(({ powerMonitor }) => {
    globalThis.labLocks = [];
    for (const type of ["lock-screen", "unlock-screen", "suspend", "resume"])
      powerMonitor.on(type, () =>
        globalThis.labLocks.push({ type, time: Date.now() }),
      );
  });
  await fs.mkdir(pwd);
  // Separate repo root prevents inheriting the enclosing checkout's instructions.
  execFileSync("/usr/bin/git", ["init", "-q", pwd]);
  await fs.mkdir(path.join(pwd, "logs"));
  const runner = [
    "#!/bin/bash",
    "set -u",
    "cd " + quote(pwd) + " || exit 1",
    "export CODEX_HOME=" + quote(path.join(actualHome, ".codex")),
    "export CODEX_SQLITE_HOME=" + quote(path.join(pwd, "logs")),
    "export PATH=" + quote(path.dirname(process.execPath)) + ':"$PATH"',
    'printf "\\033[2J\\033[HCodex · Ready\\n"',
    "while IFS= read -r question; do",
    "  " +
      quote(codex) +
      " exec --ephemeral --ignore-user-config --sandbox read-only -c check_for_update_on_startup=false -c project_doc_max_bytes=0 -c history.persistence='\"none\"' -c model_reasoning_effort='\"low\"' -c " +
      quote("log_dir=" + JSON.stringify(path.join(pwd, "logs"))) +
      ' --color always --output-last-message answer.txt "$question" </dev/null',
    "  result=$?",
    '  printf "\\nCODEX_RETURN=%d\\n" "$result"',
    "done",
  ].join("\n");
  const claudeRunner = [
    "#!/bin/bash",
    "set -eu",
    "cd " + quote(pwd),
    "echo $$ >pid",
    "export HOME=" + quote(actualHome),
    "export CLAUDE_CODE_SKIP_PROMPT_HISTORY=1 DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_AUTO_MEMORY=1",
    "exec " +
      quote(cli) +
      " --session-id " +
      claudeId +
      " --safe-mode --tools '' --strict-mcp-config --no-chrome --setting-sources '' --prompt-suggestions false",
  ].join("\n");
  await fs.writeFile(
    path.join(pwd, "ask.sh"),
    mode === "claude"
      ? claudeRunner
      : mode === "tui"
        ? await prepareTui()
        : runner,
    { mode: 0o700 },
  );
  if (!interactive) await lab.commands.sshHost();
  for (const label of interactive ? [primary] : ["Codex", "Text", "SSH"]) {
    let b = await local("bootstrap");
    const id = randomUUID(),
      wid = randomUUID(),
      h = b.document.hosts[0];
    const root = {
      kind: "pane",
      id,
      hostId: label === "SSH" ? h.id : "00000000-0000-4000-8000-000000000001",
    };
    if (label !== "SSH")
      root.local = {
        shell: "bash",
        cwd: pwd,
        profiles: { mode: "inherit", ids: [] },
      };
    b.document.workspaces.push({ id: wid, name: label, root });
    await local("save", b.document);
    await select(label);
    await local("session.connect", {
      id,
      hostId: root.hostId,
      onlyIfDisconnected: true,
    });
    await expect
      .poll(async () => (await sessionState(id))?.status, { timeout: 20000 })
      .toBe("connected");
    const state = await sessionState(id);
    panes[label] = { id, generation: state.generation };
    if (label !== "SSH") {
      await expect(page.locator(".xterm-rows:visible").last()).toContainText(
        /[$%]\s*$/,
        { timeout: 15000 },
      );
      const command =
        label === primary
          ? "exec /bin/bash " + quote(path.join(pwd, "ask.sh"))
          : "printf '\\033[2J\\033[HText · Ready\\n'; exec /bin/cat > " +
            quote(file);
      await local("session.input", {
        id,
        sessionInstanceId: state.generation,
        data: command + "\r",
      });
      if (!interactive)
        await expect(page.locator(".xterm-rows:visible").last()).toContainText(
          label + " · Ready",
        );
    }
  }
  await select(primary);
  const display = await app.evaluate(({ BrowserWindow, screen }, visible) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (visible) {
      const work = screen.getPrimaryDisplay().workArea;
      win.setBounds({
        ...work,
        width: Math.min(1440, work.width),
        height: Math.min(900, work.height),
      });
      win.setAlwaysOnTop(true);
      win.showInactive();
    }
    const { width, height } = win.getContentBounds();
    return {
      width,
      height,
      visible: win.isVisible(),
      scale: screen.getPrimaryDisplay().scaleFactor,
    };
  }, mode === "desktop");
  return {
    display,
    fixture: mode === "claude" ? digest(pwd) : undefined,
    version: execFileSync(cli, ["--version"], { encoding: "utf8" }).trim(),
    lock: await lockState(),
  };
}
async function select(label) {
  await page
    .locator(".workspace-tab .workspace-select")
    .filter({ hasText: label })
    .first()
    .click();
  await expect(
    page.locator(".workspace-tab.active .workspace-name"),
  ).toHaveText(label);
  await sched();
}
async function receipt(label) {
  const p = panes[label],
    s = await sessionState(p.id);
  if (
    !p.generation ||
    s?.status !== "connected" ||
    s.generation !== p.generation
  )
    throw Error("Session changed");
  const data =
    label === "SSH"
      ? lab.sshInput()
      : await fs
          .readFile(label === "Text" ? file : out, "utf8")
          .catch(() => "");
  return {
    bytes: Buffer.byteLength(data),
    hash: digest(data),
    generation: s.generation,
    ok: label === "Codex" ? data.includes("PASSPORT-7319") : undefined,
  };
}
const actions = {
  ...lab.commands,
  setup,
  select,
  sample,
  lockState,
  claudeState,
  tuiState,
  receipt,
};
const reader = createInterface({ input: process.stdin });
try {
  for await (const line of reader) {
    try {
      const { name, value } = JSON.parse(line);
      if (mode === "claude" && name === "finish") break;
      if (!Object.hasOwn(actions, name)) throw Error("Unknown test step");
      const result = await actions[name](value);
      process.stdout.write(
        JSON.stringify({ ok: true, result: result ?? null }) + "\n",
      );
    } catch (e) {
      process.stdout.write(
        JSON.stringify({ ok: false, error: String(e).slice(0, 550) }) + "\n",
      );
    }
  }
} finally {
  reader.close();
  await lab.close();
  if (mode === "claude") process.stdin.destroy();
}
