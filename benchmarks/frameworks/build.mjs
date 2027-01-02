import { sourceDigest } from "./source.mjs";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
const here = path.dirname(fileURLToPath(import.meta.url)),
  root = path.resolve(here, "../.."),
  out = path.join(here, "bin");
const win = process.platform === "win32",
  mac = process.platform === "darwin";
if (!((win && process.arch === "x64") || (mac && process.arch === "arm64")))
  throw Error("Use native Windows x64 or macOS arm64");
function run(exe, args, cwd = here, extra = {}) {
  const r = spawnSync(exe, args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...extra },
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw Error(exe + " exited " + r.status);
}
const join = (...parts) => path.join(here, ...parts);
const exe = win ? ".exe" : "";
const source = await sourceDigest();
await import("./build-ui.mjs");
await fs.mkdir(out, { recursive: true });
await fs.mkdir(join("tauri/icons"), { recursive: true });
await fs.copyFile(
  path.join(root, "assets/app-icon.png"),
  join("tauri/icons/icon.png"),
);
if (win) {
  const icon =
    process.env.PASSPORT_LAB_ICON || path.join(root, "build/icon.ico");
  await fs.copyFile(icon, join("tauri/icons/icon.ico"));
}
const stacks = process.argv.slice(2);
if (!stacks.length) stacks.push("electron", "wails", "tauri");
const meta = {};
for (const stack of stacks) {
  const dest = path.join(out, stack);
  await fs.mkdir(dest, { recursive: true });
  let bin, resources, appRoot;
  if (stack === "electron") {
    const electron = path.join(root, "node_modules/electron/dist");
    appRoot = mac ? path.join(dest, "Electron.app") : dest;
    if (mac)
      await fs.cp(path.join(electron, "Electron.app"), appRoot, {
        recursive: true,
        verbatimSymlinks: true,
      });
    else await fs.cp(electron, dest, { recursive: true });
    resources = mac
      ? path.join(appRoot, "Contents/Resources")
      : path.join(dest, "resources");
    const app = path.join(resources, "app");
    await fs.mkdir(app, { recursive: true });
    await fs.cp(join("electron"), app, { recursive: true });
    await fs.cp(join("assets"), path.join(app, "assets"), { recursive: true });
    const module = path.join(root, "node_modules/node-pty"),
      pty = path.join(app, "node_modules/node-pty");
    for (const name of ["package.json", "lib", "LICENSE"]) {
      await fs.cp(path.join(module, name), path.join(pty, name), {
        recursive: true,
      });
    }
    const native = path.join(module, "build/Release");
    const target = path.join(pty, "build/Release");
    await fs.mkdir(target, { recursive: true });
    for (const file of await fs.readdir(native, { withFileTypes: true })) {
      if (
        (file.isFile() && /\.(node|dll|exe)$|^spawn-helper$/.test(file.name)) ||
        (file.isDirectory() && file.name === "conpty")
      )
        await fs.cp(
          path.join(native, file.name),
          path.join(target, file.name),
          { recursive: true },
        );
    }
    bin = win
      ? path.join(dest, "electron.exe")
      : path.join(appRoot, "Contents/MacOS/Electron");
  } else {
    appRoot = mac ? path.join(dest, "PassportLab.app") : dest;
    resources = mac
      ? path.join(appRoot, "Contents/Resources")
      : path.join(dest, "resources");
    bin = mac
      ? path.join(appRoot, "Contents/MacOS/PassportLab")
      : path.join(dest, "PassportLab.exe");
    await fs.mkdir(path.dirname(bin), { recursive: true });
    if (stack === "wails")
      run(
        "go",
        [
          "build",
          "-mod=readonly",
          "-trimpath",
          "-tags",
          "desktop,production",
          "-ldflags",
          win ? "-s -w -H windowsgui" : "-s -w",
          "-o",
          bin,
          ".",
        ],
        join("wails"),
      );
    else if (stack === "tauri") {
      run("cargo", ["build", "--release", "--locked"], join("tauri"));
      await fs.copyFile(
        join("tauri/target/release/passport-tauri-bench" + exe),
        bin,
      );
    } else throw Error("unknown stack " + stack);
    if (mac)
      await fs.writeFile(
        path.join(appRoot, "Contents/Info.plist"),
        '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>PassportLab</string><key>CFBundleIdentifier</key><string>io.passport.lab.' +
          stack +
          "</string><key>CFBundleName</key><string>PassportLab</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string><key>NSHighResolutionCapable</key><true/></dict></plist>",
      );
  }
  const bytes = async function size(dir) {
    let total = 0;
    for (const f of await fs.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) total += await size(p);
      else if (f.isFile()) total += (await fs.stat(p)).size;
    }
    return total;
  };
  const shellDir = path.join(resources, "terminal/runtime/x64");
  const previousShellBytes = win ? await bytes(shellDir).catch(() => 0) : 0;
  const baseBytes = (await bytes(appRoot)) - previousShellBytes;
  if (win) {
    const source =
      process.env.PASSPORT_LAB_RUNTIME ||
      path.join(root, "resources/terminal/runtime/x64");
    await fs.access(path.join(source, "bin/bash.exe"));
    const runtime = path.join(resources, "terminal/runtime/x64");
    await fs.mkdir(path.dirname(runtime), { recursive: true });
    await fs.cp(source, runtime, { recursive: true });
  }
  if (mac && stack === "electron")
    run("/usr/libexec/PlistBuddy", [
      "-c",
      "Set :CFBundleIdentifier io.passport.lab.electron",
      path.join(appRoot, "Contents/Info.plist"),
    ]);
  if (mac) run("codesign", ["--force", "--deep", "--sign", "-", appRoot]);
  const packagePath = path.join(
    out,
    "PassportLab-" + stack + (win ? ".exe" : ".dmg"),
  );
  if (mac)
    run("hdiutil", [
      "create",
      "-ov",
      "-quiet",
      "-format",
      "UDZO",
      "-srcfolder",
      dest,
      packagePath,
    ]);
  if (win) {
    const { getMakeNsisPath } =
      await import("app-builder-lib/out/toolsets/windows.js");
    const nsisTool = process.env.PASSPORT_LAB_MAKENSIS
      ? { path: process.env.PASSPORT_LAB_MAKENSIS }
      : await getMakeNsisPath();
    const nsis = path.join(out, stack + ".nsi");
    await fs.writeFile(
      nsis,
      [
        "Unicode true",
        'Name "Passport Lab ' + stack + '"',
        'OutFile "' + packagePath + '"',
        "RequestExecutionLevel user",
        'InstallDir "$LOCALAPPDATA\\PassportLab-' + stack + '"',
        "SetCompressor /SOLID lzma",
        "Page directory",
        "Page instfiles",
        "Section",
        'SetOutPath "$INSTDIR"',
        'File /r "' + dest + '\\*"',
        "SectionEnd",
      ].join("\r\n"),
    );
    run(nsisTool.path, ["/V2", nsis], here, nsisTool.env);
  }
  const digest = async (p) =>
    createHash("sha256")
      .update(await fs.readFile(p))
      .digest("hex");
  if ((await sourceDigest()) !== source)
    throw Error("Comparison sources changed during packaging; rebuild");
  meta[stack] = {
    source,
    bin: path.relative(out, bin),
    baseBytes,
    installedBytes: await bytes(appRoot),
    packageBytes: (await fs.stat(packagePath)).size,
    packageSha256: await digest(packagePath),
  };
  await fs.writeFile(
    path.join(out, stack + ".json"),
    JSON.stringify(meta[stack], null, 2),
  );
}
