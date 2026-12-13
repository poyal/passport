// Drop one answer in a disposable host. The old route looks writable but
// cannot finish its handshake. Reauthenticate only one endpoint at a time.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { interrupt, reconnect } from "./transfer-check.mjs";

async function refresh(device) {
  await device.station.page.evaluate(() =>
    window.remotePassport.request({ kind: "guide.reconnect" }),
  );
  await expect
    .poll(async () => (await device.commands.state()).serverOnline)
    .toBe(true);
}

// Hold the answer *after* it has been checked by main, while ICE is pending.
// Rotating the guide connection here must preserve the same handshake.
async function holdAcceptedAnswer(page) {
  await page.evaluate(() => {
    const prototype = RTCPeerConnection.prototype;
    const original = prototype.setRemoteDescription;
    prototype.setRemoteDescription = async function (description) {
      prototype.setRemoteDescription = original;
      await new Promise((resolve) => {
        window.releaseAnswer = resolve;
      });
      return original.call(this, description);
    };
  });
  await interrupt(page);
  await page.waitForFunction(() => !!window.releaseAnswer);
}

export async function routeChange(host, viewer, page, target, verify) {
  const h = host.commands,
    w = viewer.commands;
  async function checkInput(text) {
    await page.keyboard.insertText(text);
    await verify(text);
  }
  const answers = () => host.station.app.evaluate(() => globalThis.labAnswers);
  await host.station.app.evaluate(({ ipcMain }) => {
    const handlers = ipcMain._invokeHandlers;
    const original = handlers.get("remote:request");
    if (typeof original !== "function") throw Error("Cannot observe answers");
    globalThis.labAnswers = 0;
    handlers.set("remote:request", (event, msg) => {
      if (msg.kind === "signal") {
        globalThis.labAnswers++;
        if (globalThis.dropLabAnswer) {
          globalThis.dropLabAnswer = false;
          return { value: undefined };
        }
      }
      return original(event, msg);
    });
    globalThis.restoreAnswers = () => handlers.set("remote:request", original);
  });
  async function dropNextAnswer() {
    const before = await answers();
    await host.station.app.evaluate(() => {
      globalThis.dropLabAnswer = true;
    });
    return before;
  }
  async function loseAnswer() {
    const before = await dropNextAnswer();
    const start = performance.now();
    await interrupt(page);
    await page.keyboard.insertText("오프라인 입력 금지");
    await expect
      .poll(answers, { timeout: 10000, intervals: [50] })
      .toBe(before + 1);
    const old = (await w.state()).connections[0];
    assert(old && !old.ready);
    // Recomputing the same route or receiving an OS event isn't evidence
    // that either endpoint has a new authenticated socket.
    await viewer.station.page.evaluate(async () => {
      const { receiving, power } = await window.remotePassport.request({
        kind: "state",
      });
      await window.remotePassport.request({
        kind: "options",
        receiving,
        power,
      });
    });
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    assert.equal((await w.state()).connections[0]?.sid, old.sid);
    return { start, before, old };
  }
  const times = [];
  try {
    for (const [name, device] of [
      ["host", host],
      ["viewer", viewer],
    ]) {
      const { start, before, old } = await loseAnswer();
      const renewed = performance.now();
      await refresh(device);
      await reconnect(page);
      const end = performance.now();
      const ms = Math.round(end - renewed);
      console.log(
        "route",
        name,
        "disconnect to view",
        Math.round(end - start),
        "ms, refresh to view",
        ms,
        "ms",
      );
      times.push(ms);
      assert.equal(await answers(), before + 2, "Duplicate replacement");
      const links = (await w.state()).connections;
      assert.equal(links.length, 1);
      assert(links[0].ready && links[0].sid !== old.sid);
      await w.take();
      await checkInput("재연결 " + name);
      await expect
        .poll(async () => (await h.state()).connections.length)
        .toBe(1);
    }
    assert(
      times.every((ms) => ms < 10000),
      "Stale offer waited for the ICE timeout",
    );

    await holdAcceptedAnswer(page);
    const [{ sid }] = (await w.state()).connections;
    await refresh(viewer);
    assert.equal((await w.state()).connections[0]?.sid, sid);
    await page.evaluate(() => {
      window.releaseAnswer();
      delete window.releaseAnswer;
    });
    await reconnect(page);
    await w.take();
    await refresh(viewer);
    await checkInput("조작권 유지");
    assert.equal((await w.state()).connections[0]?.sid, sid);
    console.log(
      "PASS answered negotiation and live lease survive guide renewal",
    );

    await w.closeView();
    const count = await dropNextAnswer();
    const opened = viewer.station.app.waitForEvent("window");
    await Promise.all([
      w.open(target),
      (async () => {
        await expect.poll(answers, { timeout: 10000 }).toBe(count + 1);
        await refresh(host);
      })(),
    ]);
    page = await opened;
    assert.equal(await answers(), count + 2);
    await w.take();
    await checkInput("첫 접속");
    console.log("PASS first open retries once on a new route");

    const { before } = await loseAnswer();
    await h.remove((await w.state()).id);
    await expect.poll(() => page.isClosed()).toBe(true);
    assert.equal((await w.state()).connections.length, 0);
    assert.equal(await answers(), before + 1);
    console.log("PASS revocation cancels pending offer without retry");
  } finally {
    await host.station.app.evaluate(() => {
      globalThis.restoreAnswers();
      delete globalThis.restoreAnswers;
      delete globalThis.dropLabAnswer;
      delete globalThis.labAnswers;
    });
  }
}
