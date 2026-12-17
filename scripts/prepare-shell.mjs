import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import pin from "../resources/terminal/shell-manifest.json" with { type: "json" };

const files = ["zsh-autosuggestions.zsh", "LICENSE"];
const source = path.resolve(import.meta.dirname, "../resources/terminal");
const directory = (root) => path.join(root, "autosuggestions/vendor/zsh");
const maxBytes = 256 * 1024;

function valid(file, bytes) {
  return createHash("sha256").update(bytes).digest("hex") === pin.sha256[file];
}

async function cached(dir, file) {
  const target = path.join(dir, file);
  const stat = lstatSync(target, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isFile()) throw Error("Unexpected shell resource: " + target);
  return stat.size <= maxBytes && valid(file, await fs.readFile(target));
}

// Packaging checks the actual copied bytes and never repairs the finished app.
export async function verifyShell(root) {
  for (const file of files)
    if (!(await cached(directory(root), file)))
      throw Error("Missing or invalid shell resource (SHA-256): " + file);
}

async function download(file) {
  if (
    !/^https:\/\/raw\.githubusercontent\.com\/zsh-users\/zsh-autosuggestions\/[a-f0-9]{40}\/$/.test(
      pin.source,
    )
  )
    throw Error("Expected an immutable zsh-autosuggestions source URL");
  const response = await fetch(new URL(file, pin.source), {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error(file + " download failed: " + response.status);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes)
      throw Error(file + " exceeds the shell resource size limit");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!valid(file, bytes)) throw Error(file + " SHA-256 mismatch");
  return bytes;
}

export async function prepareShell(
  platform = process.env.PASSPORT_TARGET_PLATFORM || process.platform,
) {
  if (platform !== "darwin") return;
  const dir = directory(source);
  for (const parent of [
    path.join(source, "autosuggestions"),
    path.dirname(dir),
    dir,
  ]) {
    const stat = lstatSync(parent, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory())
      throw Error("Unexpected shell directory: " + parent);
    if (!stat) await fs.mkdir(parent, { recursive: true });
  }
  const updates = new Map();
  for (const file of files) {
    if (await cached(dir, file)) continue;
    if (process.env.npm_config_offline === "true")
      throw Error("Offline and missing verified shell resource: " + file);
    updates.set(file, await download(file));
  }
  if (!updates.size) return;
  // Verify both files before replacing either. A failed download leaves the
  // previous plugin intact and no partially written code can be sourced.
  const staging = await fs.mkdtemp(path.join(dir, ".prepare-"));
  try {
    for (const [file, bytes] of updates) {
      const staged = path.join(staging, file);
      await fs.writeFile(staged, bytes, { flag: "wx" });
      await fs.rename(staged, path.join(dir, file));
    }
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
  await verifyShell(source);
  console.log("Verified", pin.name, pin.version);
}

if (import.meta.main) await prepareShell(process.argv[2]);
