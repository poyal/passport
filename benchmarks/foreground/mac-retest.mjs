// Rerun incomplete visible-window workloads using the original packages and SSH fixture.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL, fileURLToPath } from "node:url";

assert.equal(process.platform, "darwin");
const [base, primary, out] = process.argv.slice(2).map((p) => path.resolve(p));
const json = async (file) => JSON.parse(await fs.readFile(file, "utf8"));
const logs = async (file) => (await fs.readFile(file, "utf8")).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
const exists = (p) => fs.access(p).then(() => true, () => false);
const {sourceDigest} = await import(pathToFileURL(path.join(base, "source.mjs")));
const {fixture} = await import(pathToFileURL(path.join(base, "fixture.mjs")));
const {pastePayload} = await import(pathToFileURL(path.join(base,"payload.mjs")));
const host = await json(path.join(primary, "host.json"));
const minimumIdleSeconds = Number(process.env.PASSPORT_LAB_IDLE_SECONDS ?? 180);
assert(Number.isFinite(minimumIdleSeconds) && minimumIdleSeconds >= 0);
assert.equal(await sourceDigest(), host.source);
await fs.mkdir(out, {recursive:true});
await fs.writeFile(path.join(out,"host.json"), JSON.stringify({...host, mode:"controlled-retry",
  runnerSha256:createHash("sha256").update(await fs.readFile(fileURLToPath(import.meta.url))).digest("hex"),
  launch:"LaunchServices", minimumIdleSeconds}, null, 2));

const sshPasteHash = createHash("sha256").update(pastePayload()).digest("hex");
const focusLog = path.join(primary, "foreground.jsonl");
function candidates(exe) {
  return execFileSync("/bin/ps",["-axo","pid=,comm="],{encoding:"utf8"}).split("\n").flatMap((line) => {
    const row = /^\s*(\d+)\s+(.+)$/.exec(line);
    return row?.[2] === exe ? [Number(row[1])] : [];
  });
}
function idleSeconds() {
  const state = execFileSync("/usr/sbin/ioreg",["-c","IOHIDSystem","-r","-d","1","-l"], {encoding:"utf8"});
  const value = /"HIDIdleTime"\s*=\s*(\d+)/.exec(state)?.[1];
  assert(value,"Cannot determine whether the Mac desktop is idle");
  return Number(value)/1e9;
}
async function whenIdle() {
  while (idleSeconds() < minimumIdleSeconds) await wait(30000);
}
const findWebKit = () => execFileSync("/bin/ps",["-axo","pid=,comm="],{encoding:"utf8"}).split("\n")
  .filter((line) => line.includes("com.apple.WebKit.")).map((line) => parseInt(line.trim(),10));
async function rerun(trial) {
  const {stack, scenario, round} = trial;
  const name = [stack,scenario,round].join("-");
  const folder = path.join(out,name);
  if (await exists(path.join(folder,"trial.json"))) return;
  const meta = await json(path.join(base,"bin",stack+".json"));
  assert.equal(meta.source, host.source);
  const exe = path.resolve(base,"bin",meta.bin);
  const bundle = path.dirname(path.dirname(path.dirname(exe)));
  assert(bundle.endsWith(".app"));
  await whenIdle();
  assert.deepEqual(candidates(exe), [], "A matching test app is already open");
  const prev = findWebKit();
  await fs.mkdir(folder,{recursive:true});
  const eventsFile = path.join(folder,"events.jsonl");
  await fs.writeFile(eventsFile,"");
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),"passport-controlled-"));
  let server, opener, sampler, awake, pid, end, sampleEnd, timedOut=false;
  const launch = Date.now();
  const row = {stack,scenario,round,...meta,launch,pass:false};
  try {
    server=await fixture(profile);
    const config={stack,scenario,windows:false,pasteSha256:sshPasteHash,
      panes:["sustained","soak"].includes(scenario)?16:1, ssh:server.ssh,
      interactive:server.ssh.map((v)=>v==="-T"?"-tt":v),local:["/bin/zsh","-dfi"]};
    const env={PASSPORT_LAB_CONFIG:JSON.stringify(config),PASSPORT_LAB_LOG:eventsFile,
      PASSPORT_LAB_PROFILE:profile,TMPDIR:os.tmpdir(),HISTFILE:path.join(profile,"history"),ZDOTDIR:profile};
    const args=["-n","-W",...Object.entries(env).flatMap(([k,v])=>["--env",k+"="+v]),bundle];
    opener=spawn("/usr/bin/open",args,{stdio:"ignore"});
    end=once(opener,"exit");
    for(let i=0;i<100&&!pid&&opener.exitCode===null;i++) {
      const found=candidates(exe);
      assert(found.length<=1);
      pid=found[0];
      if (!pid) await wait(40);
    }
    assert(pid,"The new application process could not be identified");
    row.pid=pid;
    awake=spawn("/usr/bin/caffeinate",["-di","-w",String(pid)],{stdio:"ignore"});
    sampler=spawn("/usr/bin/python3",[path.join(base,"sample.py"),String(pid),path.join(folder,"processes.jsonl"),JSON.stringify(prev)],{stdio:"ignore"});
    sampleEnd=once(sampler,"exit");
    const deadline=Date.now()+1000*({sustained:900,soak:2500,burst:3000}[scenario]);
    while(opener.exitCode===null && opener.signalCode===null && Date.now()<deadline) await wait(1000);
    if(opener.exitCode===null && opener.signalCode===null) {
      timedOut=true;
      if(candidates(exe).includes(pid)) process.kill(pid,"SIGTERM");
    }
    const [exit]=await end;
    const [sampleCode]=await sampleEnd;
    const events=await logs(eventsFile);
    const window=events.find((e)=>e.event==="window");
    const finish=events.at(-1)?.at ?? Date.now();
    const marks=(await logs(focusLog)).filter((e)=>e.pid===pid&&e.at>=launch&&e.at<=finish);
    row.foregroundObserved=marks.some((e)=>e.front);
    const settling=(window?.at??launch)+1500;
    const initial=marks.filter((e)=>e.at<=settling).at(-1);
    row.foregroundLost=initial?.front===false || marks.some((e)=>!e.front&&e.at>settling&&e.at<finish-250);
    row.visible=window?.visible;
    row.eligible=row.visible==="visible" && row.foregroundObserved && !row.foregroundLost;
    row.pass=row.eligible && !timedOut && exit===0 && sampleCode===0 && events.at(-1)?.event==="passed";
    row.reason=events.find((e)=>e.event==="failed")?.reason;
    if(!row.eligible) row.reason="Foreground visible-window condition was not verified";
    else if(timedOut) row.reason="Workload timeout";
    await fs.writeFile(path.join(folder,"foreground.json"),JSON.stringify(marks));
  } catch(error) {
    row.reason=String(error);
  } finally {
    if(pid && candidates(exe).includes(pid)) process.kill(pid,"SIGTERM");
    if (opener?.exitCode===null && opener?.signalCode===null) opener.kill();
    if (sampler?.exitCode===null && sampler?.signalCode===null) sampler.kill();
    awake?.kill();
    await server?.close();
    await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    await fs.writeFile(path.join(folder,"trial.json"),JSON.stringify(row,null,2));
    console.log(name,row.pass?"PASS":"INCOMPLETE",row.reason||"");
  }
}
const problems=await json(path.join(primary,"failures.json")).catch(()=>[]);
for (const failure of problems) {
  if (["sustained","burst","soak"].includes(failure.scenario)) await rerun(failure);
}
await fs.writeFile(path.join(out,"complete.json"),JSON.stringify({finishedAt:new Date().toISOString()}));
