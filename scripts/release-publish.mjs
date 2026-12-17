import { windowsBackfillSource } from "./windows-backfill.mjs";
import { reviewFiles } from "./release-reviews.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import {
  repository,
  sha256,
  validateReceipt,
  sourceState,
  parseArguments,
  withReleaseLock,
  writeJSON,
  releasePath,
  initialWindowsRelease,
  usesInitialWindowsSource,
  windows135Release,
  usesWindows135Source,
  windowsIconReplacement,
} from "./release-core.mjs";

const installerPattern =
  /^(?:Passport-\d+\.\d+\.\d+-(?:mac-arm64\.dmg|win-x64\.exe|(?:darwin-arm64|win32-x64)-update\.zip)|update-(?:darwin-arm64|win32-x64)\.(?:json|sig))$/;
const artifacts = (receipt) => [
  receipt.artifact,
  ...(receipt.updateArtifacts || []),
];
const sumsName = "SHA256SUMS.txt";

export function githubClient(token, fetcher = fetch) {
  const base = `https://api.github.com/repos/${repository}`;
  async function request(
    url,
    { method = "GET", body, binary = false, allow404 = false } = {},
  ) {
    assert.ok(
      url.startsWith(`${base}/`) ||
        url.startsWith(`https://uploads.github.com/repos/${repository}/`),
      "Unexpected GitHub endpoint",
    );
    const response = await fetcher(url, {
      method,
      redirect: "follow",
      signal: AbortSignal.timeout(180000),
      headers: {
        Accept: binary
          ? "application/octet-stream"
          : "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Passport-local-release",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined
          ? {
              "Content-Type": Buffer.isBuffer(body)
                ? "application/octet-stream"
                : "application/json",
            }
          : {}),
      },
      ...(body !== undefined
        ? { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) }
        : {}),
    });
    if (allow404 && response.status === 404) return null;
    assert.ok(response.ok, `GitHub ${method} failed (${response.status})`);
    if (response.status === 204) return null;
    return binary ? Buffer.from(await response.arrayBuffer()) : response.json();
  }
  return {
    getTag: (tag) => request(`${base}/git/ref/tags/${encodeURIComponent(tag)}`),
    getTagObject: (sha) => request(`${base}/git/tags/${sha}`),
    getRelease: (tag) =>
      request(`${base}/releases/tags/${encodeURIComponent(tag)}`, {
        allow404: true,
      }),
    getAssets: async (id) => {
      const assets = [];
      for (let page = 1; page <= 10; page++) {
        const items = await request(
          `${base}/releases/${id}/assets?per_page=100&page=${page}`,
        );
        assets.push(...items);
        if (items.length < 100) return assets;
      }
      throw new Error("Too many release assets");
    },
    download: (asset) =>
      request(`${base}/releases/assets/${asset.id}`, { binary: true }),
    create: (data) =>
      request(`${base}/releases`, { method: "POST", body: data }),
    update: (id, data) =>
      request(`${base}/releases/${id}`, { method: "PATCH", body: data }),
    remove: (id) =>
      request(`${base}/releases/assets/${id}`, { method: "DELETE" }),
    renameAsset: (id, name) =>
      request(`${base}/releases/assets/${id}`, {
        method: "PATCH",
        body: { name },
      }),
    upload: (release, name, bytes) =>
      request(
        `${release.upload_url.replace(/\{.*$/, "")}?name=${encodeURIComponent(name)}`,
        { method: "POST", body: bytes },
      ),
  };
}

export async function tagCommit(client, tag) {
  let { object } = await client.getTag(tag);
  for (let depth = 0; object.type === "tag" && depth < 5; depth++)
    object = (await client.getTagObject(object.sha)).object;
  assert.equal(object.type, "commit", "Release tag must resolve to a commit");
  return object.sha;
}

export async function publicationPlan(
  client,
  receipts,
  { replaceWindowsIcon = false } = {},
) {
  assert.ok(receipts.length, "At least one verification receipt is required");
  const { version, source } = receipts[0];
  assert.equal(
    new Set(receipts.map((receipt) => receipt.target)).size,
    receipts.length,
    "Duplicate platform receipts",
  );
  for (const receipt of receipts) {
    assert.equal(
      receipt.version,
      version,
      "All installers must have one version",
    );
    assert.equal(
      receipt.source.commit,
      source.commit,
      "All installers must come from one source commit",
    );
  }
  const tag = `v${version}`;
  const releaseCommit = await tagCommit(client, tag);
  const initialWindows = receipts.every(usesInitialWindowsSource);
  const sourceException = initialWindows
    ? initialWindowsRelease
    : receipts.every(usesWindows135Source)
      ? windows135Release
      : receipts.length === 1
        ? windowsBackfillSource(receipts[0])
        : undefined;
  if (replaceWindowsIcon) {
    assert.ok(
      initialWindows && receipts.length === 1,
      "Icon replacement is only authorized for Windows x64 1.1.1",
    );
    assert.equal(
      await tagCommit(client, initialWindowsRelease.sourceTag),
      windowsIconReplacement.previousCommit,
      "Original Windows source tag changed",
    );
  }
  const sourceTag = replaceWindowsIcon
    ? windowsIconReplacement.sourceTag
    : sourceException
      ? sourceException.sourceTag
      : tag;
  if (sourceException)
    assert.equal(
      releaseCommit,
      sourceException.releaseCommit,
      `Existing Mac ${version} tag changed; stop publication`,
    );
  assert.equal(
    sourceTag === tag ? releaseCommit : await tagCommit(client, sourceTag),
    source.commit,
    "Remote tag differs from the verified commit. Push the matching tag; never move an existing release tag.",
  );
  const release = await client.getRelease(tag);
  assert.ok(
    !release?.prerelease,
    "A stable release cannot update a prerelease",
  );
  const assets = release ? await client.getAssets(release.id) : [];
  if (sourceException) {
    assert.ok(
      release && !release.draft,
      `Windows ${version} must extend the existing public Mac release`,
    );
    const mac = assets.find(
      (asset) => asset.name === sourceException.macAsset.name,
    );
    for (const [key, value] of Object.entries(sourceException.macAsset))
      assert.equal(
        mac?.[key],
        value,
        `Existing Mac ${version} installer changed; stop publication`,
      );
  }
  assert.equal(
    new Set(assets.map((asset) => asset.name)).size,
    assets.length,
    "Duplicate remote asset names",
  );
  const installers = assets.filter((asset) =>
    installerPattern.test(asset.name),
  );
  const entries = new Map();
  for (const asset of installers) {
    assert.ok(
      asset.name.startsWith(`Passport-${version}-`) ||
        /^update-(darwin-arm64|win32-x64)\.(json|sig)$/.test(asset.name),
      "Unexpected installer version on release",
    );
    assert.equal(
      asset.state,
      "uploaded",
      `Remote asset is incomplete: ${asset.name}`,
    );
    assert.match(
      asset.digest || "",
      /^sha256:[a-f0-9]{64}$/,
      `Remote asset digest missing: ${asset.name}`,
    );
    entries.set(asset.name, asset.digest.slice(7));
  }
  const existingSums = assets.find((asset) => asset.name === sumsName);
  let oldSums;
  if (existingSums) {
    oldSums = await client.download(existingSums);
    const seen = new Set();
    for (const line of oldSums
      .toString("utf8")
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)) {
      const match = /^([a-f0-9]{64}) {2}(\S+)$/.exec(line);
      assert.ok(match && !seen.has(match[2]), "Malformed remote checksums");
      assert.equal(
        entries.get(match[2]),
        match[1],
        "Existing checksum disagrees with its remote installer; investigate before publishing.",
      );
      seen.add(match[2]);
    }
  }
  const uploads = [];
  const replacements = [];
  for (const receipt of receipts) {
    for (const artifact of artifacts(receipt)) {
      const existing = assets.find((asset) => asset.name === artifact.name);
      if (existing) {
        if (
          replaceWindowsIcon &&
          existing.digest !== `sha256:${artifact.sha256}`
        ) {
          for (const [key, value] of Object.entries(
            windowsIconReplacement.asset,
          ))
            assert.equal(
              existing[key],
              value,
              "Published Windows installer differs from the explicitly approved replacement",
            );
          replacements.push(existing);
          uploads.push(artifact.name);
        } else {
          assert.equal(
            existing.digest,
            `sha256:${artifact.sha256}`,
            `An installer with different bytes already exists: ${artifact.name}`,
          );
          assert.equal(
            existing.size,
            artifact.bytes,
            "Remote installer size differs",
          );
        }
      } else uploads.push(artifact.name);
      entries.set(artifact.name, artifact.sha256);
    }
  }
  const sums = Buffer.from(
    [...entries]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, digest]) => `${digest}  ${name}\n`)
      .join(""),
  );
  const updateSums = !oldSums?.equals(sums);
  assert.ok(
    !release?.immutable || (!uploads.length && !updateSums),
    "This release is immutable; use a new version.",
  );
  return {
    tag,
    sourceTag,
    releaseCommit,
    release,
    assets,
    uploads,
    sums,
    existingSums,
    updateSums,
    replacements,
  };
}

export async function replaceVerifiedInstaller({
  root,
  client,
  release,
  receipt,
  old,
  bytes,
  originalAssets,
}) {
  const { artifact } = receipt;
  let asset;
  const oldBytes = await client.download(old);
  assert.equal(
    sha256(oldBytes),
    old.digest.slice(7),
    "Previous installer backup hash differs",
  );
  const backupDirectory = path.join(
    root,
    "release/packages",
    `v${receipt.version}`,
    "github",
    receipt.target,
  );
  await fs.mkdir(backupDirectory, { recursive: true });
  const backup = path.join(backupDirectory, old.name);
  try {
    await fs.writeFile(backup, oldBytes, { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    assert.equal(
      sha256(await fs.readFile(backup)),
      old.digest.slice(7),
      "Previous installer archive conflict",
    );
  }
  await writeJSON(path.join(backupDirectory, "artifact.json"), {
    createdAt: new Date().toISOString(),
    purpose: "superseded-public-installer",
    source: "github",
    sourceCommit: windowsIconReplacement.previousCommit,
    dirty: false,
    platform: receipt.target,
    status: "download-verified",
    asset: old,
    sha256: old.digest.slice(7),
  });
  // Verify the complete replacement before removing the public filename.
  const stagingName = `${artifact.name}.icon-fix-${artifact.sha256.slice(0, 12)}.pending`;
  const stagedExisting = (await client.getAssets(release.id)).find(
    (item) => item.name === stagingName,
  );
  const staged =
    stagedExisting || (await client.upload(release, stagingName, bytes));
  assert.equal(
    sha256(await client.download(staged)),
    artifact.sha256,
    "Staged installer download hash differs",
  );
  const beforeSwap = await client.getAssets(release.id);
  for (const original of originalAssets) {
    const current = beforeSwap.find((item) => item.id === original.id);
    for (const key of ["id", "name", "size", "digest", "state", "updated_at"])
      assert.equal(
        current?.[key],
        original[key],
        "Release changed before installer replacement",
      );
  }
  await client.remove(old.id);
  try {
    asset = await client.renameAsset(staged.id, artifact.name);
  } catch (error) {
    // Preserve the known public bytes if promotion of the staged file fails.
    const afterFailure = await client.getAssets(release.id);
    if (!afterFailure.some((item) => item.name === old.name))
      await client.upload(release, old.name, oldBytes);
    throw error;
  }

  return asset;
}

export async function publishVerified({
  root,
  receipts,
  client,
  execute = false,
  replaceWindowsIcon = false,
}) {
  const state = await sourceState(root);
  const filenames = [];
  for (const receipt of receipts)
    filenames.push(await validateReceipt(root, receipt, state));
  const plan = await publicationPlan(client, receipts, { replaceWindowsIcon });
  const summary = {
    mode: execute ? "publish" : "dry-run",
    tag: plan.tag,
    sourceCommit: state.commit,
    sourceTag: plan.sourceTag,
    releaseCommit: plan.releaseCommit,
    targets: receipts.map((receipt) => receipt.target),
    upload: plan.uploads,
    replace: plan.replacements.map(({ id, name, digest }) => ({
      id,
      name,
      digest,
    })),
    preserve: plan.assets
      .filter(
        (asset) =>
          asset.name !== sumsName &&
          !plan.replacements.some((old) => old.id === asset.id),
      )
      .map((asset) => asset.name),
    updateChecksums: plan.updateSums,
    createDraft: !plan.release,
    publishDraft: !plan.release || plan.release.draft,
  };
  if (!execute) return summary;
  // Recheck immediately before the first remote mutation; never rebuild here.
  for (const receipt of receipts) await validateReceipt(root, receipt);
  let release =
    plan.release ||
    (await client.create({
      tag_name: plan.tag,
      target_commitish: state.commit,
      name: `Passport ${receipts[0].version}`,
      generate_release_notes: true,
      draft: true,
      prerelease: false,
    }));
  for (let index = 0; index < receipts.length; index++) {
    const receipt = receipts[index];
    for (const artifact of artifacts(receipt)) {
      // Buffer the exact verified bytes, so a concurrent file edit cannot alter
      // the bytes being streamed into GitHub after the final hash check.
      const bytes = await fs.readFile(
        artifact === receipt.artifact
          ? filenames[index]
          : await releasePath(root, artifact.path),
      );
      assert.equal(
        sha256(bytes),
        artifact.sha256,
        "Installer changed before upload",
      );
      const old = plan.replacements.find((item) => item.name === artifact.name);
      let asset;
      if (old)
        asset = await replaceVerifiedInstaller({
          root,
          client,
          release,
          receipt,
          old,
          bytes,
          originalAssets: plan.assets,
        });
      else
        asset = plan.uploads.includes(artifact.name)
          ? await client.upload(release, artifact.name, bytes)
          : plan.assets.find((item) => item.name === artifact.name);
      assert.equal(
        sha256(await client.download(asset)),
        artifact.sha256,
        "Uploaded installer download hash differs",
      );
    }
  }
  // Detect simultaneous platform publishers before touching shared checksums.
  const current = await client.getAssets(release.id);
  const expectedNames = new Set([
    ...plan.assets
      .filter((asset) => installerPattern.test(asset.name))
      .map((asset) => asset.name),
    ...receipts.flatMap((receipt) =>
      artifacts(receipt).map((artifact) => artifact.name),
    ),
  ]);
  const currentNames = current
    .filter((asset) => installerPattern.test(asset.name))
    .map((asset) => asset.name);
  assert.deepEqual(
    [...currentNames].sort(),
    [...expectedNames].sort(),
    "Another publisher changed this release; rerun the plan before updating checksums.",
  );
  for (const asset of plan.assets) {
    if (plan.replacements.some((old) => old.id === asset.id)) continue;
    const unchanged = current.find((item) => item.name === asset.name);
    for (const key of ["id", "name", "size", "digest", "state", "updated_at"])
      assert.equal(
        unchanged?.[key],
        asset[key],
        "A remote asset changed during publication; retry after reviewing the release.",
      );
  }
  if (plan.updateSums) {
    if (plan.existingSums) await client.remove(plan.existingSums.id);
    const asset = await client.upload(release, sumsName, plan.sums);
    assert.equal(
      sha256(await client.download(asset)),
      sha256(plan.sums),
      "Checksum download differs",
    );
  }
  // A failed upload leaves a resumable draft (or preserves existing installers).
  // A retry reconstructs checksums from verified GitHub asset digests.
  for (const receipt of receipts) await validateReceipt(root, receipt);
  assert.equal(
    await tagCommit(client, plan.sourceTag),
    state.commit,
    "Remote tag changed during publication; keep the draft and investigate.",
  );
  assert.equal(
    await tagCommit(client, plan.tag),
    plan.releaseCommit,
    "Existing release tag changed during publication",
  );
  if (release.draft)
    release = await client.update(release.id, {
      draft: false,
      make_latest: "true",
    });
  return {
    ...summary,
    status: "published-and-download-verified",
    url: release.html_url,
    finishedAt: new Date().toISOString(),
  };
}

export function publicationToken() {
  const configured = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (configured) return configured;
  try {
    return execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 30000,
    }).trim();
  } catch {
    return undefined;
  }
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(
      "npm run release:publish -- --manifest release/checks/<run>/verification.json [--manifest <other-platform>] [--execute] [--replace-windows-icon]\nDefault: read-only GitHub plan. --replace-windows-icon is the explicitly approved Windows x64 1.1.1 icon fix only. Never rebuilds, pushes source, or creates/moves tags.",
    );
    return;
  }
  assert.ok(
    !options.preview && !options.desktop && !options["mac-keychain-batch"],
    "--preview and --desktop belong to release:verify, not release:publish",
  );
  assert.ok(
    options.manifests.length,
    "Pass --manifest release/checks/<run>/verification.json",
  );
  const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
  if (options.execute) {
    // Recheck the public advisories even for an older, already verified build.
    const args = [
      "audit",
      "--include=dev",
      "--package-lock-only",
      "--audit-level=high",
    ];
    if (process.env.npm_execpath)
      execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
        cwd: root,
        stdio: "inherit",
      });
    else
      execFileSync("npm", args, {
        cwd: root,
        stdio: "inherit",
        shell: process.platform === "win32",
      });
  }
  const receipts = await Promise.all(
    options.manifests.map(async (file) =>
      JSON.parse(await fs.readFile(path.resolve(file), "utf8")),
    ),
  );
  const token = publicationToken();
  assert.ok(
    !options.execute || token,
    "Authenticate with gh auth login or provide GH_TOKEN before --execute",
  );
  await withReleaseLock(root, async () => {
    const result = await publishVerified({
      root,
      receipts,
      client: githubClient(token),
      execute: options.execute,
      replaceWindowsIcon: Boolean(options["replace-windows-icon"]),
    });
    console.log(JSON.stringify(result, null, 2));
    if (options.execute) {
      for (const receipt of receipts) {
        const directory = path.join(
          root,
          "release/packages",
          `v${receipt.version}`,
          "local",
          receipt.target,
          ...(options["replace-windows-icon"]
            ? [`icon-fix-${receipt.source.commit.slice(0, 7)}`]
            : []),
        );
        await fs.mkdir(directory, { recursive: true });
        for (const artifact of artifacts(receipt)) {
          const destination = path.join(directory, artifact.name);
          // Preserve any existing local package with a different provenance.
          try {
            await fs.copyFile(
              path.join(root, artifact.path),
              destination,
              (await import("node:fs")).constants.COPYFILE_EXCL,
            );
          } catch (error) {
            if (error.code !== "EEXIST") throw error;
            assert.equal(
              sha256(await fs.readFile(destination)),
              artifact.sha256,
              "Package archive conflict; published installer is unchanged",
            );
          }
        }
        await writeJSON(path.join(directory, "artifact.json"), {
          createdAt: new Date().toISOString(),
          purpose: "published-local-release",
          source: "local",
          sourceCommit: receipt.source.commit,
          dirty: false,
          platform: receipt.target,
          status: "success",
          artifact: receipt.artifact,
          updateArtifacts: receipt.updateArtifacts,
          publication: result,
        });
      }
      if (result.status === "published-and-download-verified") {
        // Cleanup cannot invalidate a release that is already public.
        try {
          console.log("Review files", await reviewFiles(root, "clean"));
        } catch (error) {
          console.warn("Review files need manual cleanup:", error.message);
        }
      }
    }
  });
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
