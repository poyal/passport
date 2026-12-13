import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export async function soak(instance, remote, id, minutes) {
  assert(Number.isFinite(minutes) && minutes >= 1 && minutes <= 120);
  const { station, commands: w } = instance;
  const start = Date.now(),
    initial = await remote("start");
  const digest = (s) => createHash("sha256").update(s).digest("hex");
  let expected = "작성 중",
    view,
    bytes = 0,
    rounds = 0;
  const waits = [],
    observations = [],
    latencies = [];
  const baseline = await w.metrics();
  async function closeView() {
    await w.closeView();
    await expect
      .poll(async () => {
        const { windows, contents } = await w.metrics();
        return { windows, contents };
      })
      .toEqual({ windows: baseline.windows, contents: baseline.contents });
  }
  await station.page.context().addInitScript(() => {
    const create = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (...args) {
      window.labConnection = this;
      return create.apply(this, args);
    };
  });
  async function traffic() {
    return view.evaluate(async () => {
      const stats = await window.labConnection.getStats();
      const pair = stats.get(
        [...stats.values()].find(
          (s) => s.type === "transport" && s.selectedCandidatePairId,
        ).selectedCandidatePairId,
      );
      return pair.bytesReceived + pair.bytesSent;
    });
  }
  async function connect() {
    const before = Date.now();
    const event = station.app.waitForEvent("window");
    await w.open({ id, identity: initial.identity });
    view = await event;
    await w.take();
    waits.push(Date.now() - before);
    assert.equal(await view.locator(".remote-alert").count(), 0);
    await expect
      .poll(async () =>
        (await remote("state")).connections
          .filter((c) => c.incoming)
          .map((c) => c.panes),
      )
      .toEqual([1]);
  }
  async function sample() {
    const [host, viewer, data] = await Promise.all([
      remote("metrics"),
      w.metrics(),
      traffic(),
    ]);
    const report = {
      elapsed: Math.round((Date.now() - start) / 1000),
      rounds,
      windows: waits.length,
      bytes: bytes + data,
      host,
      viewer,
    };
    observations.push(report);
    console.log("SAMPLE", JSON.stringify(report));
  }
  await connect();
  await sample();
  let next = Date.now(),
    nextSample = start + 30000,
    nextRestart = start + 60000;
  do {
    const msg =
      "한글 ABC-" + rounds + " " + "테스트 ".repeat(rounds % 10 === 0 ? 40 : 1);
    expected += msg;
    const sent = Date.now();
    await view.keyboard.insertText(msg);
    await view.waitForFunction(
      (n) =>
        document
          .querySelector(".remote-screen .xterm-rows")
          ?.textContent.includes("bytes=" + n),
      Buffer.byteLength(expected),
      { timeout: 7000 },
    );
    latencies.push(Date.now() - sent);
    const current = await remote("info");
    assert.equal(current.generation, initial.generation);
    assert.equal(current.pid, initial.pid);
    assert.equal(current.hash, digest(expected));
    rounds++;
    if (Date.now() >= nextSample) {
      await sample();
      nextSample += 30000;
    }
    if (
      Date.now() >= nextRestart &&
      Date.now() + 15000 < start + minutes * 60000
    ) {
      bytes += await traffic();
      await closeView();
      await connect();
      nextRestart += 120000;
    }
    next += 5000;
    await delay(
      Math.max(0, Math.min(start + minutes * 60000, next) - Date.now()),
    );
  } while (Date.now() - start < minutes * 60000);
  await sample();
  assert.equal((await remote("info")).hash, digest(expected));
  await closeView();
  await expect
    .poll(async () => (await remote("state")).connections.length, {
      timeout: 28000,
    })
    .toBe(0);
  const describe = (v) => {
    const sorted = [...v].sort((a, b) => a - b);
    return {
      min: sorted[0],
      p50: sorted[Math.floor(v.length * 0.5)],
      p95: sorted[Math.ceil(v.length * 0.95) - 1],
      max: sorted.at(-1),
    };
  };
  const metrics = (who) => ({
    processes: describe(observations.map((s) => s[who].count)),
    workingMiB: describe(observations.map((s) => s[who].workingMiB)),
    cpu: describe(observations.slice(1).map((s) => s[who].cpu)),
  });
  console.log(
    "PASS SOAK",
    JSON.stringify({
      last: observations.at(-1),
      latencyMs: describe(latencies),
      connectMs: describe(waits),
      host: metrics("host"),
      viewer: metrics("viewer"),
    }),
  );
}
