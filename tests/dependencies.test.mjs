import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { checkDependencies } from "../scripts/check-dependencies.mjs";

const require = createRequire(import.meta.url);

test("builder can pack and read a directory with the locked ASAR implementation", async (t) => {
  const asar = createRequire(require.resolve("app-builder-lib"))(
    "@electron/asar",
  );
  const root = mkdtempSync(join(tmpdir(), "passport-asar-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "app");
  const archive = join(root, "app.asar");
  mkdirSync(dir);
  writeFileSync(join(dir, "package.json"), '{"name":"test"}');
  await asar.createPackage(dir, archive);
  assert.equal(
    asar.extractFile(archive, "package.json").toString(),
    '{"name":"test"}',
  );
  asar.uncache(archive);
});

test(
  "Windows installer cleanup handles literal paths synchronously and asynchronously",
  { timeout: 10000 },
  async (t) => {
    const temp = createRequire(require.resolve("electron-winstaller"))(
      "temp",
    ).track();
    const dir = mkdtempSync(join(tmpdir(), "passport-cleanup-"));
    t.after(() => {
      temp.track(false);
      rmSync(dir, { recursive: true, force: true });
    });
    for (const sync of [false, true]) {
      const target = temp.mkdirSync({ dir, prefix: "[ab]" });
      const sibling = target.replace("[ab]", "a");
      mkdirSync(sibling);
      writeFileSync(join(target, "file.txt"), "test");
      if (sync) temp.cleanupSync();
      else await temp.cleanup();
      assert.equal(existsSync(target), false);
      assert.equal(existsSync(sibling), true);
    }
  },
);

test("Node loads ssh2 native crypto and Electron uses its built-in crypto", async () => {
  const ssh = require("ssh2/lib/protocol/crypto.js");
  await ssh.init;
  assert.equal(ssh.bindingAvailable, true);
  execFileSync(
    require("electron"),
    [
      "-e",
      `
    const ssh = require("ssh2/lib/protocol/crypto.js");
    if (!process.versions.electron || ssh.bindingAvailable) process.exitCode = 1;
    ssh.init.catch(() => { process.exitCode = 1; });
  `,
    ],
    { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
  );
});

test("build checks actual versions, nested dependencies and Electron after npm ci", (t) => {
  const root = mkdtempSync(join(tmpdir(), "passport-versions-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function put(file, value) {
    const dest = join(root, file);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(
      dest,
      typeof value === "string" ? value : JSON.stringify(value),
    );
  }
  const app = { devDependencies: { electron: "44.12.2" } };
  const pkg = { name: "electron", version: "44.12.2" };
  put("package.json", app);
  put("package-lock.json", {
    packages: {
      "": app,
      "node_modules/electron": pkg,
      "node_modules/electron/node_modules/@test/pkg": { version: "2.0.0" },
      "node_modules/darwin-only": { optional: true, version: "1" },
    },
  });
  put("node_modules/electron/package.json", pkg);
  const dep = "node_modules/electron/node_modules/@test/pkg/package.json";
  assert.throws(() => checkDependencies(root), /누락/);
  put(dep, { name: "@test/pkg", version: "2.0.0" });
  assert.throws(() => checkDependencies(root), /Electron 실행/);
  put("node_modules/electron/dist/version", "v44.12.2");
  assert.equal(checkDependencies(root), 2);
  put(dep, { name: "@test/pkg", version: "1.0.0" });
  assert.throws(() => checkDependencies(root), /1.0.0 → 2.0.0/);
  put("node_modules/extra/package.json", {});
  assert.throws(() => checkDependencies(root), /미등록/);
});
