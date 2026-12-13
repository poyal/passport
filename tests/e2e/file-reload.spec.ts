import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { electron } from "../../scripts/e2e-electron.mjs";
import { hostSchema } from "../../src/shared/model";
import { closeCleanly } from "../fixtures/electron-exit";
import { sshFixture } from "../fixtures/ssh-server";

test("reload closes an unfinished SFTP connection and allows a fresh connection", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "passport-file-reload-"),
  );
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  let blocked = false;
  const server = await sshFixture(root, undefined, {
    bracketedPaste: true,
    beforeRealpath: () => {
      blocked = true;
      return gate;
    },
  });
  try {
    const app = await electron.launch({
      executablePath: process.env.PASSPORT_E2E_EXECUTABLE,
      args: process.env.PASSPORT_E2E_EXECUTABLE ? [] : ["."],
      env: { ...process.env, PASSPORT_DATA_DIR: path.join(root, "profile") },
    });
    try {
      const page = await app.firstWindow();
      await page.locator(".home-view").waitFor();
      await app.evaluate(({ dialog }) => {
        dialog.showMessageBox = async () => ({
          response: 1,
          checkboxChecked: false,
        });
      });
      const host = hostSchema.parse({
        id: randomUUID(),
        name: "SFTP reload",
        address: "127.0.0.1",
        port: server.port,
        username: "tester",
      });
      await page.evaluate(async (host) => {
        const { document } = await window.passport.call("bootstrap", undefined);
        document.hosts = [host];
        await window.passport.call("save", document);
      }, host);
      const args = {
        hostId: host.id,
        secret: {
          type: "password" as const,
          password: "test-only-password",
          privateKey: "",
          passphrase: "",
        },
      };
      await page.evaluate((input) => {
        void window.passport.call("files.connect", input).catch(() => {});
      }, args);
      await expect.poll(() => blocked).toBe(true);
      expect(server.activeClients()).toBe(1);
      await page.reload();
      await page.locator(".home-view").waitFor();
      resume();
      await expect.poll(server.activeClients).toBe(0);
      const stale = await page.evaluate(() =>
        window.passport.call("files.connections", undefined),
      );
      expect(
        stale.filter((connection) => connection.hostId === host.id),
      ).toHaveLength(0);
      const fresh = await page.evaluate(
        (input) => window.passport.call("files.connect", input),
        args,
      );
      expect(fresh.hostId).toBe(host.id);
      await page.evaluate(
        (id) => window.passport.call("files.close", { id }),
        fresh.id,
      );
      await expect.poll(server.activeClients).toBe(0);
    } finally {
      resume();
      await closeCleanly(app);
    }
  } finally {
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
