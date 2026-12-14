import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  copyFileSync,
  chmodSync,
  readdirSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const arch = process.env.PASSPORT_TARGET_ARCH || process.arch;
const platform = process.env.PASSPORT_TARGET_PLATFORM || process.platform;
const targets = {
  "darwin-arm64": "aarch64-apple-darwin",
  "win32-x64": "x86_64-pc-windows-msvc",
};
const target = targets[`${platform}-${arch}`];
if (!target) throw new Error(`Unsupported helper target: ${platform}-${arch}`);
const cargo = process.env.PASSPORT_CARGO || "cargo";
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const appVersion =
  process.env.PASSPORT_BUILD_CHANNEL === "dev"
    ? version.replace(/-dev$/, "") + "-dev"
    : version;
const result = spawnSync(
  cargo,
  [
    "build",
    "--locked",
    "--release",
    "--manifest-path",
    "native/helper/Cargo.toml",
    "--target",
    target,
  ],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      PASSPORT_APP_VERSION: appVersion,
    },
  },
);
if (result.error || result.status)
  throw new Error(
    `Rust helper build failed: ${result.error || result.status}. Install the stable Rust toolchain and target.`,
  );
const name = platform === "win32" ? "passport-helper.exe" : "passport-helper";
const directory = `resources/terminal/helper/${platform}-${arch}`;
mkdirSync(directory, { recursive: true });
// Node-API keeps this module independent of the Electron V8 ABI. Load it
// only from the app's own resources, never the caller's working directory.
if (platform !== process.platform)
  throw new Error("OS authentication must be built on the target OS.");
const require = createRequire(import.meta.url);
const auth = spawnSync(
  process.execPath,
  [require.resolve("node-gyp/bin/node-gyp.js"), "rebuild", "--arch=" + arch],
  { cwd: "native/owner-auth", stdio: "inherit", windowsHide: true },
);
if (auth.error || auth.status !== 0)
  throw auth.error || new Error("OS authentication module build failed");
copyFileSync(
  "native/owner-auth/build/Release/passport_auth.node",
  path.join(directory, "passport_auth.node"),
);
copyFileSync(
  path.join("native/helper/target", target, "release", name),
  path.join(directory, name),
);
if (platform !== "win32") chmodSync(path.join(directory, name), 0o755);
// Native launchers preserve shell startup/argument rules while reporting the
// authenticated outer AI run, even when notifications and resume are disabled.
for (const agent of ["codex", "claude"]) {
  const launcher = path.join(
    directory,
    agent + (platform === "win32" ? ".exe" : ""),
  );
  copyFileSync(path.join(directory, name), launcher);
  if (platform !== "win32") chmodSync(launcher, 0o755);
}
writeFileSync(
  path.join(directory, "passport-agent-launchers.json"),
  JSON.stringify({ format: "passport-agent-launchers", version: 1 }),
);
const cli = platform === "win32" ? "passport.exe" : "passport";
copyFileSync(
  path.join("native/helper/target", target, "release", cli),
  path.join(directory, cli),
);
if (platform !== "win32") chmodSync(path.join(directory, cli), 0o755);
const updater =
  platform === "win32" ? "passport-updater.exe" : "passport-updater";
copyFileSync(
  path.join("native/helper/target", target, "release", updater),
  path.join(directory, updater),
);
if (platform !== "win32") chmodSync(path.join(directory, updater), 0o755);
const metadata = spawnSync(
  cargo,
  [
    "metadata",
    "--locked",
    "--format-version",
    "1",
    "--manifest-path",
    "native/helper/Cargo.toml",
  ],
  { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
);
if (metadata.status !== 0)
  throw new Error("Cannot collect native helper license metadata");
const licenses = path.join(directory, "licenses");
mkdirSync(licenses, { recursive: true });
const dependencies = [];
for (const dependency of JSON.parse(metadata.stdout).packages.filter(
  (p) => p.source,
)) {
  dependencies.push(
    `| ${dependency.name} | ${dependency.version} | ${dependency.license || "See license file"} |`,
  );
  const source = path.dirname(dependency.manifest_path);
  for (const file of readdirSync(source).filter((f) =>
    /^(license|copying|copyright|notice)(\.|-|$)/i.test(f),
  )) {
    try {
      copyFileSync(
        path.join(source, file),
        path.join(licenses, `${dependency.name}-${dependency.version}-${file}`),
      );
    } catch {
      /* directories are not license texts */
    }
  }
}
writeFileSync(
  path.join(licenses, "DEPENDENCIES.md"),
  `# Passport native helper dependencies\n\n| Package | Version | License |\n| --- | --- | --- |\n${dependencies.join("\n")}\n`,
);
