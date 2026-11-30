const fs = require("node:fs");
const path = require("node:path");
module.exports = async (context) => {
  const platform = context.electronPlatformName;
  const arch = require("builder-util").Arch[context.arch];
  if (!(
    (platform === "win32" && arch === "x64") ||
    (platform === "darwin" && arch === "arm64")
  ))
    throw new Error(`Unsupported package target: ${platform}-${arch}`);
  const { patchPtyInput } = await import("./patch-pty-input.mjs");
  await patchPtyInput(
    path.join(context.packager.projectDir, "node_modules/node-pty"),
  );
  const root = path.resolve("resources/terminal");
  for (const name of platform === "darwin" ? ["enable.zsh", "enable.bash"] : ["enable.bash", "enable.ps1"]) {
    fs.accessSync(path.join(root, "editing", name), fs.constants.R_OK);
  }
  const helper = path.join(
    root,
    "helper",
    `${platform}-${arch}`,
    platform === "win32" ? "passport-helper.exe" : "passport-helper",
  );
  if (!fs.existsSync(helper))
    throw new Error(
      `Build the ${platform}-${arch} native helper before packaging.`,
    );
  const cli = path.join(
    path.dirname(helper),
    platform === "win32" ? "passport.exe" : "passport",
  );
  if (
    !fs.existsSync(
      path.join(
        path.dirname(helper),
        platform === "win32" ? "passport-updater.exe" : "passport-updater",
      ),
    )
  )
    throw new Error(`Build the ${platform}-${arch} updater before packaging.`);
  if (!fs.existsSync(cli))
    throw new Error(
      `Build the ${platform}-${arch} Passport CLI before packaging.`,
    );
  for (const agent of ["codex", "claude"])
    if (
      !fs.existsSync(
        path.join(
          path.dirname(helper),
          agent + (platform === "win32" ? ".exe" : ""),
        ),
      )
    )
      throw new Error(
        `Build the ${platform}-${arch} AI launchers before packaging.`,
      );
  const launchers = JSON.parse(
    fs.readFileSync(
      path.join(path.dirname(helper), "passport-agent-launchers.json"),
      "utf8",
    ),
  );
  if (
    launchers.format !== "passport-agent-launchers" ||
    launchers.version !== 1
  )
    throw new Error("Invalid bundled AI launcher manifest");
  if (platform === "win32") {
    const pinned = JSON.parse(
      fs.readFileSync(path.join(root, "runtime-manifest.json")),
    );
    const runtime = path.join(root, "runtime", arch);
    const installed = JSON.parse(
      fs.readFileSync(path.join(runtime, "passport-runtime.json")),
    );
    if (
      installed.sha256 !== pinned.assets[arch].sha256 ||
      !fs.existsSync(path.join(runtime, "bin/bash.exe"))
    )
      throw new Error(
        `Run npm run prepare:runtime -- ${arch} before packaging.`,
      );
    if (
      !fs
        .readFileSync(
          path.join(runtime, "etc/profile.d/bash_profile.sh"),
          "utf8",
        )
        .includes("generation is intentionally disabled")
    )
      throw new Error("Portable Git home-file patch missing");
  }
};
