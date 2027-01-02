import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resources, root } from "./data.mjs";

// Rebuild the report snapshot from closed Playwright runs and process samples.
const here = path.dirname(fileURLToPath(import.meta.url));
const lab = path.resolve(
  process.argv[2] ?? path.join(root, "release/checks/output-fix-20261128"),
);
const read = (file) => fs.readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const lines = (file) => read(file).trim().split(/\r?\n/).map(JSON.parse);
const sha256 = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const spec = {
  win: {
    single: {
      baseline: ["baseline-64", "b64-2", "b64-3"],
      candidate: ["candidate-64"],
      wide: ["wide64", "wide64-2", "wide64-3"],
    },
    full: { candidate: ["candidate-full"], wide: ["wide-full", "wide-full-2"] },
  },
  mac: {
    single: {
      baseline: ["b64", "b64-2", "b64-3"],
      candidate: ["c64", "narrow64-2", "narrow64-3"],
      wide: ["wide64", "wide64-2", "wide64-3"],
    },
    full: { candidate: ["full"], wide: ["wide-full", "wide-full-2"] },
  },
};
function result(os, id, sizes) {
  const dir = path.join(lab, os, "evidence", id);
  const { stats, errors } = json(path.join(dir, "report.json"));
  assert.equal(stats.expected, 1, id);
  assert.equal(stats.unexpected + stats.flaky + stats.skipped, 0, id);
  assert.deepEqual(errors, [], id);
  const events = lines(path.join(dir, "lifecycle.jsonl"));
  const launch = events.filter((e) => e.kind === "launch");
  assert.equal(launch.length, 1);
  assert(
    events.some(
      (e) =>
        e.kind === "shutdown-audit" &&
        e.pid === launch[0].pid &&
        e.mode === "passive" &&
        e.shown >= 1 &&
        e.focused === 0,
    ),
    id,
  );
  for (const kind of ["window", "exit"])
    assert(
      events.some(
        (e) =>
          e.pid === launch[0].pid &&
          e.kind === kind &&
          (kind !== "exit" || e.code === 0),
      ),
    );
  const results = path.join(dir, "results");
  const [folder] = fs
    .readdirSync(results, { withFileTypes: true })
    .filter((e) => e.isDirectory());
  const file = path.join(results, folder.name, "terminal-large-text.json");
  const { version, platform, stages } = json(file);
  assert.equal(version, "1.4.1");
  assert.equal(platform, os === "win" ? "win32 x64" : "darwin arm64");
  assert.deepEqual(
    stages.map((s) => s.inputMiB),
    sizes,
  );
  for (const s of stages) {
    assert(
      s.connected && s.tailRendered && s.sentBytes === s.inputMiB * 2 ** 20,
    );
    assert(
      s.observedBytes >= s.sentBytes && s.observedBytes - s.sentBytes < 16384,
    );
    assert(s.inputSamples > 0 && s.inputLoopbackMaxMs <= 5000);
    assert(
      s.peakWorkingSetMiB > 0 &&
        s.peakWorkingSetMiB <= 3072 &&
        s.meanCpuPercentOneCore > 0,
    );
  }
  return { id, sha256: sha256(file), stages };
}
const snapshot = { platforms: {}, wails: {} };
for (const [os, { single, full }] of Object.entries(spec)) {
  const builds = json(path.join(lab, os, "evidence/builds.json"));
  const p = (snapshot.platforms[os] = { builds, single: {}, full: [] });
  for (const [variant, ids] of Object.entries(single)) {
    p.single[variant] = ids.map((id) => {
      const { sha256, stages } = result(os, id, [64]);
      return { id, sha256, ...stages[0] };
    });
  }
  for (const [variant, ids] of Object.entries(full))
    for (const id of ids)
      p.full.push({ variant, ...result(os, id, [16, 64, 256, 1024, 8]) });
  snapshot.wails[os] = {};
  for (const variant of ["base", "queue4"]) {
    const id = "endurance-wails-" + variant + "-1-fresh";
    const dir = path.join(
      root,
      "release/checks/tuning",
      os === "win" ? "win32-refine" : "darwin-refine",
      id,
    );
    const stage = lines(path.join(dir, "events.jsonl")).find(
      (e) => e.event === "output" && e.panes === 16 && e.rate > 0,
    );
    const samples = lines(path.join(dir, "processes.jsonl")).filter(
      (s) => s.at >= stage.at - stage.elapsedMs && s.at <= stage.at,
    );
    const r = json(path.join(dir, "record.json"));
    assert(r.eligible);
    const { cpu, ram } = resources(samples, r.pid);
    snapshot.wails[os][variant] = { id, samples: samples.length, cpu, ram };
  }
}
snapshot.finalMainSha256 = sha256(path.join(lab, "win/wide.cjs"));
assert.equal(
  snapshot.finalMainSha256,
  read(path.join(lab, "mac/evidence/wide.sha256")).split(/\s/)[0],
);
assert.equal(
  snapshot.platforms.win.builds.baselineMain,
  snapshot.platforms.mac.builds.baselineMain,
);
assert.equal(
  snapshot.platforms.win.builds.electron,
  snapshot.platforms.mac.builds.electron,
);
fs.writeFileSync(
  path.join(here, "output-fix.json"),
  JSON.stringify(snapshot, null, 2) + "\n",
);
