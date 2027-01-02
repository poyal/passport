import fs from "node:fs/promises";
import path from "node:path";
const roots = process.argv.slice(2);
if (!roots.length) throw Error("Pass one or more run directories");
const q = (a, p) =>
  a.length
    ? [...a].sort((x, y) => x - y)[
        Math.min(a.length - 1, Math.ceil(p * a.length) - 1)
      ]
    : null;
const format = (v) => (v == null ? "—" : Number(v.toFixed(1)).toString());
const rows = [],
  M = 1024 ** 2;
for (const root of roots) {
  const host = JSON.parse(
    await fs.readFile(path.join(root, "host.json"), "utf8"),
  );
  for (const ent of await fs.readdir(root, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const f = (n) => path.join(root, ent.name, n);
    const jsonlines = async (n) =>
      (await fs.readFile(f(n), "utf8"))
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map(JSON.parse);
    let trial;
    try {
      trial = JSON.parse(await fs.readFile(f("trial.json"), "utf8"));
    } catch {
      console.log("미완료", ent.name);
      continue;
    }
    const events = await jsonlines("events.jsonl"),
      samples = await jsonlines("processes.jsonl").catch(() => []);
    const window = events.find((e) => e.event === "window");
    if (trial.eligible === false || (window && window.visible !== "visible")) {
      console.log("표시 조건 미충족으로 비교 제외", host.os, ent.name);
      continue;
    }
    const mem = samples.map((v) =>
      v.processes
        .filter((p) => p.role === "app")
        .reduce((a, p) => a + p.bytes / M, 0),
    );
    const web = samples.some((v) =>
      v.processes.some(
        (p) =>
          p.id !== trial.pid &&
          /webkit.*webcontent|msedgewebview2|electron.*helper|electron\.exe/i.test(
            p.name,
          ),
      ),
    );
    const cpu = [];
    for (let i = 1; i < samples.length; i++) {
      const before = new Map(
        samples[i - 1].processes
          .filter((p) => p.role === "app")
          .map((p) => [p.id, p.cpuMs]),
      );
      const ms = samples[i].processes
        .filter((p) => p.role === "app" && before.has(p.id))
        .reduce((n, p) => n + Math.max(0, p.cpuMs - before.get(p.id)), 0);
      cpu.push((100 * ms) / (samples[i].at - samples[i - 1].at));
    }
    const start = samples[0]?.at ?? 0,
      finish = samples.at(-1)?.at ?? 0;
    const warm = mem.filter(
      (_, i) =>
        samples[i].at >= start + 300000 && samples[i].at < start + 600000,
    );
    const last = mem.filter((_, i) => samples[i].at >= finish - 300000);
    const growth =
      warm.length && last.length ? q(last, 0.5) - q(warm, 0.5) : null;
    const outputs = events.filter((e) => e.event === "output");
    const parts = outputs.length ? outputs : [{}];
    for (const e of parts) {
      const lat = (e.samples || []).map((p) => p[0]),
        render = (e.samples || []).map((p) => p[1]);
      const valid =
        trial.pass &&
        (!outputs.length ||
          (e.wireVerified &&
            lat.length > 0 &&
            lat.length === e.probeCount &&
            e.lateDispatches === 0 &&
            e.visible === "visible"));
      const sustained = ["sustained", "soak"].includes(trial.scenario);
      const rate = e.elapsedMs > 0 ? (1000 * e.total) / e.elapsedMs : null;
      rows.push({
        os: host.os,
        arch: host.arch,
        cpu: host.cpu,
        source: host.source,
        stack: trial.stack,
        scenario: trial.scenario,
        stage: e.stage ?? "",
        pass:
          !!valid &&
          (!sustained ||
            (q(lat, 0.95) < 100 &&
              q(render, 0.95) < 250 &&
              Math.max(...render) < 3000 &&
              rate >= 102400 * 0.95)),
        count: lat.length,
        start: trial.startupMs,
        lat: q(lat, 0.95),
        max: lat.length ? Math.max(...lat) : null,
        render: q(render, 0.95),
        mibps: rate == null ? null : (rate * e.panes) / M,
        ram: web && mem.length ? Math.max(...mem) : null,
        ramMedian: web ? q(mem, 0.5) : null,
        growth: web && trial.scenario === "soak" ? growth : null,
        cpuPct: web ? q(cpu, 0.5) : null,
        packageMiB: trial.packageBytes / M,
        baseMiB: trial.baseBytes / M,
        completeMemory: web,
      });
    }
  }
}
const groups = Map.groupBy(rows, (r) =>
  JSON.stringify([r.os, r.arch, r.cpu, r.source, r.scenario, r.stage, r.stack]),
);
console.log(
  "| OS | 시나리오 | 단계 | 기술 | 통과/횟수 | 시작 ms | 입력 p95 ms | 표시 p95 ms | 입력 최대 ms | 수신 MiB/s | 최대 RAM MiB | RAM 증가 MiB | CPU % | 설치 파일 MiB |",
);
console.log(
  "|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
);
for (const list of groups.values()) {
  const r = list[0],
    range = (k) => {
      const a = list.map((x) => x[k]).filter(Number.isFinite);
      if (!a.length) return "—";
      return (
        format(q(a, 0.5)) +
        (a.length > 1
          ? " (" + format(Math.min(...a)) + "–" + format(Math.max(...a)) + ")"
          : "")
      );
    };
  console.log(
    "| " +
      [
        r.os,
        r.scenario,
        r.stage,
        r.stack,
        list.filter((r) => r.pass).length + "/" + list.length,
        ...[
          "start",
          "lat",
          "render",
          "max",
          "mibps",
          "ram",
          "growth",
          "cpuPct",
          "packageMiB",
        ].map(range),
      ].join(" | ") +
      " |",
  );
}
