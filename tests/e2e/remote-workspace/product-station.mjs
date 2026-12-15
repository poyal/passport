import { startStation } from "./station.mjs";
import { inlineCommands } from "./inline.mjs";
import { once } from "node:events";
import { spawn } from "node:child_process";
import readline from "node:readline";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { adminAuth } from "./admin-session.mjs";
import { expect } from "@playwright/test";
import { sshFixture } from "../../fixtures/ssh-server.ts";
import ssh2 from "ssh2";
import { createHash } from "node:crypto";

export const mixed = "Passport 한글 ABC 작업 ".repeat(15).slice(0, 228);
export const paste = Array.from(
  { length: 150 },
  (_, i) => i + 1 + "줄 · " + "한글과 English ".repeat(6),
).join("\n");
export const expected =
  "작성 중이거" +
  mixed +
  "\x1b[D\x7f수정\x1b[200~" +
  paste.replaceAll("\n", "\r") +
  "\x1b[201~\r\x03";
export async function product(presentation = "hidden") {
  return attach(await startStation(true, presentation));
}
function attach(station) {
  const { page, app, dir } = station;
  let server, done, viewer, lines, ssh;
  page.setDefaultTimeout(12500);
  const group = (kind, fields = {}) =>
    page.evaluate((msg) => window.remotePassport.request(msg), {
      kind,
      ...fields,
    });
  const local = (name, input) =>
    page.evaluate(
      ([name, input]) => window.passport.call(name, input),
      [name, input],
    );
  const button = (p, name) => p.getByRole("button", { name, exact: true });
  async function stop() {
    if (!server) return;
    server.stdin.end("quit\n");
    await done;
    server = undefined;
  }
  async function key() {
    for (;;) {
      const { value, done } = await lines.next();
      if (done) throw Error("Guide stopped");
      if (value.startsWith("passport1.")) return value;
    }
  }
  async function testAdmin() {
    server.stdin.write("ui\n");
    for (;;) {
      const { done, value } = await lines.next();
      if (done) throw Error("Test guide closed");
      if (!value.startsWith("관리 화면 ")) continue;
      const url = new URL(value.split(" ").at(-1));
      assert.equal(url.hostname, "127.0.0.1");
      return url;
    }
  }
  const commands = {
    ...inlineCommands(station, () => viewer),
    metrics: () =>
      app.evaluate(({ app, BrowserWindow, webContents }) => {
        const entries = app.getAppMetrics();
        return {
          windows: BrowserWindow.getAllWindows().length,
          contents: webContents.getAllWebContents().length,
          mainHeapMiB: Math.round(process.memoryUsage().heapUsed / 1048576),
          byTypeMiB: entries.map((p) => [
            p.type,
            Math.round(p.memory.workingSetSize / 1024),
          ]),
          count: entries.length,
          workingMiB: Math.round(
            entries.reduce((n, p) => n + p.memory.workingSetSize, 0) / 1024,
          ),
          cpu: +entries
            .reduce((n, p) => n + p.cpu.percentCPUUsage, 0)
            .toFixed(3),
        };
      }),
    async sshHost() {
      const folder = await fs.mkdtemp(path.join(dir, "ssh-"));
      ssh = await sshFixture(folder);
      const fingerprint =
        "SHA256:" +
        createHash("sha256")
          .update(ssh2.utils.parseKey(ssh.privateKey).getPublicSSH())
          .digest("base64")
          .replace(/=+$/, "");
      await app.evaluate(({ dialog }, fingerprint) => {
        const original = dialog.showMessageBox;
        dialog.showMessageBox = async (...args) => {
          const cfg = args.at(-1);
          if (cfg.title === "SSH 호스트 키 확인")
            return {
              response: cfg.detail.endsWith(fingerprint) ? 1 : 0,
              checkboxChecked: false,
            };
          return original(...args);
        };
      }, fingerprint);
      const b = await local("bootstrap"),
        authId = crypto.randomUUID();
      await local("auth.save", {
        id: authId,
        name: "ssh-test",
        username: "tester",
        secret: { type: "password", password: "test-only-password" },
      });
      b.document.hosts.push({
        id: crypto.randomUUID(),
        address: "127.0.0.1",
        port: ssh.port,
        name: "Lab SSH",
        username: "tester",
        authId,
      });
      await local("save", b.document);
    },
    async sshOpen() {
      await button(viewer, "호스트").click();
      await viewer
        .locator(".workspace-template-open")
        .filter({ hasText: "Lab SSH" })
        .click();
      await expect(viewer.locator(".remote-screen .xterm-rows")).toContainText(
        "테스트 서버에 연결되었습니다.",
        { timeout: 15000 },
      );
      await viewer.locator(".controlled").waitFor();
      await viewer.keyboard.insertText("SSH 한글");
      await expect(viewer.locator(".remote-screen .xterm-rows")).toContainText(
        "SSH 한글",
      );
      await button(viewer, "터미널 닫기").click();
      await button(
        viewer.getByRole("dialog", { name: "터미널 닫기" }),
        "확인",
      ).click();
      await expect(viewer.locator("aside .workspace-select")).toHaveCount(1);
    },
    async share() {
      const receiveDirectory = path.join(dir, "inbox");
      await fs.mkdir(receiveDirectory);
      await local("share.configure", {
        address: "127.0.0.1",
        enabled: true,
        discoverable: false,
        receiveDirectory,
      });
      return (await local("share.invite")).key;
    },
    pair: (key) => local("share.join", { key, alias: "Lab peer" }),
    async confirm() {
      await expect
        .poll(async () => (await local("share.state")).requests.length)
        .toBe(1);
      const { requests } = await local("share.state");
      await local("share.pair", {
        id: requests[0].id,
        accept: true,
        alias: "Lab peer",
      });
    },
    async note() {
      await expect
        .poll(async () => (await local("share.state")).peers.length)
        .toBe(1);
      const { peers } = await local("share.state");
      await local("share.send", { to: peers[0].id, text: "시험 요청" });
    },
    async checkNote() {
      const pending = async () =>
        (await local("share.state")).transfers.find(
          (t) => t.direction === "incoming" && t.state === "pending",
        );
      await expect.poll(pending, { timeout: 12000 }).toBeTruthy();
      await local("share.approve", { id: (await pending()).id, accept: true });
      await expect
        .poll(async () => (await local("share.state")).messages.length)
        .toBe(1);
      const { messages } = await local("share.state");
      assert.equal(
        (await local("share.message", { id: messages[0].id })).markdown,
        "시험 회신",
      );
    },
    async reply() {
      await button(viewer, "쪽지").click();
      await button(viewer, "승인").click();
      await button(viewer, "읽기").click();
      await expect(viewer.locator("article pre")).toHaveText("시험 요청");
      await viewer.getByLabel("받는 친구").selectOption({ label: "Lab peer" });
      await viewer.getByPlaceholder("쪽지를 입력하세요.").fill("시험 회신");
      await button(viewer, "쪽지 보내기").click();
    },
    async filesDir() {
      const folder = path.join(dir, "exchange");
      await fs.mkdir(folder);
      return folder;
    },
    async exchangeState() {
      const folder = path.join(dir, "exchange");
      const list = [];
      for (const name of await fs.readdir(folder)) {
        const info = await fs.lstat(path.join(folder, name)).catch((error) => {
          if (error.code !== "ENOENT") throw error;
        });
        if (info) list.push({ name, size: info.size });
      }
      return list;
    },
    async exchangeHash() {
      const source = path.join(dir, "exchange", "큰 파일 테스트.bin");
      assert((await fs.lstat(source)).isFile());
      return createHash("sha256")
        .update(await fs.readFile(source))
        .digest("hex");
    },
    async copy(folder) {
      const input = path.join(dir, "왕복.txt"),
        output = path.join(dir, "received.txt");
      const bytes = Buffer.from(mixed.repeat(2000));
      await fs.writeFile(input, bytes);
      await app.evaluate(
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
      await button(viewer, "파일").click();
      const pathField = viewer.getByLabel("오른쪽 경로");
      await pathField.fill(folder);
      await pathField.press("Enter");
      await button(viewer, "원격지 PC로 보내기").click();
      try {
        await viewer.getByText("왕복.txt", { exact: true }).click();
        await button(viewer, "이 기기로 가져오기").click();
        await expect
          .poll(
            async () =>
              fs
                .stat(output)
                .then((s) => s.size)
                .catch(() => 0),
            { timeout: 15000 },
          )
          .toBe(bytes.length);
        assert((await fs.readFile(output)).equals(bytes));
        return bytes.length;
      } catch (e) {
        console.error(
          "file status",
          await viewer.locator(".remote-alert").allTextContents(),
        );
        throw e;
      }
    },
    start: station.commands.start,
    info: station.commands.info,
    async guide({ address, port, externalStun = false }) {
      server = spawn(
        process.execPath,
        [
          path.join(path.dirname(fileURLToPath(import.meta.url)), "guide.cjs"),
          address,
          String(port),
          path.join(dir, "guide"),
        ],
        {
          stdio: ["pipe", "pipe", "inherit"],
          windowsHide: true,
          env: {
            ...process.env,
            PASSPORT_BIND: address,
            PASSPORT_STUN: externalStun
              ? "stun:stun.cloudflare.com:3478"
              : "self",
          },
        },
      );
      done = once(server, "close");
      lines = readline
        .createInterface({ input: server.stdout })
        [Symbol.asyncIterator]();
      return key();
    },
    async rotate() {
      server.stdin.write("rotate\n");
      return key();
    },
    stop,
    async createAccount(name) {
      const url = await testAdmin();
      const r = await fetch(url.origin + "/api/provision", {
        method: "POST",
        headers: {
          Origin: url.origin,
          Authorization: await adminAuth(url),
        },
      });
      assert.equal(r.status, 200);
      const { key } = await r.json();
      return commands.join({ name, text: key, accountName: "테스트 작업실" });
    },
    invite: () => group("guide.invite"),
    live: () => page.locator(".remote-launch.live").count(),
    async join({ name, text, accountName }) {
      await button(page, "원격 접속").click();
      if (accountName) {
        await button(page, "계정 만들기").click();
        await page.getByPlaceholder("예) 내 작업실").fill(accountName);
      }
      await page.getByPlaceholder("예) 집 Mac").fill(name);
      await page
        .getByPlaceholder(accountName ? "passport-create1.…" : "passport1.…")
        .fill(text);
      await button(
        page,
        accountName ? "계정 만들고 등록" : "그룹 가입",
      ).click();
      await expect
        .poll(
          async () =>
            !!(await group("state")).id ||
            !!(await page.locator(".remote-menu [role=alert]").count()),
          { timeout: 20000 },
        )
        .toBe(true);
      const error = await page
        .locator(".remote-menu [role=alert]")
        .textContent({ timeout: 150 })
        .catch(() => "");
      if (error) throw Error(error);
      await page.keyboard.press("Escape");
      if (await page.locator(".remote-menu").count())
        await page.locator(".remote-menu header button").click();
      return (await group("state")).id;
    },
    // Drop mDNS and public candidates after signaling in the test renderers.
    // A fallback to another working route would mask a LAN regression.
    async onlyLanCandidates() {
      const install = () => {
        const proto = RTCPeerConnection.prototype,
          original = proto.setRemoteDescription;
        proto.setRemoteDescription = function (desc) {
          if (!desc?.sdp) return original.call(this, desc);
          const sdp = desc.sdp
            .split("\n")
            .filter((line) => {
              if (!line.startsWith("a=candidate:")) return true;
              const cols = line.split(/\s+/);
              return (
                cols[7] === "srflx" &&
                /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(cols[4])
              );
            })
            .join("\n");
          return original.call(this, { type: desc.type, sdp });
        };
      };
      await page.evaluate(install);
      await page.context().addInitScript(install);
    },
    state: () => group("state"),
    approve: (id) => group("approve", { id }),
    remove: (id) => group("remove", { id }),
    reclaim: () => group("reclaim"),
    async denied(id) {
      try {
        await group("connect", { id });
        return false;
      } catch {
        return true;
      }
    },
    async open({ id, identity }) {
      const wait = app.waitForEvent("window", { timeout: 10000 });
      await group("connect", { id });
      viewer = await wait;
      viewer.setDefaultTimeout(13500);
      viewer.on("pageerror", (e) => console.error("viewer error", e.message));
      try {
        await viewer
          .locator(".remote-screen .xterm-rows")
          .first()
          .waitFor({ state: "attached", timeout: 22000 });
        await expect(
          viewer.locator(".remote-screen .xterm-rows").first(),
        ).toContainText(identity, { timeout: 8000 });
        await expect(
          viewer.locator(".remote-screen .xterm-rows").first(),
        ).toContainText("작성 중");
        assert.equal(
          await viewer.evaluate(() => typeof window.passport),
          "undefined",
        );
        assert.equal(
          await viewer.evaluate(() =>
            window.remotePassport.request({ kind: "state" }).then(
              () => false,
              () => true,
            ),
          ),
          true,
        );
        return await viewer
          .locator(".remote-view>header [role=status]")
          .textContent();
      } catch (e) {
        console.error(
          "viewer status",
          await viewer
            .locator(".remote-view>header,.remote-alert,.remote-empty")
            .allTextContents(),
          (await group("state")).connections.length,
        );
        throw e;
      }
    },
    async take() {
      await viewer.locator(".remote-pane.controlled").first().waitFor();
    },
    async checkHistory() {
      const rows = viewer.locator(".remote-screen .xterm-rows").first();
      const before = Date.now();
      await viewer
        .locator(".remote-screen .xterm-helper-textarea")
        .first()
        .focus();
      const cdp = await viewer.context().newCDPSession(viewer);
      try {
        await cdp.send("Input.imeSetComposition", {
          text: "ㅎ",
          selectionStart: 1,
          selectionEnd: 1,
        });
        await cdp.send("Input.insertText", { text: "한" });
      } finally {
        await cdp.detach();
      }
      await expect(rows).toContainText(
        "bytes=" + Buffer.byteLength("작성 중한"),
      );
      const echoMs = Date.now() - before;
      await button(viewer, "터미널 검색").click();
      const field = viewer.getByLabel("터미널 출력 검색");
      await field.fill("ORBIT-HISTORY-0000");
      await expect(rows).toContainText("ORBIT-HISTORY-0000", {
        timeout: 25000,
      });
      await expect(field).toBeFocused();
      await field.fill("ORBIT-HISTORY-9899");
      await expect(rows).toContainText("ORBIT-HISTORY-9899");
      await button(viewer, "검색 닫기").click();
      return { echoMs, historyMs: Date.now() - before };
    },
    async resume() {
      await button(viewer, "입력 재개").first().click();
      await viewer.locator(".remote-pane.controlled").first().waitFor();
    },
    async conflict() {
      await expect(button(viewer, "입력 재개").first()).toHaveAttribute(
        "aria-description",
        /다른 기기/,
      );
    },
    async input(
      previousBytes = Buffer.byteLength("작성 중"),
      echoTimeout = 9000,
    ) {
      const cdp = await viewer.context().newCDPSession(viewer);
      const started = Date.now();
      try {
        for (const [composition, text] of [
          ["ㅇ", "이"],
          ["ㄱ", "거"],
        ]) {
          await cdp.send("Input.imeSetComposition", {
            text: composition,
            selectionStart: 1,
            selectionEnd: 1,
          });
          await cdp.send("Input.insertText", { text });
        }
        for (const c of mixed) await viewer.keyboard.insertText(c);
        await viewer.keyboard.press("ArrowLeft");
        await viewer.keyboard.press("Backspace");
        await viewer.keyboard.insertText("수정");
        const pasteStart = Date.now();
        await viewer
          .locator(".xterm-helper-textarea")
          .first()
          .evaluate((el, text) => {
            const clipboardData = new DataTransfer();
            clipboardData.setData("text/plain", text);
            el.dispatchEvent(
              new ClipboardEvent("paste", {
                clipboardData,
                bubbles: true,
                cancelable: true,
              }),
            );
          }, paste);
        const target =
          previousBytes +
          Buffer.byteLength(expected) -
          Buffer.byteLength("작성 중") -
          2;
        await expect(
          viewer.locator(".remote-screen .xterm-rows").first(),
        ).toContainText("bytes=" + target, {
          timeout: echoTimeout,
        });
        const visible = Date.now();
        await viewer.keyboard.press("Enter");
        await viewer.keyboard.press("Control+c");
        return {
          beforePasteMs: pasteStart - started,
          echoMs: visible - pasteStart,
        };
      } finally {
        await cdp.detach();
      }
    },
    async submit() {
      await viewer.keyboard.press("Enter");
    },
    async released() {
      await button(viewer, "입력 재개").first().waitFor();
    },
    async closeView() {
      await viewer.evaluate(() => window.close());
      await expect.poll(() => viewer.isClosed()).toBe(true);
    },
    async closeWithButton() {
      await button(viewer, "원격 창 닫기").click();
      await expect.poll(() => viewer.isClosed()).toBe(true);
    },
    async split() {
      await button(viewer, "터미널 분할").click();
      await button(viewer, "좌우 분할").click();
      await button(viewer, "로컬 터미널 열기").click();
      await expect(viewer.locator(".remote-pane.controlled")).toHaveCount(2, {
        timeout: 14000,
      });
      await button(viewer, "터미널 닫기").last().click();
      await button(
        viewer.getByRole("dialog", { name: "터미널 닫기" }),
        "확인",
      ).click();
      await expect(viewer.locator(".remote-pane")).toHaveCount(1);
    },
    async template() {
      const b = await local("bootstrap"),
        tab = b.document.workspaces[0];
      b.document.workspaceTemplates = [
        {
          name: "Lab tab",
          id: crypto.randomUUID(),
          workspaces: [tab],
          activeWorkspaceId: tab.id,
          activePaneId: tab.root.id,
        },
      ];
      await local("save", b.document);
    },
    async restore() {
      await button(viewer, "템플릿").click();
      await viewer
        .locator(".workspace-template-open")
        .filter({ hasText: "Lab tab" })
        .click();
      await expect(viewer.locator("aside .workspace-select")).toHaveCount(2);
      // The new tab reaches the sidebar before the host finishes connecting it.
      // Wait for selection so the old terminal cannot satisfy the ready check.
      await expect(
        viewer.locator("aside .workspace-select").last(),
      ).toHaveAttribute("aria-current", "page", { timeout: 15000 });
      await expect(viewer.locator(".remote-pane.controlled")).toBeVisible();
      await button(viewer, "터미널 닫기").click();
      await button(
        viewer.getByRole("dialog", { name: "터미널 닫기" }),
        "확인",
      ).click();
      await expect(viewer.locator("aside .workspace-select")).toHaveCount(1);
    },
    async windows() {
      await page.evaluate(() => window.passport.call("window.create"));
    },
    async count(n) {
      await expect(viewer.locator(".remote-window")).toHaveCount(n, {
        timeout: 9000,
      });
    },
    async popout(identity) {
      const next = app.waitForEvent("window");
      await viewer
        .locator(".workspace-tab.active .workspace-select")
        .click({ button: "right" });
      await viewer.getByRole("menuitem", { name: "별도 창" }).click();
      const other = await next;
      await expect(other.locator(".remote-screen .xterm-rows")).toContainText(
        identity,
        { timeout: 20000 },
      );
      await other.evaluate(() => window.close());
      await expect.poll(() => other.isClosed()).toBe(true);
    },
    async move(identity) {
      for (const index of [1, 0]) {
        await viewer
          .locator(".workspace-tab.active .workspace-select")
          .click({ button: "right" });
        await viewer.getByRole("menuitem", { name: "탭 이동" }).click();
        await viewer.getByLabel("옮길 창").selectOption({ index: 0 });
        await button(viewer, "이동").click();
        await expect(
          viewer.locator(".remote-window").nth(index),
        ).toHaveAttribute("aria-pressed", "true", { timeout: 9000 });
        await expect(
          viewer.locator(".remote-screen .xterm-rows"),
        ).toContainText(identity, { timeout: 9000 });
      }
    },
    async revoked() {
      await expect.poll(() => viewer.isClosed()).toBe(true);
    },
    async inspectFiles() {
      await button(viewer, "파일").click();
      await expect(button(viewer, "원격지 PC로 보내기")).toBeEnabled();
      await button(viewer, "쪽지").click();
      await expect(viewer.getByText("받은 쪽지가 없습니다.")).toBeVisible();
    },
    async visible() {
      return await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some((w) => w.isVisible()),
      );
    },
  };
  return {
    commands,
    station,
    testAdmin,
    async restartViewer() {
      if (server || ssh) throw Error("Only restart a viewer");
      return attach(await station.restartAfterCrash());
    },
    sshInput: () => ssh?.input.join(""),
    close: async () => {
      try {
        await stop();
        await ssh?.close();
      } finally {
        await station.close();
      }
    },
  };
}
if (process.argv[2] === "--product-host") {
  const station = await product();
  const reader = readline.createInterface({ input: process.stdin });
  try {
    for await (const line of reader) {
      try {
        const { name, value } = JSON.parse(line);
        if (!Object.hasOwn(station.commands, name)) throw Error();
        const result = await station.commands[name](value);
        process.stdout.write(
          JSON.stringify({ ok: true, result: result ?? null }) + "\n",
        );
      } catch (e) {
        process.stdout.write(
          JSON.stringify({ ok: false, error: String(e) }) + "\n",
        );
      }
    }
  } finally {
    await station.close();
  }
}
