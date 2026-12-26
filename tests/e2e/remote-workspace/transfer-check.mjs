// Disconnect only the lab peer. Other windows and the machine's network stay online.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { expect } from "@playwright/test";
const digest = (text) => createHash("sha256").update(text).digest("hex");
const button = (p, name) => p.getByRole("button", { name, exact: true });
export async function observe(viewer) {
  await viewer.station.page.context().addInitScript(() => {
    const original = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (...args) {
      window.labConnection = this;
      return original.apply(this, args);
    };
  });
}
export async function interrupt(page) {
  await page.evaluate(() => {
    const pc = window.labConnection;
    if (pc.connectionState !== "connected")
      throw Error("Expected a live WebRTC link");
    Object.defineProperty(pc, "connectionState", { value: "disconnected" });
    pc.dispatchEvent(new Event("connectionstatechange"));
    if (pc.signalingState === "closed")
      throw Error("Transient loss closed the link");
  });
  await expect(page.locator(".remote-empty h3")).toBeVisible({
    timeout: 17000,
  });
}
export async function reconnect(page) {
  await expect(page.locator(".remote-body")).toBeVisible({ timeout: 20000 });
}
export async function largeFile(host, viewer, page, pauseTransfer) {
  const folder = await host("filesDir");
  const receiver = await viewer.commands.filesDir();
  const name = "큰 파일 테스트.bin";
  const input = path.join(viewer.station.dir, name),
    output = path.join(receiver, name);
  const data = randomBytes((pauseTransfer ? 8 : 64) * 1024 * 1024 + 1539);
  const checksum = digest(data);
  await fs.writeFile(input, data);
  await viewer.station.app.evaluate(
    ({ dialog }, { input, output }) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [input],
      });
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: output,
      });
    },
    { input, output },
  );
  async function enter() {
    await button(page, "파일").click();
    const field = page.getByLabel("오른쪽 경로");
    await field.fill(folder);
    await field.press("Enter");
    await expect(button(page, "원격지 PC로 보내기")).toBeEnabled();
  }
  const state = (side) =>
    side === "host" ? host("exchangeState") : viewer.commands.exchangeState();
  async function partial(side) {
    const list = await state(side);
    return (
      list.length === 1 &&
      list[0].name.startsWith(".passport-") &&
      list[0].size > 0 &&
      list[0].size < data.length
    );
  }
  async function clear(side) {
    await expect.poll(() => state(side), { timeout: 28000 }).toEqual([]);
  }
  async function check(side) {
    await expect
      .poll(() => state(side), { timeout: 90000 })
      .toEqual([{ name, size: data.length }]);
    const actual =
      side === "host"
        ? await host("exchangeHash")
        : await viewer.commands.exchangeHash();
    assert.equal(actual, checksum);
  }
  const send = button(page, "원격지 PC로 보내기");
  const receive = button(page, "이 기기로 가져오기");
  await enter();
  await send.click();
  await expect.poll(() => partial("host")).toBe(true);
  if (pauseTransfer) {
    await pauseTransfer("upload");
    await check("host");
    await page.getByText(name, { exact: true }).click();
    await receive.click();
    await expect.poll(() => partial("viewer")).toBe(true);
    await pauseTransfer("download");
    await check("viewer");
    await check("host");
    console.log(
      "PASS exact SHA256 for both interrupted transfers",
      data.length,
    );
    return;
  }
  await button(page, "전송 취소").click();
  await clear("host");
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(() => partial("host")).toBe(true);
  await interrupt(page);
  await reconnect(page);
  await clear("host");
  console.log(
    "PASS upload cancelled and interrupted, no partial destination or temp",
  );
  await enter();
  const before = Date.now();
  await send.click();
  await check("host");
  const file = page.getByText(name, { exact: true });
  await file.click();
  await receive.click();
  await expect.poll(() => partial("viewer")).toBe(true);
  await interrupt(page);
  await reconnect(page);
  await clear("viewer");
  await enter();
  await file.click();
  await receive.click();
  await check("viewer");
  await check("host");
  assert.equal(digest(await fs.readFile(input)), checksum);
  console.log(
    "PASS interrupted download, clean retry and exact SHA256 round trip",
    data.length,
    Date.now() - before,
    "ms incl reconnect",
  );
}
