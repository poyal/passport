import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const bench = path.resolve(here, "../frameworks");
const root = path.resolve(bench, "../..");
async function observe(assets) {
  const file = path.join(assets, "index.html");
  const html = await fs.readFile(file, "utf8");
  assert(html.includes("</body>"));
  await fs.writeFile(file, html.replace("</body>", '<script src="./input-observer.js"></script></body>'));
  await fs.copyFile(path.join(here, "observe.js"), path.join(assets, "input-observer.js"));
}
export async function prepareWindowsIme(stacks, work) {
  const programs = new Map();
  for (const stack of stacks) {
    if (stack === "electron") {
      const target = path.join(work, "electron-app");
      await fs.cp(path.join(bench, "bin/electron/resources/app"), target, {recursive:true});
      await observe(path.join(target, "assets"));
      programs.set(stack, {exe:path.join(root, "node_modules/electron/dist/electron.exe"), args:[target]});
    } else if (stack === "wails") {
      const target = path.join(work, "wails");
      await fs.cp(path.join(bench, "wails"), target, {recursive:true});
      await observe(path.join(target, "assets"));
      const exe = path.join(work,"wails-ime.exe");
      execFileSync("go", ["build","-mod=readonly","-trimpath","-tags","desktop,production","-ldflags","-s -w -H windowsgui","-o",exe,"."], {cwd:target,stdio:"inherit"});
      programs.set(stack, {exe, args:[]});
    } else {
      const target = path.join(work, "tauri");
      await fs.cp(path.join(bench,"tauri"),target,{recursive:true,filter:(src) => !["gen","target"].includes(path.basename(src))});
      await fs.cp(path.join(bench,"assets"),path.join(work,"assets"),{recursive:true});
      await observe(path.join(work,"assets"));
      const cache = process.env.CARGO_TARGET_DIR || path.join(bench,"tauri/target");
      execFileSync("cargo",["build","--release","--locked"],{cwd:target,stdio:"inherit",env:{...process.env,CARGO_TARGET_DIR:cache}});
      const exe=path.join(work,"tauri-ime.exe");
      await fs.copyFile(path.join(cache,"release/passport-tauri-bench.exe"),exe);
      programs.set(stack,{exe, args:[]});
    }
  }
  return programs;
}
