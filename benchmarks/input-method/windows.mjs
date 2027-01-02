import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { sourceDigest } from "../frameworks/source.mjs";
import { prepareWindowsIme } from "./windows-build.mjs";

assert.equal(process.platform, "win32");
const here = path.dirname(fileURLToPath(import.meta.url));
const bin = path.join(here, "../frameworks/bin");
const selected = process.argv.slice(2);
const stacks = selected.length ? selected : ["electron", "wails", "tauri"];
const source = await sourceDigest();
const results = path.resolve(here, "../../release/checks/frameworks",
  new Date().toISOString().replace(/[:.]/g, "-") + "-win32-ime");
await fs.mkdir(results, { recursive: true });
await fs.writeFile(path.join(results, "host.json"), JSON.stringify({mode: "ime", source, os: os.release(), arch: os.arch(), cpu: os.cpus()[0].model}));
console.log(results);
const exitCode = (child) => new Promise((resolve, reject) => {
  child.once("error", reject);
  child.once("exit", resolve);
});
async function trial(stack, program, control, round) {
  assert(["electron", "wails", "tauri"].includes(stack));
  const meta = JSON.parse(await fs.readFile(path.join(bin, stack + ".json"), "utf8"));
  assert.equal(meta.source, source);
  const scenario = control ? "control" : "ime";
  const dir = path.join(results, stack + "-" + scenario + "-" + round);
  await fs.mkdir(dir);
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "passport-ime-"));
  const log = path.join(dir, "events.jsonl");
  await fs.writeFile(log, "");
  const ssh = [path.join(process.env.SystemRoot, "System32/OpenSSH/ssh.exe")];
  const config = {stack, scenario:"ime", imeControl:control, imeTestPaste:true, panes:1, windows:true, local:[path.join(process.env.SystemRoot, "System32/cmd.exe"), "/d", "/q"], interactive:ssh, ssh};
  const app = spawn(program.exe, program.args, {cwd: profile, env: {...process.env,
    PASSPORT_LAB_CONFIG:JSON.stringify(config), PASSPORT_LAB_LOG:log, PASSPORT_LAB_PROFILE:profile}, stdio:"ignore"});
  const finished = exitCode(app);
  let reason;
  try {
    const until = Date.now() + 30000;
    const ready = control ? "control-ready" : "terminal-observer-ready";
    while (!(await fs.readFile(log, "utf8")).includes('"event":"' + ready + '"')) {
      if (app.exitCode !== null || Date.now() > until) throw Error("The terminal did not become ready");
      await wait(150);
    }
    const helper = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
      path.join(here, "windows-keys.ps1"), String(app.pid)], {windowsHide:true});
    const stdout = [], stderr = [];
    helper.stdout.on("data", (part) => stdout.push(part));
    helper.stderr.on("data", (part) => stderr.push(part));
    const code = await exitCode(helper);
    const diagnostics = Buffer.concat([...stdout, ...stderr]).toString();
    await fs.writeFile(path.join(dir, "native.log"), diagnostics);
    if (code !== 0) throw Error(diagnostics.trim());
    const timeLeft = Date.now() + 6500;
    while (app.exitCode == null && app.signalCode == null && Date.now() < timeLeft) await wait(100);
  } catch (error) {
    reason = error.message;
  } finally {
    if (app.exitCode == null && app.signalCode == null) app.kill();
    await finished;
    await fs.rm(profile, {recursive:true, force:true, maxRetries:8, retryDelay:200});
  }
  const events = (await fs.readFile(log, "utf8")).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
  const evidence = events.filter((r) => r.event === "native-input-evidence");
  const inputs = evidence.at(-1)?.input || [];
  const composed = inputs.some(([name, text, trusted]) => trusted && ["input","compositionupdate","beforeinput"].includes(name) && ["확","인","한","글","자"].includes(text));
  const deleted = inputs.filter(([name, key, trusted]) => trusted && name === "keydown" && key === "Backspace").length;
  const field = control ? "control" : "terminal";
  const before = evidence.some((r) => r[field]?.includes("확인한글자"));
  const after = evidence.some((r) => r[field]?.trimEnd().endsWith("확인한글🙂") && r.input.filter(([name,key,trusted]) => trusted && name === "keydown" && key === "Backspace").length === 2);
  const originalGate = events.some((r) => r.event === "ime-text-observed" && r.composed && r.deleted) && events.some((r) => r.event === "passed");
  const pass = !reason && composed && deleted === 2 && before && after;
  const originalGateReason = events.find((r) => r.event === "failed")?.reason;
  const status = pass ? "passed" : composed && deleted === 2 ? "failed" : "unverified";
  await fs.writeFile(path.join(dir, "trial.json"), JSON.stringify({stack, scenario, round, status, pass, reason, composed, deleted, before, after, originalGate, originalGateReason, ...meta}, null, 2));
  console.log(stack, scenario, status, reason || "");
  return pass;
}
assert(stacks.every((stack) => ["electron","wails","tauri"].includes(stack)));
const work = await fs.mkdtemp(path.join(os.tmpdir(), "passport-ime-build-"));
try {
  const programs = await prepareWindowsIme(stacks, work);
  for (let round=1; round<=3; round++) for (const stack of stacks) for (const control of [true, false]) {
    if (!await trial(stack, programs.get(stack), control, round)) process.exitCode = 1;
  }
} finally {
  await fs.rm(work, {recursive:true, force:true, maxRetries:8, retryDelay:250});
}
