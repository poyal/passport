import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";

export const appId = "io.passport.desktop";

// Dot overrides make electron-builder load a named file as a parent. The
// package.json ad-hoc identity would then override the selected Developer ID.
export function builderConfigArgs(developerId, build) {
  return developerId
    ? ["--config", "electron-builder.mac-signed.cjs"]
    : [
        "--config.electronDist=node_modules/electron/dist",
        `--config.directories.output=${build}`,
      ];
}

export function signingMode(env) {
  const mode = env.PASSPORT_MAC_SIGNING ?? "developer-id";
  assert.ok(
    ["developer-id", "ad-hoc"].includes(mode),
    "Unknown PASSPORT_MAC_SIGNING",
  );
  return mode;
}

export function macSigning(env, preview = false) {
  if (preview || signingMode(env) === "ad-hoc") return { mode: "ad-hoc" };
  const certificate = env.CSC_NAME?.trim();
  const match = /^Developer ID Application: [^\r\n]+ \(([A-Z0-9]{10})\)$/.exec(
    certificate,
  );
  assert.ok(
    match,
    "Set CSC_NAME to the full Developer ID Application identity from security find-identity -v -p codesigning",
  );
  const teamId = match[1];
  if (env.APPLE_TEAM_ID)
    assert.equal(teamId, env.APPLE_TEAM_ID, "Unexpected Apple team");
  const profile = env.APPLE_KEYCHAIN_PROFILE;
  assert.ok(
    profile?.trim() && !/[\r\n]/.test(profile),
    "Set APPLE_KEYCHAIN_PROFILE to the saved notarytool profile",
  );
  for (const key of [
    "APPLE_ID",
    "APPLE_APP_SPECIFIC_PASSWORD",
    "APPLE_API_KEY",
    "APPLE_API_KEY_ID",
    "APPLE_API_ISSUER",
    "APPLE_KEYCHAIN",
    "CSC_LINK",
    "CSC_KEY_PASSWORD",
  ]) {
    assert.ok(!env[key], `Unset ${key} for local Keychain signing`);
  }
  return { mode: "developer-id", teamId };
}

export function developerRequirement(teamId, application = true) {
  assert.match(teamId, /^[A-Z0-9]{10}$/);
  return [
    ...(application ? [`identifier "${appId}"`] : []),
    "anchor apple generic",
    "certificate 1[field.1.2.840.113635.100.6.2.6] exists",
    "certificate leaf[field.1.2.840.113635.100.6.1.13] exists",
    `certificate leaf[subject.OU] = "${teamId}"`,
  ].join(" and ");
}

export function checkIdentity(list, certificate) {
  const matches = list
    .split(/\r?\n/)
    .filter((line) => line.trimEnd().endsWith(`"${certificate}"`));
  assert.equal(
    matches.length,
    1,
    "Expected exactly one valid Developer ID Application identity with a private key",
  );
}

export function checkMacTools(signing, env) {
  const read = (tool, args) =>
    execFileSync(tool, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 15000,
    });
  checkIdentity(
    read("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"]),
    env.CSC_NAME.trim(),
  );
  for (const tool of ["notarytool", "stapler"])
    read("/usr/bin/xcrun", ["--find", tool]);
  if (env.PASSPORT_UPDATE_PREVIOUS_APP) {
    const previous = env.PASSPORT_UPDATE_PREVIOUS_APP;
    const result = spawnSync("/usr/bin/codesign", ["-dv", previous], {
      encoding: "utf8",
      timeout: 15000,
    });
    assert.equal(result.status, 0, "Cannot inspect previous Mac signature");
    // The first signed release can migrate from the last ad-hoc version.
    if (!/^Signature=adhoc$/m.test(result.stderr))
      read("/usr/bin/codesign", [
        "--verify",
        "-R=" + developerRequirement(signing.teamId),
        previous,
      ]);
  }
}

export function checkNotaryProfile(profile) {
  // Never print the team submission history, credentials or child error output.
  const result = spawnSync(
    "/usr/bin/xcrun",
    [
      "notarytool",
      "history",
      "--keychain-profile",
      profile,
      "--output-format",
      "json",
    ],
    {
      stdio: "ignore",
      timeout: 90000,
    },
  );
  assert.equal(
    result.status,
    0,
    "Check notarytool profile access, login session and Apple connectivity",
  );
}

export async function notarizeDmg(command, installer, profile) {
  await command(
    "dmg-notary",
    "/usr/bin/xcrun",
    [
      "notarytool",
      "submit",
      installer,
      "--keychain-profile",
      profile,
      "--wait",
    ],
    { timeout: 30 * 60 * 1000 },
  );
  await command("dmg-staple", "/usr/bin/xcrun", [
    "stapler",
    "staple",
    installer,
  ]);
}

export const macSigningChecks = [
  "dmg-signature",
  "dmg-ticket",
  "app-signature",
  "app-ticket",
  "app-gatekeeper",
];

export async function verifyDeveloperId(command, signing, installer, app) {
  for (const [target, file] of [
    ["dmg", installer],
    ["app", app],
  ]) {
    const requirement = developerRequirement(signing.teamId, target === "app");
    await command(`${target}-signature`, "/usr/bin/codesign", [
      "--verify",
      "--strict",
      "-R=" + requirement,
      file,
    ]);
    await command(`${target}-ticket`, "/usr/bin/xcrun", [
      "stapler",
      "validate",
      file,
    ]);
  }
  await command("app-gatekeeper", "/usr/sbin/spctl", [
    "--assess",
    "--type",
    "execute",
    "--verbose=2",
    app,
  ]);
}

export function assertSigningEvidence(receipt, mode) {
  const signing = receipt.macSigning;
  assert.equal(signing?.mode, mode, "Mac signing mode mismatch");
  if (mode === "ad-hoc") return;
  assert.match(signing.teamId, /^[A-Z0-9]{10}$/);
  assert.equal(signing.appId, appId);
  assert.equal(
    signing.installerSha256,
    receipt.artifact.sha256,
    "Mac signature evidence is for a different DMG",
  );
  const id = receipt.artifact.path.split("/").at(-2);
  for (const check of macSigningChecks) {
    const log = `release/checks/${id}/${check}.log`;
    assert.equal(
      receipt.evidence.filter((e) => e.path === log).length,
      1,
      `Missing Mac verification evidence for ${check}`,
    );
  }
}
