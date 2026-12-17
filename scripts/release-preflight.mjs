import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { git, repository, sourceState } from "./release-core.mjs";
import { publicationToken } from "./release-publish.mjs";
import { preflightUpdate } from "./update-package.mjs";

export async function checkPublicationAccess(
  token,
  origin,
  version,
  fetcher = fetch,
  run = execFileSync,
) {
  assert.ok(
    token,
    "Authenticate with gh auth login or provide GH_TOKEN before release",
  );
  assert.ok(
    ["https://github.com/", "git@github.com:", "ssh://git@github.com/"].some(
      (prefix) =>
        [prefix + repository, prefix + repository + ".git"].includes(origin),
    ),
    "Check the GitHub push destination for origin",
  );
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const result = await fetcher(`https://api.github.com/repos/${repository}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "User-Agent": "Passport-local-release",
    },
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  assert.ok(result.ok, `GitHub authentication failed (${result.status})`);
  assert.equal(
    (await result.json()).permissions?.push,
    true,
    "No GitHub repository push access",
  );
  // Exercise Git's own credential mechanism without creating any ref.
  try {
    run(
      "git",
      [
        "push",
        "--dry-run",
        "--no-verify",
        "origin",
        `HEAD:refs/tags/v${version}`,
      ],
      { stdio: "ignore", timeout: 60000, windowsHide: true },
    );
  } catch {
    throw new Error(
      "Git push dry-run failed. Check Git authentication and the remote tag.",
    );
  }
}

async function main() {
  if (process.argv.includes("--help")) {
    console.log(
      "npm run release:preflight  (publishing machine only, checks GitHub access and Git push --dry-run)",
    );
    return;
  }
  assert.equal(process.argv.length, 2, "Unexpected preflight arguments");
  const root = fileURLToPath(new URL("..", import.meta.url));
  process.chdir(root);
  const state = await sourceState(root);
  assert.ok(
    !state.dirty,
    "Commit the release candidate before checking publication access",
  );
  const { version } = JSON.parse(await fs.readFile("package.json", "utf8"));
  const updates = await preflightUpdate(process.env);
  await checkPublicationAccess(
    publicationToken(),
    git(root, "remote", "get-url", "--push", "--all", "origin"),
    version,
  );
  console.log(
    `[local release] v${version} ${state.commit}: GitHub repository access and Git dry-run passed, updates=${updates}. No refs or releases changed.`,
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
