import {
  windowsBackfills,
  windowsBackfillSource,
  assertBackfillSource,
} from "../scripts/windows-backfill.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { preflightUpdate } from "../scripts/update-package.mjs";
import { checkPublicationAccess } from "../scripts/release-preflight.mjs";
import { reviewFiles } from "../scripts/release-reviews.mjs";

test("release cleanup keeps untracked, linked, replaced and edited review files", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "passport-review-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "project");
  await fs.mkdir(root);
  const names = ["one", "two", "three", "four", "five"].map(
    (n) => "Passport-" + n + ".html",
  );
  const files = names.map((n) => path.join(dir, n));
  for (const file of files) await fs.writeFile(file, "review");
  await assert.rejects(reviewFiles(root, "track", ["../Passport-one.html"]));
  await reviewFiles(root, "track", names.slice(0, 4));
  await fs.writeFile(files[1], "keep");
  await fs.rename(files[2], path.join(dir, "saved"));
  await fs.writeFile(files[2], "review");
  await fs.link(files[3], path.join(dir, "linked"));
  assert.deepEqual((await reviewFiles(root, "clean")).removed, [names[0]]);
  assert.deepEqual(
    (await reviewFiles(root, "list")).remaining.sort(),
    names.slice(1).sort(),
  );
  assert.deepEqual((await reviewFiles(root, "clean")).removed, []);
});
import {
  appId,
  builderConfigArgs,
  assertSigningEvidence,
  checkIdentity,
  developerRequirement,
  macSigning,
  macSigningChecks,
  notarizeDmg,
  signingMode,
  verifyDeveloperId,
} from "../scripts/mac-signing.mjs";
import {
  assertInteractiveChecks,
  repository,
  schemaVersion,
  requiredChecks,
  sourceState,
  sha256,
  hashFile,
  installerName,
  validateReceipt,
  parseArguments,
  withReleaseLock,
  initialWindowsRelease,
  windows135Release,
  windowsIconReplacement,
  targets,
} from "../scripts/release-core.mjs";
import {
  publicationPlan,
  publishVerified,
  replaceVerifiedInstaller,
  tagCommit,
  githubClient,
} from "../scripts/release-publish.mjs";
import { runCommand } from "../scripts/release-process.mjs";
import { verifyEncryption } from "../scripts/prepare-mac-keychain.mjs";
import { verifyUpdateCompletion } from "./fixtures/update-completion.mjs";
import {
  claimMacKeychainBatch,
  preparedMacInstaller,
} from "../scripts/mac-keychain-batch.mjs";
import { patchPtyInput } from "../scripts/patch-pty-input.mjs";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import vm from "node:vm";
import { singleFlightVips } from "../scripts/build-icons.mjs";
import { closeCleanly } from "./fixtures/electron-exit.ts";
import { e2eMode } from "../scripts/e2e-mode.mjs";
import {
  ptyAuditRoots,
  newPtyProcesses,
} from "../scripts/windows-pty-audit.mjs";
import {
  guiChecksFor,
  guiPartition,
  loadGuiPolicy,
  requestedGuiFeatures,
  validateGuiReport,
} from "../scripts/release-gui-policy.mjs";

// Synthetic reporter output for gate and publication tests; no Electron launch.
test("concurrent ICO sizes share one pending WASM initialization and reject changed vendor code", async () => {
  let started = 0,
    complete;
  const context = {
    VipsFactory: () => {
      started++;
      return new Promise((resolve) => {
        complete = resolve;
      });
    },
  };
  vm.runInNewContext(
    singleFlightVips(`var vipsInstance = null;
async function getVips() {
  if (vipsInstance) return vipsInstance;
  vipsInstance = await VipsFactory({});
  return vipsInstance;
}`),
    context,
  );
  const sizes = Array.from({ length: 7 }, () => context.getVips());
  assert.equal(started, 1);
  const instance = { ready: true };
  complete(instance);
  assert.ok((await Promise.all(sizes)).every((result) => result === instance));
  assert.throws(
    () => singleFlightVips("unreviewed upstream tool"),
    /Review icon tool/,
  );
});
test("installed update waits for the helper and requires its final commit", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "passport-journal-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lock = path.join(dir, "lock");
  const journal = path.join(dir, "journal.jsonl");
  await fs.writeFile(lock, "123");
  await fs.writeFile(journal, '{"state":"installed"}\n');
  await assert.rejects(verifyUpdateCompletion(dir, 0), /release its lock/);
  const pending = verifyUpdateCompletion(dir);
  await fs.appendFile(journal, '{"state":"complete"}\n');
  await fs.unlink(lock);
  await pending;
  await fs.writeFile(path.join(dir, "error.txt"), "backup cleanup failed");
  await assert.rejects(verifyUpdateCompletion(dir));
  await fs.unlink(path.join(dir, "error.txt"));
  await fs.appendFile(journal, '{"state":"rolled-back"}\n');
  await assert.rejects(verifyUpdateCompletion(dir), /did not commit/);
});
test("Mac Keychain preparation requires encryption availability and a valid round trip", () => {
  assert.throws(
    () =>
      verifyEncryption({
        app: { commandLine: { hasSwitch: () => true } },
      }),
    /mock Keychain/,
  );
  assert.throws(
    () =>
      verifyEncryption({
        safeStorage: {
          isEncryptionAvailable: () => false,
          encryptString: () => {
            throw new Error("must not encrypt when unavailable");
          },
        },
      }),
    /encryption is unavailable/,
  );
  assert.throws(
    () =>
      verifyEncryption({
        safeStorage: {
          isEncryptionAvailable: () => true,
          encryptString: () => Buffer.from("encrypted"),
          decryptString: () => "wrong value",
        },
      }),
    /round trip failed/,
  );
  let ciphertext;
  assert.equal(
    verifyEncryption({
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (value) => {
          ciphertext = Buffer.from(value);
          return ciphertext;
        },
        decryptString: (value) => {
          assert.equal(value, ciphertext);
          return value.toString();
        },
      },
    }),
    true,
  );
});

test("release and package configuration allow only the two supported targets", async () => {
  assert.deepEqual(Object.keys(targets).sort(), ["mac-arm64", "win-x64"]);
  const pkg = JSON.parse(
    await fs.readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.deepEqual(pkg.build.win.target, [{ target: "nsis", arch: ["x64"] }]);
  const bash = pkg.build.win.extraResources.find(
    (entry) => entry.to === "terminal/runtime/${arch}",
  );
  for (const file of ["hosts", "networks", "protocols", "services"])
    assert.ok(bash.filter.includes(`!etc/${file}`));
  const runtime = JSON.parse(
    await fs.readFile(
      new URL("../resources/terminal/runtime-manifest.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(Object.keys(runtime.assets), ["x64"]);
  const { default: checkResources } =
    await import("../scripts/check-resources.cjs");
  const { Arch } = await import("builder-util");
  await assert.rejects(
    checkResources({ electronPlatformName: "win32", arch: Arch.ia32 }),
    /Unsupported package target/,
  );
});

test("PTY input patch is repeatable and rejects unknown versions or modified completion code", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "passport-pty-patch-"));
  try {
    await fs.mkdir(path.join(root, "lib"));
    await fs.writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ version: "1.1.0" }),
    );
    for (const name of ["unixTerminal.js", "windowsTerminal.js"])
      await fs.copyFile(
        path.join("node_modules/node-pty/lib", name),
        path.join(root, "lib", name),
      );
    await patchPtyInput(root);
    const before = await fs.readFile(
      path.join(root, "lib/unixTerminal.js"),
      "utf8",
    );
    await patchPtyInput(root);
    assert.equal(
      await fs.readFile(path.join(root, "lib/unixTerminal.js"), "utf8"),
      before,
    );
    await fs.writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ version: "2.0.0" }),
    );
    await assert.rejects(patchPtyInput(root), /Review the node-pty/);
    await fs.writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ version: "1.1.0" }),
    );
    await fs.writeFile(
      path.join(root, "lib/unixTerminal.js"),
      before.replace(
        "this._writeStream.write(data, callback)",
        "this._writeStream.write(data, changedCallback)",
      ),
    );
    await assert.rejects(patchPtyInput(root), /Review PTY input patch/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Windows PTY audit scopes paths and distinguishes reused process IDs", () => {
  const roots = ptyAuditRoots("C:\\repo");
  const old = {
    ProcessId: 7,
    CreationDate: "old",
    ExecutablePath:
      "C:\\repo\\node_modules\\node-pty\\build\\Release\\conpty\\OpenConsole.exe",
  };
  const reused = { ...old, CreationDate: "new" };
  const bash = {
    ProcessId: 8,
    CreationDate: "new",
    ExecutablePath:
      "C:\\repo\\resources\\terminal\\runtime\\x64\\bin\\..\\usr\\bin\\bash.exe",
  };
  const external = {
    ...reused,
    ProcessId: 9,
    ExecutablePath: "C:\\WindowsApps\\OpenConsole.exe",
  };
  const sibling = {
    ...reused,
    ProcessId: 10,
    ExecutablePath: "C:\\repo\\node_modules\\node-pty-other\\OpenConsole.exe",
  };
  assert.deepEqual(
    newPtyProcesses([old, reused, bash, external, sibling], roots, [old]),
    [reused, bash],
  );
  assert.deepEqual(ptyAuditRoots("C:\\repo", "D:\\candidate\\Passport.exe"), [
    "d:\\candidate\\resources\\app.asar.unpacked\\node_modules\\node-pty\\",
    "d:\\candidate\\resources\\terminal\\runtime\\",
  ]);
});

function guiReport(
  platform = "darwin",
  mode = "hidden",
  optional = [],
  policy = loadGuiPolicy(),
) {
  const entries = policy.policy.tests.filter(
    (entry) => (entry.mode || "hidden") === mode,
  );
  const specs = entries.map((entry) => {
    const skipped =
      !(entry.platforms || ["darwin", "win32"]).includes(platform) ||
      (entry.optional && !optional.includes(entry.optional));
    return {
      file: entry.file,
      title: entry.title,
      tests: [
        {
          expectedStatus: skipped ? "skipped" : "passed",
          status: skipped ? "skipped" : "expected",
          results: [
            { status: skipped ? "skipped" : "passed", retry: 0, errors: [] },
          ],
        },
      ],
    };
  });
  const skipped = specs.filter(
    (spec) => spec.tests[0].status === "skipped",
  ).length;
  return {
    errors: [],
    suites: [{ specs }],
    stats: {
      expected: specs.length - skipped,
      skipped,
      unexpected: 0,
      flaky: 0,
    },
  };
}

function skipSpec(report, spec) {
  spec.tests[0].expectedStatus = "skipped";
  spec.tests[0].status = "skipped";
  spec.tests[0].results[0].status = "skipped";
  report.stats.expected--;
  report.stats.skipped++;
}

async function fixture(t, target = "mac-arm64") {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "passport-release-test-"),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "tests/e2e"), { recursive: true });
  await fs.writeFile(
    path.join(root, "tests/e2e/release-policy.json"),
    JSON.stringify(loadGuiPolicy().policy),
  );
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({ version: "2.0.0" }),
  );
  await fs.writeFile(path.join(root, ".gitignore"), "release/\n");
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init");
  git("add", ".");
  git(
    "-c",
    "user.name=Release Test",
    "-c",
    "user.email=release-test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-m",
    "Fixture",
  );
  const artifactPath = `release/builds/test/${installerName("2.0.0", target)}`;
  await fs.mkdir(path.dirname(path.join(root, artifactPath)), {
    recursive: true,
  });
  const bytes = Buffer.from(`verified installer ${target}`);
  await fs.writeFile(path.join(root, artifactPath), bytes);
  const evidence = [];
  for (const name of requiredChecks) {
    const filename = `release/checks/test/${name}.log`;
    await fs.mkdir(path.dirname(path.join(root, filename)), {
      recursive: true,
    });
    await fs.writeFile(path.join(root, filename), `${name} passed\n`);
    evidence.push({
      path: filename,
      sha256: await hashFile(path.join(root, filename)),
    });
  }
  const platform = target.startsWith("mac") ? "darwin" : "win32";
  const checks = requiredChecks.map((name) => ({ name, status: "passed" }));
  for (const [name, mode] of Object.entries(guiChecksFor(platform))) {
    if (!checks.some((c) => c.name === name))
      checks.push({ name, status: "passed" });
    const { policy } = guiPartition(loadGuiPolicy(), platform, name);
    const report = guiReport(platform, mode, [], policy);
    const filename = `release/checks/test/${name}.json`;
    await fs.writeFile(path.join(root, filename), JSON.stringify(report));
    evidence.push({
      path: filename,
      sha256: await hashFile(path.join(root, filename)),
    });
    Object.assign(
      checks.find((check) => check.name === name),
      {
        mode,
        report: filename,
        tests: report.stats,
        coverage: validateGuiReport(report, { platform, mode }, policy),
      },
    );
  }
  const receipt = {
    schemaVersion,
    repository,
    version: "2.0.0",
    target,
    source: await sourceState(root),
    status: "verified",
    preview: false,
    guiOptionalFeatures: [],
    environment: {
      platform,
      arch: target.endsWith("arm64") ? "arm64" : "x64",
    },
    checks,
    evidence,
    artifact: {
      name: path.basename(artifactPath),
      path: artifactPath,
      bytes: bytes.length,
      sha256: sha256(bytes),
    },
  };
  if (platform === "darwin") {
    receipt.macSigning = {
      mode: signingMode(process.env),
      appId,
      teamId: "TEAM123456",
      installerSha256: receipt.artifact.sha256,
    };
    for (const check of macSigningChecks) {
      const file = `release/checks/test/${check}.log`;
      await fs.writeFile(path.join(root, file), check);
      evidence.push({ path: file, sha256: sha256(check) });
    }
  }
  return { root, receipt, bytes, git };
}

test("formal Mac signing needs a local Developer ID and notary profile, with no silent fallback", () => {
  const env = {
    CSC_NAME: "Developer ID Application: Passport Test (TEAM123456)",
    APPLE_KEYCHAIN_PROFILE: "test-only",
  };
  assert.throws(() => macSigning({}), /CSC_NAME/);
  assert.throws(() => macSigning({ ...env, CSC_NAME: "-" }), /Developer ID/);
  assert.throws(
    () => macSigning({ ...env, APPLE_KEYCHAIN_PROFILE: "" }),
    /profile/,
  );
  assert.throws(
    () => macSigning({ ...env, APPLE_TEAM_ID: "OTHER12345" }),
    /team/,
  );
  assert.throws(
    () => macSigning({ ...env, APPLE_ID: "other" }),
    /Unset APPLE_ID/,
  );
  assert.throws(() => macSigning({ ...env, PASSPORT_MAC_SIGNING: "unknown" }));
  assert.deepEqual(macSigning(env, true), { mode: "ad-hoc" });
  assert.deepEqual(macSigning({ PASSPORT_MAC_SIGNING: "ad-hoc" }), {
    mode: "ad-hoc",
  });
  assert.deepEqual(macSigning(env), {
    mode: "developer-id",
    teamId: "TEAM123456",
  });
  const line = `1) 123 "${env.CSC_NAME}"`;
  checkIdentity(line, env.CSC_NAME);
  assert.throws(() => checkIdentity("", env.CSC_NAME));
  assert.throws(() => checkIdentity(line + "\n" + line, env.CSC_NAME));
  assert.deepEqual(builderConfigArgs(true, "fixture"), [
    "--config",
    "electron-builder.mac-signed.cjs",
  ]);
  const config = JSON.parse(
    execFileSync(
      process.execPath,
      ["-p", "JSON.stringify(require('./electron-builder.mac-signed.cjs'))"],
      {
        env: {
          ...env,
          PASSPORT_MAC_RELEASE_OUTPUT: "fixture",
          SystemRoot: process.env.SystemRoot,
        },
        encoding: "utf8",
      },
    ),
  );
  assert.equal(config.forceCodeSigning, true);
  assert.equal(config.electronDist, "node_modules/electron/dist");
  assert.equal(config.directories.output, "fixture");
  assert.equal(config.appId, appId);
  assert.equal(config.mac.identity, "Passport Test (TEAM123456)");
  assert.equal(config.mac.notarize, true);
  assert.equal(config.mac.hardenedRuntime, true);
  assert.equal(config.dmg.sign, true);
});

test("notarization precedes hashing, verifies both tickets and rejects other signing teams", async (t) => {
  const calls = [];
  const run = async (label, tool, args) => calls.push({ label, tool, args });
  const { receipt } = await fixture(t);
  receipt.macSigning.mode = "developer-id";
  await notarizeDmg(run, "candidate.dmg", "fixture-profile");
  await verifyDeveloperId(
    run,
    receipt.macSigning,
    "candidate.dmg",
    "Passport.app",
  );
  assert.deepEqual(
    calls.map((c) => c.label),
    ["dmg-notary", "dmg-staple", ...macSigningChecks],
  );
  assert.ok(calls[0].args.includes("--wait"));
  assert.match(
    calls.find((c) => c.label === "app-signature").args.join(" "),
    /io\.passport\.desktop.*TEAM123456/,
  );
  assert.throws(() => developerRequirement("invalid"));
  assertSigningEvidence(receipt, "developer-id");
  assert.throws(() => assertSigningEvidence(receipt, "ad-hoc"), /mode/);
  const changed = structuredClone(receipt);
  changed.artifact.sha256 = "0".repeat(64);
  assert.throws(
    () => assertSigningEvidence(changed, "developer-id"),
    /different DMG/,
  );
  receipt.evidence = receipt.evidence.filter(
    (e) => !e.path.endsWith("app-ticket.log"),
  );
  assert.throws(
    () => assertSigningEvidence(receipt, "developer-id"),
    /app-ticket/,
  );
  let submitted = 0;
  await assert.rejects(
    notarizeDmg(
      async () => {
        submitted++;
        throw new Error("rejected");
      },
      "candidate.dmg",
      "test",
    ),
  );
  assert.equal(submitted, 1);
});

test("Mac early and remaining discovery cover the entire hidden inventory without overlap", () => {
  const all = loadGuiPolicy();
  const early = guiPartition(all, "darwin", "packaged-keychain");
  const rest = guiPartition(all, "darwin", "packaged-gui");
  for (const entry of all.policy.tests.filter(
    (e) => (e.mode ?? "hidden") === "hidden",
  )) {
    const title = `${entry.file} ${entry.title}`;
    assert.equal(new RegExp(early.args[1]).test(title), !!entry.macKeychain);
    assert.equal(new RegExp(rest.args[1]).test(title), !entry.macKeychain);
    assert.notEqual(
      early.policy.policy.tests.includes(entry),
      rest.policy.policy.tests.includes(entry),
    );
  }
  const earlyIds = early.policy.policy.tests.map((e) => e.id);
  assert.ok(earlyIds.includes("session-resume.restart-after-enable"));
  assert.ok(earlyIds.includes("session-resume.native-agents"));
  assert.ok(earlyIds.some((id) => id.startsWith("docker-ssh.")));
  assert.deepEqual(guiPartition(all, "win32", "source-gui").args, []);
  assert.deepEqual(guiPartition(all, "darwin", "source-desktop").args, []);
});

test("release handoff waits for every interactive check including installed update when configured", async (t) => {
  for (const target of ["mac-arm64", "win-x64"]) {
    const { receipt } = await fixture(t, target);
    assertInteractiveChecks(receipt, false);
    assert.throws(
      () => assertInteractiveChecks(receipt, true),
      /installed-update/,
    );
    receipt.checks.push({ name: "installed-update", status: "passed" });
    assertInteractiveChecks(receipt, true);
    for (const step of receipt.checks.filter((c) =>
      /desktop|keychain|smoke|installed-update/.test(c.name),
    )) {
      step.status = "running";
      assert.throws(() => assertInteractiveChecks(receipt, true), /incomplete/);
      step.status = "passed";
    }
  }
});

test("publication preflight checks permissions and only dry-runs Git", async () => {
  const origin = "git@github.com:poyal/passport.git";
  const calls = [];
  const run = (...args) => calls.push(args);
  const access = (push) => async (url, options) => {
    assert.equal(url, "https://api.github.com/repos/poyal/passport");
    assert.equal(options.redirect, "error");
    return { ok: true, json: async () => ({ permissions: { push } }) };
  };
  await assert.rejects(
    checkPublicationAccess("", origin, "2.0.0", access(true), run),
  );
  await assert.rejects(
    checkPublicationAccess("test", origin, "2.0.0", access(false), run),
  );
  await assert.rejects(
    checkPublicationAccess(
      "test",
      origin + ".other",
      "2.0.0",
      access(true),
      run,
    ),
  );
  assert.equal(calls.length, 0);
  await checkPublicationAccess("test", origin, "2.0.0", access(true), run);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), [
    "git",
    ["push", "--dry-run", "--no-verify", "origin", "HEAD:refs/tags/v2.0.0"],
  ]);
});

test("update preflight rejects partial credentials and mismatched keys before any builds", async (t) => {
  assert.equal(await preflightUpdate({}), false);
  const { root } = await fixture(t);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const env = {
    PASSPORT_UPDATE_PRIVATE_KEY_FILE: path.join(root, "fixture.pem"),
  };
  await assert.rejects(preflightUpdate(env), /together/);
  await fs.writeFile(
    env.PASSPORT_UPDATE_PRIVATE_KEY_FILE,
    privateKey.export({ type: "pkcs8", format: "pem" }),
    { mode: 0o600 },
  );
  env.PASSPORT_UPDATE_PUBLIC_KEY = publicKey.export({
    type: "spki",
    format: "pem",
  });
  env.PASSPORT_UPDATE_PREVIOUS_APP = root;
  await assert.rejects(preflightUpdate(env), /ENOENT/);
  const exe = path.join(
    root,
    process.platform === "darwin" ? "Contents/MacOS/Passport" : "Passport.exe",
  );
  await fs.mkdir(path.dirname(exe), { recursive: true });
  await fs.writeFile(exe, "");
  assert.equal(await preflightUpdate(env), true);
  env.PASSPORT_UPDATE_PUBLIC_KEY = generateKeyPairSync(
    "ed25519",
  ).publicKey.export({ type: "spki", format: "pem" });
  await assert.rejects(preflightUpdate(env), /differs/);
});

test("concurrent Mac batches and a rebuilt candidate get one launch opportunity for the version", async (t) => {
  const { root, receipt } = await fixture(t);
  const claim = (id) =>
    claimMacKeychainBatch(root, receipt.version, receipt.source.commit, id);
  const results = await Promise.allSettled([claim("first"), claim("second")]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.match(
    results.find((r) => r.status === "rejected").reason.message,
    /already started/,
  );
  await assert.rejects(
    claimMacKeychainBatch(root, receipt.version, "another-commit", "rebuild"),
    /already started/,
  );
});

test("the final Mac batch reuses only the prepared clean source and exact DMG", async (t) => {
  const { root, receipt } = await fixture(t);
  const file = "release/checks/test/verification.json";
  const save = () =>
    fs.writeFile(path.join(root, file), JSON.stringify(receipt));
  receipt.status = "awaiting-mac-keychain-batch";
  receipt.desktopChecks = true;
  await save();
  const load = (source = receipt.source) =>
    preparedMacInstaller(
      root,
      file,
      receipt.version,
      source,
      receipt.macSigning,
    );
  assert.equal((await load()).sha256, receipt.artifact.sha256);
  await assert.rejects(
    preparedMacInstaller(root, file, receipt.version, receipt.source, {
      ...receipt.macSigning,
      teamId: "TEAM654321",
    }),
    /team changed/,
  );
  await assert.rejects(
    validateReceipt(root, receipt, receipt.source),
    /completed/,
  );
  await assert.rejects(
    load({ ...receipt.source, commit: "different" }),
    /commit changed/,
  );
  receipt.preview = true;
  await save();
  await assert.rejects(load());
  receipt.preview = false;
  await save();
  await fs.writeFile(
    path.join(root, receipt.artifact.path),
    Buffer.alloc(receipt.artifact.bytes),
  );
  await assert.rejects(load(), /DMG changed/);
});

function fakeGitHub(commit) {
  let sequence = 10;
  const blobs = new Map();
  const state = {
    release: null,
    assets: [],
    mutations: [],
    failChecksums: false,
    corruptDownload: false,
  };
  const copy = (value) => structuredClone(value);
  const add = (name, bytes) => {
    const asset = {
      id: sequence++,
      name,
      size: bytes.length,
      state: "uploaded",
      digest: `sha256:${sha256(bytes)}`,
      updated_at: "2026-10-02T00:00:00Z",
      download_count: 0,
    };
    blobs.set(asset.id, bytes);
    state.assets.push(asset);
    return copy(asset);
  };
  const client = {
    getTag: async () => ({ object: { type: "commit", sha: commit } }),
    getRelease: async () => copy(state.release),
    getAssets: async () => copy(state.assets),
    download: async (asset) => {
      state.assets.find((item) => item.id === asset.id).download_count++;
      return state.corruptDownload
        ? Buffer.from("corrupt")
        : blobs.get(asset.id);
    },
    create: async (data) => {
      state.mutations.push(["create", data]);
      state.release = {
        ...data,
        id: 1,
        upload_url:
          "https://uploads.github.com/repos/poyal/passport/releases/1/assets{?name,label}",
        html_url: "https://github.com/poyal/passport/releases/tag/v2.0.0",
        immutable: false,
      };
      return copy(state.release);
    },
    upload: async (_, name, bytes) => {
      state.mutations.push(["upload", name]);
      if (name === "SHA256SUMS.txt" && state.failChecksums)
        throw new Error("simulated upload interruption");
      assert.ok(!state.assets.some((asset) => asset.name === name));
      return add(name, bytes);
    },
    remove: async (id) => {
      state.mutations.push(["remove", id]);
      state.assets = state.assets.filter((asset) => asset.id !== id);
    },
    renameAsset: async (id, name) => {
      state.mutations.push(["rename", id, name]);
      const asset = state.assets.find((item) => item.id === id);
      asset.name = name;
      return copy(asset);
    },
    update: async (_, data) => {
      state.mutations.push(["update", data]);
      Object.assign(state.release, data);
      return copy(state.release);
    },
  };
  return { state, client, add, blobs };
}

test("update payloads require version-to-version evidence and are published without replacing existing assets", async (t) => {
  const { root, receipt } = await fixture(t, "win-x64");
  receipt.updateArtifacts = [];
  for (const name of [
    "Passport-2.0.0-win32-x64-update.zip",
    "update-win32-x64.json",
    "update-win32-x64.sig",
  ]) {
    const bytes = Buffer.from(`fixture ${name}`);
    const file = `release/builds/test/${name}`;
    await fs.writeFile(path.join(root, file), bytes);
    receipt.updateArtifacts.push({
      name,
      path: file,
      bytes: bytes.length,
      sha256: sha256(bytes),
    });
  }
  await assert.rejects(
    validateReceipt(root, receipt),
    /Missing updater verification/,
  );
  const report = "release/checks/test/installed-update.json";
  const result = {
    kind: "installed-update",
    status: "passed",
    nativeEncryption: true,
    credentialsRestored: true,
    platform: "win32",
    from: "1.9.0",
    to: "2.0.0",
    packageSha256: receipt.updateArtifacts[0].sha256,
  };
  await fs.writeFile(path.join(root, report), JSON.stringify(result));
  receipt.checks.push(
    { name: "native-updater", status: "passed" },
    { name: "installed-update", status: "passed", report },
  );
  receipt.evidence.push({
    path: report,
    sha256: await hashFile(path.join(root, report)),
  });
  for (const incomplete of [
    { ...result, status: "flow-verified", nativeEncryption: false },
    { ...result, nativeEncryption: false },
    { ...result, credentialsRestored: false },
  ]) {
    await fs.writeFile(path.join(root, report), JSON.stringify(incomplete));
    receipt.evidence.at(-1).sha256 = await hashFile(path.join(root, report));
    await assert.rejects(validateReceipt(root, receipt));
  }
  await fs.writeFile(path.join(root, report), JSON.stringify(result));
  receipt.evidence.at(-1).sha256 = await hashFile(path.join(root, report));
  await validateReceipt(root, receipt);
  const github = fakeGitHub(receipt.source.commit);
  const plan = await publicationPlan(github.client, [receipt]);
  for (const artifact of receipt.updateArtifacts)
    assert.ok(plan.uploads.includes(artifact.name));
  const published = await publishVerified({
    root,
    receipts: [receipt],
    client: github.client,
    execute: true,
  });
  assert.equal(published.status, "published-and-download-verified");
  assert.equal(github.state.assets.length, 5);
  assert.equal(
    (await publicationPlan(github.client, [receipt])).uploads.length,
    0,
  );
  await fs.appendFile(
    path.join(root, receipt.updateArtifacts[0].path),
    "changed",
  );
  await assert.rejects(validateReceipt(root, receipt));
});

test("a clean verified installer and its evidence are accepted", async (t) => {
  const { root, receipt } = await fixture(t);
  assert.equal(
    await validateReceipt(root, receipt),
    path.join(root, receipt.artifact.path),
  );
});

test("GUI policy records platform exclusions and optional skips explicitly", () => {
  const coverage = validateGuiReport(guiReport(), {
    platform: "darwin",
    mode: "hidden",
  });
  assert.equal(coverage.passed, 118);
  assert.equal(coverage.skipped, 12);
  assert.equal(
    coverage.tests.filter(
      (test) => test.skipReason === "not applicable on darwin",
    ).length,
    7,
  );
  assert.equal(
    coverage.tests.filter((test) =>
      test.skipReason?.startsWith("optional feature"),
    ).length,
    5,
  );
  const windows = validateGuiReport(guiReport("win32"), {
    platform: "win32",
    mode: "hidden",
  });
  assert.equal(windows.passed, 119);
  assert.equal(windows.skipped, 11);
  assert.equal(
    windows.tests.filter(
      (test) => test.skipReason === "not applicable on win32",
    ).length,
    6,
  );
  assert.ok(
    windows.tests
      .filter((test) => test.file.startsWith("windows-"))
      .every((test) => test.required && test.status === "passed"),
  );
});

test("GUI optional feature selection uses the actual E2E environment flags", () => {
  assert.deepEqual(requestedGuiFeatures({}), []);
  assert.deepEqual(
    requestedGuiFeatures({
      PASSPORT_DOCKER_MANIFEST: "fixture.json",
      PASSPORT_UI_STRESS: "1",
      PASSPORT_TEXT_BENCH: "1",
      PASSPORT_NATIVE_AI: "1",
    }),
    ["docker", "stress", "throughput", "native-ai"],
  );
  assert.deepEqual(
    requestedGuiFeatures({
      PASSPORT_UI_STRESS: "0",
      PASSPORT_TEXT_BENCH: "false",
    }),
    [],
  );
});

for (const [label, mutate, error] of [
  [
    "required skip with an otherwise successful summary",
    (report) => skipSpec(report, report.suites[0].specs[0]),
    /Required GUI test was skipped/,
  ],
  [
    "missing test",
    (report) => report.suites[0].specs.pop(),
    /inventory differs/,
  ],
  [
    "renamed test",
    (report) => {
      report.suites[0].specs[0].title += " renamed";
    },
    /inventory differs/,
  ],
  [
    "duplicate test",
    (report) =>
      report.suites[0].specs.push(structuredClone(report.suites[0].specs[0])),
    /Duplicate GUI test/,
  ],
  [
    "missing result",
    (report) => {
      report.suites[0].specs[0].tests[0].results = [];
    },
    /Missing result/,
  ],
  [
    "retry",
    (report) => {
      report.suites[0].specs[0].tests[0].results[0].retry = 1;
    },
    /Retried GUI test/,
  ],
  [
    "expected failure",
    (report) => {
      report.suites[0].specs[0].tests[0].expectedStatus = "failed";
    },
    /expected failure/,
  ],
  [
    "interrupted test",
    (report) => {
      report.suites[0].specs[0].tests[0].results[0].status = "interrupted";
    },
    /did not pass/,
  ],
  [
    "incorrect summary",
    (report) => {
      report.stats.expected++;
    },
    /count disagrees/,
  ],
  [
    "global reporter error",
    (report) => {
      report.errors = [{ message: "worker died" }];
    },
    /global errors/,
  ],
]) {
  test(`GUI policy rejects ${label}`, () => {
    const report = guiReport();
    mutate(report);
    assert.throws(
      () => validateGuiReport(report, { platform: "darwin", mode: "hidden" }),
      error,
    );
  });
}

test("a missing Windows shell cannot be excused as an optional skip", () => {
  const report = guiReport("win32");
  skipSpec(
    report,
    report.suites[0].specs.find(
      (spec) => spec.file === "windows-shells.spec.ts",
    ),
  );
  assert.throws(
    () => validateGuiReport(report, { platform: "win32", mode: "hidden" }),
    /Required GUI test was skipped/,
  );
});

for (const feature of ["docker", "stress", "throughput", "native-ai"]) {
  test(`explicitly requested ${feature} must execute successfully`, () => {
    assert.throws(
      () =>
        validateGuiReport(guiReport(), {
          platform: "darwin",
          mode: "hidden",
          optional: [feature],
        }),
      /Required GUI test was skipped/,
    );
    const coverage = validateGuiReport(
      guiReport("darwin", "hidden", [feature]),
      { platform: "darwin", mode: "hidden", optional: [feature] },
    );
    assert.equal(coverage.skipped, feature === "stress" ? 10 : 11);
  });
}

test("discovery detects a filtered native desktop test before any app launch", () => {
  const report = guiReport("darwin", "desktop");
  assert.equal(
    validateGuiReport(
      report,
      { platform: "darwin", mode: "desktop" },
      undefined,
      true,
    ).discovered,
    6,
  );
  report.suites[0].specs.pop();
  assert.throws(
    () =>
      validateGuiReport(
        report,
        { platform: "darwin", mode: "desktop" },
        undefined,
        true,
      ),
    /inventory differs/,
  );
});

for (const name of Object.keys(guiChecksFor("darwin"))) {
  test(`publication rereads ${name} results even when receipt and hash claim success`, async (t) => {
    const { root, receipt } = await fixture(t);
    const check = receipt.checks.find((check) => check.name === name);
    const file = path.join(root, check.report);
    const report = JSON.parse(await fs.readFile(file, "utf8"));
    skipSpec(
      report,
      report.suites[0].specs.find(
        (spec) => spec.tests[0].status === "expected",
      ),
    );
    await fs.writeFile(file, JSON.stringify(report));
    receipt.evidence.find((item) => item.path === check.report).sha256 =
      await hashFile(file);
    check.tests = report.stats;
    await assert.rejects(
      validateReceipt(root, receipt),
      /Required GUI test was skipped/,
    );
  });
}

test("publication rejects a fabricated coverage summary", async (t) => {
  const { root, receipt } = await fixture(t);
  receipt.checks
    .find((check) => check.name === "source-gui")
    .coverage.tests.pop();
  await assert.rejects(
    validateReceipt(root, receipt),
    /GUI coverage was changed/,
  );
});

test("publication requires the GUI feature selection and raw report evidence", async (t) => {
  const { root, receipt } = await fixture(t);
  const withoutSelection = structuredClone(receipt);
  delete withoutSelection.guiOptionalFeatures;
  await assert.rejects(
    validateReceipt(root, withoutSelection),
    /Missing optional GUI feature selection/,
  );
  const check = receipt.checks.find((check) => check.name === "source-gui");
  receipt.evidence = receipt.evidence.filter(
    (item) => item.path !== check.report,
  );
  await assert.rejects(validateReceipt(root, receipt), /GUI report evidence/);
});

test("release locks describe ownership and apply to only one working directory", async (t) => {
  const { root } = await fixture(t);
  const other = path.join(root, "release/other-checkout");
  await withReleaseLock(root, async () => {
    const owner = JSON.parse(
      await fs.readFile(
        path.join(root, "release/checks/local-release.lock"),
        "utf8",
      ),
    );
    assert.equal(owner.pid, process.pid);
    assert.equal(owner.hostname, os.hostname());
    assert.equal(owner.workingDirectory, root);
    assert.equal(owner.scope, "working-directory");
    await assert.rejects(
      withReleaseLock(root, () => {}),
      /Another local release/,
    );
    await withReleaseLock(other, async () => {});
  });
});

for (const [label, mutate] of [
  [
    "failed verification",
    (r) => {
      r.status = "failed";
    },
  ],
  [
    "preview",
    (r) => {
      r.preview = true;
    },
  ],
  [
    "dirty build",
    (r) => {
      r.source.dirty = true;
    },
  ],
  [
    "another commit",
    (r) => {
      r.source.commit = "0".repeat(40);
    },
  ],
  [
    "different version",
    (r) => {
      r.version = "2.0.1";
    },
  ],
  [
    "missing required check",
    (r) => {
      r.checks.pop();
    },
  ],
  [
    "failed check",
    (r) => {
      r.checks[0].status = "failed";
    },
  ],
  [
    "missing desktop checks",
    (r) => {
      r.checks = r.checks.filter((check) => !check.name.endsWith("-desktop"));
    },
  ],
  [
    "wrong OS",
    (r) => {
      r.environment.platform = "win32";
    },
  ],
  [
    "missing evidence",
    (r) => {
      r.evidence = [];
    },
  ],
  [
    "outside artifact path",
    (r) => {
      r.artifact.path = "package.json";
    },
  ],
])
  test(`publishing rejects ${label} before contacting GitHub`, async (t) => {
    const { root, receipt } = await fixture(t);
    mutate(receipt);
    await assert.rejects(
      publishVerified({
        root,
        receipts: [receipt],
        client: {
          getTag: () => {
            assert.fail("must not contact GitHub");
          },
        },
        execute: true,
      }),
    );
  });

test("modified installer of the same size is rejected by hash", async (t) => {
  const { root, receipt, bytes } = await fixture(t);
  await fs.writeFile(
    path.join(root, receipt.artifact.path),
    Buffer.alloc(bytes.length, 65),
  );
  await assert.rejects(validateReceipt(root, receipt), /hash changed/);
});

test("editing source or verification evidence invalidates publication", async (t) => {
  const { root, receipt } = await fixture(t);
  await fs.appendFile(path.join(root, receipt.evidence[0].path), "changed");
  await assert.rejects(validateReceipt(root, receipt), /evidence changed/);
  await fs.writeFile(
    path.join(root, "untracked-source.js"),
    "export const changed = true;",
  );
  await assert.rejects(validateReceipt(root, receipt), /Commit local changes/);
});

test("another source commit invalidates a receipt even if package version is unchanged", async (t) => {
  const { root, receipt, git } = await fixture(t);
  await fs.writeFile(path.join(root, "new-source.js"), "// new source\n");
  git("add", ".");
  git(
    "-c",
    "user.name=Release Test",
    "-c",
    "user.email=release-test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-m",
    "Changed",
  );
  await assert.rejects(validateReceipt(root, receipt), /commit changed/);
});

test(
  "artifact symlinks cannot escape release storage",
  { skip: process.platform === "win32" },
  async (t) => {
    const { root, receipt, bytes } = await fixture(t);
    const outside = path.join(root, "outside.bin");
    await fs.writeFile(outside, bytes);
    await fs.unlink(path.join(root, receipt.artifact.path));
    await fs.symlink(outside, path.join(root, receipt.artifact.path));
    await assert.rejects(
      validateReceipt(root, receipt, receipt.source),
      /symlink escapes/,
    );
  },
);

test("dry-run plans uploads without changing the remote release", async (t) => {
  const { root, receipt } = await fixture(t);
  const { client, state } = fakeGitHub(receipt.source.commit);
  const plan = await publishVerified({ root, receipts: [receipt], client });
  assert.equal(plan.mode, "dry-run");
  assert.deepEqual(plan.upload, [receipt.artifact.name]);
  assert.deepEqual(state.mutations, []);
});

test("wrong remote tags, mixed commits, and duplicate platforms are rejected", async (t) => {
  const { receipt } = await fixture(t);
  await assert.rejects(
    publicationPlan(fakeGitHub("0".repeat(40)).client, [receipt]),
    /Remote tag differs/,
  );
  await assert.rejects(
    publicationPlan(fakeGitHub(receipt.source.commit).client, [
      receipt,
      receipt,
    ]),
    /Duplicate platform/,
  );
  const other = structuredClone(receipt);
  other.target = "win-x64";
  other.source.commit = "0".repeat(40);
  await assert.rejects(
    publicationPlan(fakeGitHub(receipt.source.commit).client, [receipt, other]),
    /one source commit/,
  );
});

test("annotated tags resolve to the verified commit", async () => {
  assert.equal(
    await tagCommit(
      {
        getTag: async () => ({ object: { type: "tag", sha: "tag-object" } }),
        getTagObject: async () => ({
          object: { type: "commit", sha: "verified" },
        }),
      },
      "v2.0.0",
    ),
    "verified",
  );
});

async function initialWindowsFixture(t) {
  const { receipt } = await fixture(t, "win-x64");
  receipt.version = "1.1.1";
  receipt.artifact.name = installerName(receipt.version, receipt.target);
  const { client, state } = fakeGitHub(receipt.source.commit);
  client.getTag = async (tag) => ({
    object: {
      type: "commit",
      sha:
        tag === initialWindowsRelease.sourceTag
          ? receipt.source.commit
          : initialWindowsRelease.releaseCommit,
    },
  });
  state.release = { id: 1, draft: false, prerelease: false, immutable: false };
  state.assets.push({
    ...initialWindowsRelease.macAsset,
    state: "uploaded",
    updated_at: "2026-10-02T00:00:00Z",
  });
  return { receipt, client, state };
}
test("initial Windows 1.1.1 uses its matching source tag while preserving the original Mac release", async (t) => {
  const { receipt, client, state } = await initialWindowsFixture(t);
  const plan = await publicationPlan(client, [receipt]);
  assert.equal(plan.tag, "v1.1.1");
  assert.equal(plan.sourceTag, "v1.1.1-win-x64");
  assert.equal(plan.releaseCommit, initialWindowsRelease.releaseCommit);
  assert.deepEqual(plan.uploads, [receipt.artifact.name]);
  assert.ok(
    plan.sums
      .toString()
      .includes(initialWindowsRelease.macAsset.digest.slice(7)),
  );
  assert.deepEqual(state.mutations, []);
});
test("initial Windows publication rejects changed source tags, Mac tags and Mac installer bytes", async (t) => {
  const { receipt, client, state } = await initialWindowsFixture(t);
  const getTag = client.getTag;
  client.getTag = async (tag) =>
    tag === initialWindowsRelease.sourceTag
      ? { object: { type: "commit", sha: "0".repeat(40) } }
      : getTag(tag);
  await assert.rejects(
    publicationPlan(client, [receipt]),
    /Remote tag differs/,
  );
  client.getTag = async (tag) =>
    tag === "v1.1.1"
      ? { object: { type: "commit", sha: "0".repeat(40) } }
      : getTag(tag);
  await assert.rejects(
    publicationPlan(client, [receipt]),
    /Existing Mac 1.1.1 tag changed/,
  );
  client.getTag = getTag;
  state.assets[0].digest = "sha256:" + "0".repeat(64);
  await assert.rejects(
    publicationPlan(client, [receipt]),
    /Existing Mac 1.1.1 installer changed/,
  );
});
test("the initial Windows source exception cannot publish another platform or version", async (t) => {
  const { receipt, client } = await initialWindowsFixture(t);
  for (const replacement of [{ target: "mac-arm64" }, { version: "1.1.2" }])
    await assert.rejects(
      publicationPlan(client, [{ ...receipt, ...replacement }]),
      /Remote tag differs/,
    );
});

async function windows135Fixture(t) {
  const { receipt, client, state } = await initialWindowsFixture(t);
  receipt.version = "1.3.5";
  receipt.artifact.name = installerName(receipt.version, receipt.target);
  client.getTag = async (tag) => ({
    object: {
      type: "commit",
      sha:
        tag === windows135Release.sourceTag
          ? receipt.source.commit
          : windows135Release.releaseCommit,
    },
  });
  state.assets = [
    {
      ...windows135Release.macAsset,
      state: "uploaded",
      updated_at: "2026-10-20T00:00:00Z",
    },
  ];
  return { receipt, client, state };
}

test("approved Windows 1.3.5 addition pins the Mac tag and installer and uses its own source tag", async (t) => {
  const { receipt, client, state } = await windows135Fixture(t);
  const plan = await publicationPlan(client, [receipt]);
  assert.equal(plan.tag, "v1.3.5");
  assert.equal(plan.sourceTag, "v1.3.5-win-x64");
  assert.equal(plan.releaseCommit, windows135Release.releaseCommit);
  assert.deepEqual(plan.uploads, [receipt.artifact.name]);
  assert.ok(
    plan.sums.toString().includes(windows135Release.macAsset.digest.slice(7)),
  );
  assert.deepEqual(state.mutations, []);
});

test("Windows 1.3.5 rejects changed tags, missing or changed Mac assets and unpublished releases", async (t) => {
  const { receipt, client, state } = await windows135Fixture(t);
  const getTag = client.getTag;
  for (const tag of ["v1.3.5", "v1.3.5-win-x64"]) {
    client.getTag = async (name) =>
      name === tag
        ? { object: { type: "commit", sha: "0".repeat(40) } }
        : getTag(name);
    await assert.rejects(
      publicationPlan(client, [receipt]),
      /tag changed|Remote tag differs/,
    );
  }
  client.getTag = getTag;
  for (const key of ["id", "name", "size", "digest"]) {
    const original = state.assets[0][key];
    state.assets[0][key] = key === "size" || key === "id" ? 1 : "changed";
    await assert.rejects(
      publicationPlan(client, [receipt]),
      /Mac 1.3.5 installer changed/,
    );
    state.assets[0][key] = original;
  }
  state.release.draft = true;
  await assert.rejects(
    publicationPlan(client, [receipt]),
    /existing public Mac release/,
  );
  state.release.draft = false;
  state.assets = [];
  await assert.rejects(
    publicationPlan(client, [receipt]),
    /Mac 1.3.5 installer changed/,
  );
});

test("the Windows 1.3.5 exception cannot publish another version, a Mac build, or replace an installer", async (t) => {
  const { receipt, client, state } = await windows135Fixture(t);
  for (const replacement of [
    { target: "mac-arm64" },
    { version: "1.3.4" },
    { version: "1.3.6" },
  ])
    await assert.rejects(
      publicationPlan(client, [{ ...receipt, ...replacement }]),
      /Remote tag differs|Mac 1.3.4 tag changed/,
    );
  await assert.rejects(
    publicationPlan(client, [receipt], { replaceWindowsIcon: true }),
    /only authorized/,
  );
  state.assets.push({
    id: 20,
    name: receipt.artifact.name,
    size: 1,
    digest: "sha256:" + "0".repeat(64),
    state: "uploaded",
  });
  await assert.rejects(
    publicationPlan(client, [receipt]),
    /differ|replace|overwrite|changed/i,
  );
});

async function windowsIconFixture(t) {
  const { receipt, client, state } = await initialWindowsFixture(t);
  client.getTag = async (tag) => ({
    object: {
      type: "commit",
      sha:
        tag === windowsIconReplacement.sourceTag
          ? receipt.source.commit
          : tag === initialWindowsRelease.sourceTag
            ? windowsIconReplacement.previousCommit
            : initialWindowsRelease.releaseCommit,
    },
  });
  state.assets.push({
    ...windowsIconReplacement.asset,
    state: "uploaded",
    updated_at: "2026-10-02T15:30:00Z",
  });
  return { receipt, client, state };
}

test("Windows icon replacement requires the explicit option and pins both source tags", async (t) => {
  const { receipt, client, state } = await windowsIconFixture(t);
  await assert.rejects(
    publicationPlan(client, [receipt]),
    /Remote tag differs/,
  );
  const plan = await publicationPlan(client, [receipt], {
    replaceWindowsIcon: true,
  });
  assert.equal(plan.sourceTag, windowsIconReplacement.sourceTag);
  assert.deepEqual(
    plan.replacements.map((asset) => asset.id),
    [windowsIconReplacement.asset.id],
  );
  assert.deepEqual(plan.uploads, [receipt.artifact.name]);
  assert.deepEqual(state.mutations, []);
  const original = client.getTag;
  client.getTag = async (tag) =>
    tag === initialWindowsRelease.sourceTag
      ? { object: { type: "commit", sha: "0".repeat(40) } }
      : original(tag);
  await assert.rejects(
    publicationPlan(client, [receipt], { replaceWindowsIcon: true }),
    /Original Windows source tag changed/,
  );
});

test("Windows icon replacement refuses any other installer, Mac asset or target", async (t) => {
  const { receipt, client, state } = await windowsIconFixture(t);
  const windows = state.assets.at(-1);
  for (const key of ["id", "size", "digest"]) {
    const previous = windows[key];
    windows[key] = key === "digest" ? "sha256:" + "0".repeat(64) : previous + 1;
    await assert.rejects(
      publicationPlan(client, [receipt], { replaceWindowsIcon: true }),
      /explicitly approved replacement/,
    );
    windows[key] = previous;
  }
  state.assets[0].digest = "sha256:" + "0".repeat(64);
  await assert.rejects(
    publicationPlan(client, [receipt], { replaceWindowsIcon: true }),
    /Existing Mac 1.1.1 installer changed/,
  );
  for (const target of ["mac-arm64"])
    await assert.rejects(
      publicationPlan(client, [{ ...receipt, target }], {
        replaceWindowsIcon: true,
      }),
      /only authorized/,
    );
  assert.deepEqual(state.mutations, []);
});

test("an already published matching icon fix needs no installer replacement on resume", async (t) => {
  const { receipt, client, state } = await windowsIconFixture(t);
  Object.assign(state.assets.at(-1), {
    id: 123456,
    size: receipt.artifact.bytes,
    digest: "sha256:" + receipt.artifact.sha256,
  });
  const plan = await publicationPlan(client, [receipt], {
    replaceWindowsIcon: true,
  });
  assert.deepEqual(plan.replacements, []);
  assert.deepEqual(plan.uploads, []);
  assert.deepEqual(state.mutations, []);
});

test("installer replacement verifies staged bytes before deleting the old asset and preserves a backup", async (t) => {
  const { root, receipt, bytes } = await fixture(t, "win-x64");
  const { client, state, add } = fakeGitHub(receipt.source.commit);
  const oldBytes = Buffer.from("previous verified installer");
  const old = add(receipt.artifact.name, oldBytes);
  const asset = await replaceVerifiedInstaller({
    root,
    client,
    release: { id: 1 },
    receipt,
    old,
    bytes,
    originalAssets: [old],
  });
  assert.equal(asset.name, receipt.artifact.name);
  assert.equal(asset.digest, "sha256:" + receipt.artifact.sha256);
  assert.deepEqual(
    state.mutations.map((item) => item[0]),
    ["upload", "remove", "rename"],
  );
  assert.deepEqual(
    await fs.readFile(
      path.join(root, "release/packages/v2.0.0/github/win-x64", old.name),
    ),
    oldBytes,
  );
  assert.equal(state.assets.length, 1);
});

test("a corrupt staged replacement never removes the original installer", async (t) => {
  const { root, receipt, bytes } = await fixture(t, "win-x64");
  const { client, state, add } = fakeGitHub(receipt.source.commit);
  const old = add(
    receipt.artifact.name,
    Buffer.from("previous verified installer"),
  );
  const download = client.download;
  client.download = async (asset) =>
    asset.id === old.id ? download(asset) : Buffer.from("corrupt");
  await assert.rejects(
    replaceVerifiedInstaller({
      root,
      client,
      release: { id: 1 },
      receipt,
      old,
      bytes,
      originalAssets: [old],
    }),
    /Staged installer download hash differs/,
  );
  assert.ok(state.assets.some((asset) => asset.id === old.id));
  assert.ok(!state.mutations.some((item) => item[0] === "remove"));
});

test("failed replacement promotion restores the prior public filename and exact bytes", async (t) => {
  const { root, receipt, bytes } = await fixture(t, "win-x64");
  const { client, state, add, blobs } = fakeGitHub(receipt.source.commit);
  const oldBytes = Buffer.from("previous verified installer");
  const old = add(receipt.artifact.name, oldBytes);
  client.renameAsset = async () => {
    throw new Error("promotion failed");
  };
  await assert.rejects(
    replaceVerifiedInstaller({
      root,
      client,
      release: { id: 1 },
      receipt,
      old,
      bytes,
      originalAssets: [old],
    }),
    /promotion failed/,
  );
  assert.deepEqual(
    blobs.get(state.assets.find((asset) => asset.name === old.name).id),
    oldBytes,
  );
});

test("new releases stay draft until uploaded bytes and checksums are verified", async (t) => {
  const { root, receipt, bytes } = await fixture(t);
  const { client, state, blobs } = fakeGitHub(receipt.source.commit);
  const result = await publishVerified({
    root,
    receipts: [receipt],
    client,
    execute: true,
  });
  assert.equal(state.mutations[0][1].draft, true);
  assert.equal(state.mutations[0][1].generate_release_notes, true);
  assert.equal(state.mutations[0][1].body, undefined);
  assert.equal(state.mutations.at(-1)[0], "update");
  assert.equal(state.release.draft, false);
  assert.deepEqual(
    blobs.get(
      state.assets.find((asset) => asset.name === receipt.artifact.name).id,
    ),
    bytes,
  );
  assert.equal(result.status, "published-and-download-verified");
  state.mutations.length = 0;
  await publishVerified({ root, receipts: [receipt], client, execute: true });
  assert.deepEqual(
    state.mutations,
    [],
    "retry must not replace identical assets",
  );
});

test("publishing an existing GitHub draft preserves its release notes without a local document", async (t) => {
  const { root, receipt } = await fixture(t);
  const { client, state } = fakeGitHub(receipt.source.commit);
  const notes = "User-written release notes on GitHub";
  await client.create({ draft: true, prerelease: false, body: notes });
  state.mutations.length = 0;
  await publishVerified({ root, receipts: [receipt], client, execute: true });
  assert.equal(state.release.body, notes);
  assert.equal(state.release.draft, false);
  assert.ok(state.mutations.every(([kind]) => kind !== "create"));
});

test("checksum upload failure is resumable without rebuilding or reuploading the installer", async (t) => {
  const { root, receipt } = await fixture(t);
  const { client, state } = fakeGitHub(receipt.source.commit);
  state.failChecksums = true;
  await assert.rejects(
    publishVerified({ root, receipts: [receipt], client, execute: true }),
    /interruption/,
  );
  assert.equal(state.release.draft, true);
  state.failChecksums = false;
  state.mutations.length = 0;
  await publishVerified({ root, receipts: [receipt], client, execute: true });
  assert.deepEqual(
    state.mutations.filter(([kind]) => kind === "upload"),
    [["upload", "SHA256SUMS.txt"]],
  );
  assert.equal(state.release.draft, false);
});

test("adding a platform preserves the existing installer and combined checksums", async (t) => {
  const { root, receipt } = await fixture(t, "win-x64");
  const { client, state, add, blobs } = fakeGitHub(receipt.source.commit);
  const notes = "Release notes maintained on GitHub";
  await client.create({ draft: false, prerelease: false, body: notes });
  const macBytes = Buffer.from("existing Mac installer");
  const mac = add("Passport-2.0.0-mac-arm64.dmg", macBytes);
  add("SHA256SUMS.txt", Buffer.from(`${sha256(macBytes)}  ${mac.name}\n`));
  state.mutations.length = 0;
  await publishVerified({ root, receipts: [receipt], client, execute: true });
  assert.equal(state.release.body, notes);
  assert.equal(
    state.assets.find((asset) => asset.name === mac.name).id,
    mac.id,
  );
  const sums = blobs
    .get(state.assets.find((asset) => asset.name === "SHA256SUMS.txt").id)
    .toString();
  assert.ok(sums.includes(`${sha256(macBytes)}  ${mac.name}`));
  assert.ok(sums.includes(receipt.artifact.sha256));
  assert.ok(
    !state.mutations.some(([kind, id]) => kind === "remove" && id === mac.id),
  );
});

test("conflicting same-name assets and inconsistent old checksums stop publication", async (t) => {
  const { root, receipt } = await fixture(t);
  const { client, state, add } = fakeGitHub(receipt.source.commit);
  await client.create({ draft: false, prerelease: false });
  add(receipt.artifact.name, Buffer.from("different build"));
  state.mutations.length = 0;
  await assert.rejects(
    publishVerified({ root, receipts: [receipt], client, execute: true }),
    /different bytes/,
  );
  assert.deepEqual(state.mutations, []);
  add(
    "SHA256SUMS.txt",
    Buffer.from(`${"0".repeat(64)}  ${receipt.artifact.name}\n`),
  );
  await assert.rejects(
    publicationPlan(client, [receipt]),
    /checksum disagrees/,
  );
});

test("corrupted downloads leave new releases unpublished", async (t) => {
  const { root, receipt } = await fixture(t);
  const { client, state } = fakeGitHub(receipt.source.commit);
  state.corruptDownload = true;
  await assert.rejects(
    publishVerified({ root, receipts: [receipt], client, execute: true }),
    /download hash differs/,
  );
  assert.equal(state.release.draft, true);
});

test("immutable releases cannot receive a new installer", async (t) => {
  const { receipt } = await fixture(t);
  const { client, state } = fakeGitHub(receipt.source.commit);
  await client.create({ draft: false, immutable: true });
  state.release.immutable = true;
  await assert.rejects(publicationPlan(client, [receipt]), /immutable/);
});

test("an unexpected upload endpoint cannot receive credentials", async () => {
  let called = false;
  const client = githubClient("test-token", async () => {
    called = true;
  });
  await assert.rejects(
    client.upload(
      { upload_url: "https://unexpected.invalid/upload" },
      "file",
      Buffer.from("bytes"),
    ),
    /Unexpected GitHub endpoint/,
  );
  assert.equal(called, false);
});

test("concurrent local releases are rejected and the lock is released on failure", async (t) => {
  const { root } = await fixture(t);
  await assert.rejects(
    withReleaseLock(root, async () => {
      await assert.rejects(
        withReleaseLock(root, async () => {}),
        /Another local release/,
      );
      throw new Error("failed run");
    }),
    /failed run/,
  );
  await withReleaseLock(root, async () => {});
});

test("a hanging subprocess fails within its deadline", async () => {
  const start = Date.now();
  await assert.rejects(
    runCommand(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
      timeout: 150,
    }),
    /timeout/,
  );
  assert.ok(Date.now() - start < 5000);
});

test("an evidence path conflict stops before launching the subprocess", async (t) => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "passport-command-test-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const log = path.join(directory, "existing.log");
  const marker = path.join(directory, "started");
  await fs.writeFile(log, "original evidence");
  await assert.rejects(
    runCommand(
      process.execPath,
      [
        "-e",
        "require('node:fs').writeFileSync(process.argv[1], 'started')",
        marker,
      ],
      { log },
    ),
    { code: "EEXIST" },
  );
  await assert.rejects(fs.access(marker), { code: "ENOENT" });
  assert.equal(await fs.readFile(log, "utf8"), "original evidence");
});

test("mistyped options cannot accidentally enable publication", () => {
  assert.throws(() => parseArguments(["--execut"]), /Unknown option/);
  assert.throws(() => parseArguments(["--manifest", "--execute"]), /needs/);
  assert.equal(
    parseArguments(["--manifest", "verification.json"]).execute,
    false,
  );
});

test("Electron teardown checks actual process exit after the platform's graceful close", async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    stderr: new PassThrough(),
  });
  let cleanupFinished = false;
  const app = {
    process: () => child,
    evaluate: async () => {
      cleanupFinished = true;
      child.stderr.write("\nPASSPORT_E2E_NATIVE_CLEANUP_COMPLETE\n");
    },
    close: async () => {
      assert.equal(cleanupFinished, true);
      child.exitCode = 0;
      child.emit("exit", 0, null);
    },
  };
  await closeCleanly(app, 1000);
  assert.equal(child.exitCode, 0);
});

test("Electron teardown rejects a stalled quit instead of waiting indefinitely", async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    stderr: new PassThrough(),
  });
  let closed = false;
  const app = {
    process: () => child,
    evaluate: async () => new Promise(() => {}),
    close: async () => {
      closed = true;
    },
  };
  await assert.rejects(closeCleanly(app, 50), /normal shutdown exceeded/);
  assert.equal(closed, false);
  child.emit("exit", 0, null);
});

test("Electron teardown holds final quit until Playwright can disconnect after asynchronous cleanup", async (t) => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    stderr: new PassThrough(),
  });
  let cleaned = false;
  let finalQuit = false;
  let closing = false;
  let heldListenerCount = 0;
  t.mock.method(process.stderr, "write", (data) => child.stderr.write(data));
  const nativeApp = Object.assign(new EventEmitter(), {
    quit() {
      const event = {
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      nativeApp.emit("will-quit", event);
      if (!event.defaultPrevented) {
        assert.equal(cleaned, true);
        assert.equal(
          closing,
          true,
          "Final quit must wait for Playwright close",
        );
        finalQuit = true;
        child.exitCode = 0;
        child.emit("exit", 0, null);
      }
    },
  });
  nativeApp.on("will-quit", (event) => {
    if (cleaned) return;
    event.preventDefault();
    setTimeout(() => {
      cleaned = true;
      nativeApp.quit();
    }, 5);
  });
  const application = {
    process: () => child,
    evaluate: (fn) => fn({ app: nativeApp, dialog: {} }),
    close: async () => {
      assert.equal(cleaned, true);
      assert.equal(
        finalQuit,
        false,
        "The debugger must still accept evaluations",
      );
      heldListenerCount = nativeApp.listenerCount("will-quit");
      closing = true;
      if (child.exitCode === null) nativeApp.quit();
    },
  };
  await closeCleanly(application, 1000);
  assert.equal(cleaned, true);
  assert.equal(finalQuit, true);
  assert.equal(child.exitCode, 0);
  assert.equal(nativeApp.listenerCount("will-quit"), heldListenerCount - 1);
});

test("Electron teardown accepts a split cleanup marker before requiring process exit", async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    stderr: new PassThrough(),
  });
  let cleaned = false;
  const app = {
    process: () => child,
    evaluate: async () => {
      setTimeout(() => {
        cleaned = true;
        child.stderr.write("\nPASSPORT_E2E_NATIVE_CLEANUP_");
        child.stderr.write("COMPLETE\n");
      }, 5);
    },
    close: async () => {
      assert.equal(cleaned, true);
      assert.equal(child.exitCode, null);
      child.exitCode = 0;
      child.emit("exit", 0, null);
    },
  };
  await closeCleanly(app, 1000);
  assert.equal(child.exitCode, 0);
});

test("an update IPC reply cannot block debugger disconnection after native cleanup", async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    stderr: new PassThrough(),
  });
  let requested = false;
  const app = {
    process: () => child,
    evaluate: async (_fn, externalQuit) => {
      if (externalQuit !== undefined) assert.equal(externalQuit, true);
    },
    close: async () => {
      assert.equal(requested, true);
      child.exitCode = 0;
      child.emit("exit", 0, null);
    },
  };
  await closeCleanly(app, 1000, () => {
    requested = true;
    setImmediate(() =>
      child.stderr.write("\nPASSPORT_E2E_NATIVE_CLEANUP_COMPLETE\n"),
    );
    return new Promise(() => {});
  });
  assert.equal(child.exitCode, 0);
});

test("updater transport disposal cannot mask the old application's real exit", async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    stderr: new PassThrough(),
  });
  const app = {
    process: () => child,
    evaluate: async () => {},
    close: () => {
      child.exitCode = 0;
      child.emit("exit", 0, null);
      return new Promise(() => {});
    },
  };
  await closeCleanly(app, 1000, async () => {
    child.stderr.write("\nPASSPORT_E2E_NATIVE_CLEANUP_COMPLETE\n");
  });
  assert.equal(child.exitCode, 0);
});

test("a forced Electron exit is never accepted as a normal shutdown", async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    stderr: new PassThrough(),
  });
  const app = {
    process: () => child,
    evaluate: async () => {
      child.signalCode = "SIGKILL";
      child.emit("exit", null, "SIGKILL");
    },
    close: async () => {},
  };
  await assert.rejects(closeCleanly(app, 1000), /Electron must exit normally/);
});

test("E2E defaults to hidden and rejects unrecognized modes", () => {
  assert.equal(e2eMode({}), "hidden");
  for (const mode of ["hidden", "passive", "desktop"])
    assert.equal(e2eMode({ PASSPORT_E2E_MODE: mode }), mode);
  assert.throws(() => e2eMode({ PASSPORT_E2E_MODE: "typo" }), /Unknown/);
});

for (const audit of [
  { mode: "hidden", shown: 1, focused: 0 },
  { mode: "passive", shown: 1, focused: 1 },
])
  test(`E2E teardown rejects desktop interference: ${JSON.stringify(audit)}`, async () => {
    const child = Object.assign(new EventEmitter(), {
      exitCode: null,
      signalCode: null,
      stderr: new PassThrough(),
    });
    let closed = false;
    const app = {
      process: () => child,
      evaluate: async () => {
        child.exitCode = 0;
        child.emit("exit", 0, null);
        return audit;
      },
      close: async () => {
        closed = true;
      },
    };
    await assert.rejects(closeCleanly(app, 1000), /must never/);
    assert.equal(
      closed,
      true,
      "The app must still close before reporting an audit failure",
    );
  });

for (const policy of windowsBackfills) {
  async function backfillFixture(t) {
    const result = await initialWindowsFixture(t);
    const { receipt, client, state } = result;
    receipt.version = policy.version;
    receipt.artifact.name = installerName(receipt.version, receipt.target);
    client.getTag = async (tag) => ({
      object: {
        type: "commit",
        sha:
          tag === policy.sourceTag
            ? receipt.source.commit
            : policy.releaseCommit,
      },
    });
    state.assets = [{ ...policy.macAsset, state: "uploaded" }];
    return result;
  }

  test(`Windows ${policy.version} backfill preserves Mac provenance and uses its separate source tag`, async (t) => {
    const { receipt, client, state } = await backfillFixture(t);
    const plan = await publicationPlan(client, [receipt]);
    assert.equal(plan.sourceTag, policy.sourceTag);
    assert.equal(plan.releaseCommit, policy.releaseCommit);
    assert.deepEqual(plan.uploads, [receipt.artifact.name]);
    assert.ok(plan.sums.toString().includes(policy.macAsset.digest.slice(7)));
    assert.deepEqual(state.mutations, []);
    assert.equal(
      windowsBackfillSource({ ...receipt, target: "mac-arm64" }),
      undefined,
    );
    assert.equal(
      windowsBackfillSource({ ...receipt, version: "1.0.1" }),
      undefined,
    );
    assert.equal(
      windowsBackfillSource({
        ...receipt,
        source: { commit: policy.releaseCommit },
      }),
      undefined,
    );
  });

  test(`Windows ${policy.version} backfill rejects changed tags, Mac assets, drafts and conflicting installers`, async (t) => {
    const { receipt, client, state } = await backfillFixture(t);
    const getTag = client.getTag;
    for (const tag of [`v${policy.version}`, policy.sourceTag]) {
      client.getTag = async (name) =>
        name === tag
          ? { object: { type: "commit", sha: "0".repeat(40) } }
          : getTag(name);
      await assert.rejects(
        publicationPlan(client, [receipt]),
        /tag changed|Remote tag differs/,
      );
    }
    client.getTag = getTag;
    for (const key of ["id", "name", "size", "digest"]) {
      const value = state.assets[0][key];
      state.assets[0][key] = typeof value === "number" ? 1 : "changed";
      await assert.rejects(
        publicationPlan(client, [receipt]),
        /installer changed/,
      );
      state.assets[0][key] = value;
    }
    state.release.draft = true;
    await assert.rejects(
      publicationPlan(client, [receipt]),
      /existing public Mac release/,
    );
    state.release.draft = false;
    await assert.rejects(
      publicationPlan(client, [receipt], { replaceWindowsIcon: true }),
      /only authorized/,
    );
    state.assets.push({
      id: 20,
      name: receipt.artifact.name,
      size: 1,
      digest: "sha256:" + "0".repeat(64),
      state: "uploaded",
    });
    await assert.rejects(
      publicationPlan(client, [receipt]),
      /differ|replace|overwrite|changed/i,
    );
  });
}

test("historical Windows sources reject unrelated ancestry and changes outside the specific repair", async (t) => {
  const { root, receipt } = await fixture(t, "win-x64");
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Release Test",
        "-c",
        "user.email=release@example.invalid",
        ...args,
      ],
      { cwd: root, encoding: "utf8", stdio: "pipe" },
    ).trim();
  const policy = {
    ...windowsBackfills[0],
    releaseCommit: receipt.source.commit,
  };
  await fs.writeFile(
    path.join(root, "tests/e2e/sharing.spec.ts"),
    "// profile preparation\n",
  );
  git("add", "tests/e2e/sharing.spec.ts");
  git("commit", "-m", "Prepare isolated profile");
  assert.doesNotThrow(() =>
    assertBackfillSource(root, policy, git("rev-parse", "HEAD")),
  );
  await fs.mkdir(path.join(root, "src/main"), { recursive: true });
  await fs.writeFile(
    path.join(root, "src/main/index.ts"),
    "// unrelated application change\n",
  );
  git("add", "src/main/index.ts");
  git("commit", "-m", "Unrelated application change");
  assert.throws(
    () => assertBackfillSource(root, policy, git("rev-parse", "HEAD")),
    /outside its approved/,
  );
  assert.throws(() =>
    assertBackfillSource(
      root,
      { ...policy, releaseCommit: "0".repeat(40) },
      git("rev-parse", "HEAD"),
    ),
  );
});
