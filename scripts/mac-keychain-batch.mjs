import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { assertSigningEvidence } from "./mac-signing.mjs";
import {
  assertSameSource,
  hashFile,
  installerName,
  releasePath,
  repository,
  schemaVersion,
} from "./release-core.mjs";

export async function preparedMacInstaller(
  root,
  manifest,
  version,
  source,
  signing,
) {
  const file = await releasePath(root, manifest);
  const id = path.basename(path.dirname(file));
  assert.equal(
    file,
    path.join(root, "release/checks", id, "verification.json"),
  );
  const receipt = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(receipt.schemaVersion, schemaVersion);
  assert.equal(receipt.repository, repository);
  assert.equal(receipt.status, "awaiting-mac-keychain-batch");
  assert.equal(receipt.target, "mac-arm64");
  assert.equal(receipt.version, version);
  assert.equal(receipt.preview, false);
  assert.equal(receipt.desktopChecks, true);
  assert.equal(source.dirty, false);
  assertSameSource(receipt.source, source);
  assertSigningEvidence(receipt, signing.mode);
  assert.equal(
    receipt.macSigning.teamId,
    signing.teamId,
    "Mac signing team changed",
  );
  for (const name of [
    "dependencies",
    "dependency-security",
    "ftp-fixtures",
    "build",
    "unit",
    "release-tests",
    "package",
    "installer",
  ]) {
    assert.deepEqual(
      receipt.checks.filter((c) => c.name === name).map((c) => c.status),
      ["passed"],
    );
  }
  const name = installerName(version, "mac-arm64");
  assert.equal(receipt.artifact.name, name);
  assert.equal(receipt.artifact.path, `release/builds/${id}/${name}`);
  const installer = await releasePath(root, receipt.artifact.path);
  assert.equal((await fs.stat(installer)).size, receipt.artifact.bytes);
  assert.equal(
    await hashFile(installer),
    receipt.artifact.sha256,
    "Prepared DMG changed",
  );
  const logPath = `release/checks/${id}/package.log`;
  const packageLog = await releasePath(root, logPath);
  assert.deepEqual(
    receipt.evidence.filter((e) => e.path === logPath).map((e) => e.sha256),
    [await hashFile(packageLog)],
  );
  return { installer, packageLog, sha256: receipt.artifact.sha256 };
}

// The release lock serializes active runs. This record also survives a timeout,
// interruption or rebuild, so another run cannot silently prompt the operator.
export async function claimMacKeychainBatch(root, version, commit, runId) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const directory = path.join(root, "release/checks");
  await fs.mkdir(directory, { recursive: true });
  const marker = path.join(directory, `mac-keychain-batch-v${version}.json`);
  try {
    await fs.writeFile(
      marker,
      JSON.stringify({
        version,
        commit,
        runId,
        startedAt: new Date().toISOString(),
      }) + "\n",
      { flag: "wx", mode: 0o600 },
    );
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(
      `Mac Keychain batch already started for ${version}. See ${marker}. No application was launched by this attempt.`,
    );
  }
}
