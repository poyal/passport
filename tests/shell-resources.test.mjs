import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import pin from "../resources/terminal/shell-manifest.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };

const script = "zsh-autosuggestions.zsh";

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(tmpdir(), "passport-shell-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const terminal = path.join(root, "resources/terminal");
  const dir = path.join(terminal, "autosuggestions/vendor/zsh");
  const module = path.join(root, "scripts/prepare-shell.mjs");
  await fs.mkdir(path.dirname(module));
  await fs.mkdir(terminal, { recursive: true });
  await fs.copyFile(
    new URL("../scripts/prepare-shell.mjs", import.meta.url),
    module,
  );
  const data = { [script]: "# test plugin\n", LICENSE: "fixture license\n" };
  const sha256 = Object.fromEntries(
    Object.entries(data).map(([file, content]) => [
      file,
      createHash("sha256").update(content).digest("hex"),
    ]),
  );
  await fs.writeFile(
    path.join(terminal, "shell-manifest.json"),
    JSON.stringify({ ...pin, sha256 }),
  );
  const offline = process.env.npm_config_offline;
  t.after(() => {
    if (offline === undefined) delete process.env.npm_config_offline;
    else process.env.npm_config_offline = offline;
  });
  delete process.env.npm_config_offline;
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const file = path.basename(url.pathname);
    requests.push(file);
    assert.equal(url.href, pin.source + file);
    assert.equal(options.redirect, "error");
    return new Response(data[file]);
  });
  return {
    ...(await import(pathToFileURL(module))),
    terminal,
    dir,
    data,
    requests,
  };
}

test("only Mac resources include the two pinned vendor files", () => {
  const filter = (target) =>
    pkg.build[target].extraResources.find(
      (r) => r.to === "terminal/autosuggestions",
    ).filter;
  assert.deepEqual(Object.keys(pin.sha256).sort(), ["LICENSE", script]);
  for (const hash of Object.values(pin.sha256))
    assert.match(hash, /^[a-f0-9]{64}$/);
  assert.deepEqual(filter("mac").sort(), [
    "enable.zsh",
    "vendor/zsh/LICENSE",
    "vendor/zsh/" + script,
  ]);
  assert.deepEqual(filter("win"), ["enable.bash", "powershell/**/*"]);
});

test("Windows skips zsh and Mac verifies offline reuse and repairs only a changed file", async (t) => {
  const { prepareShell, verifyShell, requests, terminal, dir } =
    await fixture(t);
  await prepareShell("win32");
  assert.deepEqual(requests, []);
  await prepareShell("darwin");
  assert.deepEqual(requests, [script, "LICENSE"]);
  await verifyShell(terminal);
  process.env.npm_config_offline = "true";
  await prepareShell("darwin");
  await fs.writeFile(path.join(dir, script), "tampered");
  await assert.rejects(verifyShell(terminal), /SHA-256/);
  await assert.rejects(prepareShell("darwin"), /Offline/);
  assert.equal(requests.length, 2);
  delete process.env.npm_config_offline;
  await prepareShell("darwin");
  assert.deepEqual(requests, [script, "LICENSE", script]);
  await verifyShell(terminal);
});

test("refuses a wrong license digest without replacing the existing plugin", async (t) => {
  const { prepareShell, data, dir } = await fixture(t);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, script), "previous");
  data.LICENSE = "changed";
  await assert.rejects(prepareShell("darwin"), /LICENSE SHA-256 mismatch/);
  assert.equal(await fs.readFile(path.join(dir, script), "utf8"), "previous");
  assert.deepEqual(await fs.readdir(dir), [script]);
});
