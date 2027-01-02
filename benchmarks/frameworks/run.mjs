import { createHash } from "node:crypto";
import { pastePayload } from "./payload.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { sourceDigest } from "./source.mjs";
import { fileURLToPath } from "node:url";
import { fixture } from "./fixture.mjs";
const here = path.dirname(fileURLToPath(import.meta.url)),
  out = path.join(here, "bin");
const [mode = "full", ...requested] = process.argv.slice(2),
  win = process.platform === "win32";
const stacks = requested.length ? requested : ["electron", "wails", "tauri"];
const modes = [
  "full",
  "smoke",
  "ime",
  "startup",
  "check",
  "single",
  "sustained",
  "burst",
  "soak",
  "idle",
  "local-idle",
];
if (
  !modes.includes(mode) ||
  stacks.some((s) => !["electron", "wails", "tauri"].includes(s))
)
  throw Error("unknown scenario or stack");
if (!(
  (win && process.arch === "x64") ||
  (process.platform === "darwin" && process.arch === "arm64")
))
  throw Error("unsupported native host");
const output = path.resolve(
  process.env.PASSPORT_LAB_RESULTS ||
    path.join(here, "../../release/checks/frameworks"),
);
const dir = path.join(
  output,
  new Date().toISOString().replace(/[:.]/g, "-") +
    "-" +
    process.platform +
    "-" +
    mode,
);
await fs.mkdir(dir, { recursive: true });
const envInfo = {
  source: await sourceDigest(),
  os: os.release(),
  arch: process.arch,
  cpu: os.cpus()[0]?.model,
  memory: os.totalmem(),
  mode,
  stacks,
};
await fs.writeFile(
  path.join(dir, "host.json"),
  JSON.stringify(envInfo, null, 2),
);
console.log(dir);
async function trial(stack, scenario, round) {
  const label = stack + "-" + scenario + "-" + round,
    runDir = path.join(dir, label);
  await fs.mkdir(runDir);
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "passport-lab-"));
  let server, child, monitor, awake;
  try {
    const meta = JSON.parse(
      await fs.readFile(path.join(out, stack + ".json"), "utf8"),
    );
    if (meta.source !== envInfo.source)
      throw Error("Rebuild " + stack + " for this source");
    const bin = path.resolve(out, meta.bin);
    server = await fixture(profile);
    const config = {
      stack,
      scenario,
      windows: win,
      pasteSha256: createHash("sha256").update(pastePayload()).digest("hex"),
      panes: ["sustained", "soak"].includes(scenario) ? 16 : 1,
      ssh: server.ssh,
      interactive: server.ssh.map((v) => (v === "-T" ? "-tt" : v)),
      local: win
        ? [path.join(process.env.SystemRoot, "System32/cmd.exe"), "/d", "/q"]
        : ["/bin/zsh", "-dfi"],
    };
    const log = path.join(runDir, "events.jsonl");
    await fs.writeFile(log, "");
    const env = {
      ...process.env,
      PASSPORT_LAB_CONFIG: JSON.stringify(config),
      PASSPORT_LAB_LOG: log,
      PASSPORT_LAB_PROFILE: profile,

      HISTFILE: path.join(profile, "history"),
      ZDOTDIR: profile,
    };
    const previousWebKit =
      win || scenario === "startup"
        ? []
        : execFileSync("/bin/ps", ["-axo", "pid=,comm="], { encoding: "utf8" })
            .split("\n")
            .filter((v) => v.includes("com.apple.WebKit."))
            .map((v) => parseInt(v.trim(), 10));
    const t = Date.now();
    child = spawn(bin, [], {
      env,
      cwd: profile,
      stdio: ["ignore", "inherit", "inherit"],
      windowsHide: false,
    });
    const finished = once(child, "exit");
    await once(child, "spawn");
    if (!win)
      awake = spawn("/usr/bin/caffeinate", ["-di", "-w", String(child.pid)], {
        stdio: "ignore",
      });
    // Short startup trials exclude the process sampler to keep launch overhead constant.
    let monitored;
    if (scenario !== "startup") {
      const file = path.join(runDir, "processes.jsonl");
      monitor = win
        ? spawn(
            "powershell.exe",
            [
              "-NoProfile",
              "-ExecutionPolicy",
              "Bypass",
              "-File",
              path.join(here, "sample.ps1"),
              String(child.pid),
              file,
            ],
            { windowsHide: true },
          )
        : spawn("/usr/bin/python3", [
            path.join(here, "sample.py"),
            String(child.pid),
            file,
            JSON.stringify(previousWebKit),
          ]);
      monitor.stderr.pipe(process.stderr);
      monitored = once(monitor, "exit");
    }
    const deadlines = { soak: 2500, sustained: 900, burst: 3000, ime: 360 };
    const deadline = setTimeout(
      () => child.kill(),
      (deadlines[scenario] || 150) * 1000,
    );
    let status;
    try {
      [status] = await finished;
    } finally {
      clearTimeout(deadline);
    }
    if (monitored && (await monitored)[0] !== 0)
      throw Error("process sampler failed");
    const events = (await fs.readFile(log, "utf8"))
      .trim()
      .split(/\n/)
      .filter(Boolean)
      .map(JSON.parse);
    const pass = status === 0 && events.at(-1)?.event === "passed";
    const row = {
      stack,
      scenario,
      round,
      pass,
      pid: child.pid,
      launch: t,
      startupMs: events.find((e) => e.event === "shell-ready")?.at - t,
      ...meta,
      reason: events.find((e) => e.event === "failed")?.reason,
    };
    await fs.writeFile(
      path.join(runDir, "trial.json"),
      JSON.stringify(row, null, 2),
    );
    console.log(label, pass ? "PASS" : "FAIL", row.reason || "");
    if (!pass) throw Error(label + " incomplete, exit " + status);
  } finally {
    if (child?.exitCode == null && child?.signalCode == null) child?.kill();
    monitor?.kill();
    awake?.kill();
    await server?.close();
    await fs.rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  }
}
const failures = [];
const scenarios =
  mode === "full"
    ? [
        "startup",
        "idle",
        "local-idle",
        "check",
        "single",
        "sustained",
        "burst",
        "soak",
      ]
    : [mode];
for (const scenario of scenarios) {
  const rounds =
    mode === "smoke" || mode === "ime" ? 1 : scenario === "startup" ? 10 : 3;
  for (let i = 0; i < rounds; i++)
    for (let j = 0; j < stacks.length; j++) {
      const stack = stacks[(i + j) % stacks.length];
      try {
        await trial(stack, scenario, i + 1);
      } catch (error) {
        failures.push({ stack, scenario, round: i + 1, reason: String(error) });
        console.error(stack, scenario, error.message);
        await fs.writeFile(
          path.join(dir, "failures.json"),
          JSON.stringify(failures, null, 2),
        );
      }
    }
}
if (failures.length) process.exitCode = 1;
