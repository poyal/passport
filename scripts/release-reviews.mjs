import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

// A filename can identify a review candidate, never authorize removal.
const review = /^Passport-[A-Za-z0-9._-]+\.(?:html|png|txt|zip|cmd|ps1)$/i;
async function fingerprint(file) {
  const stat = await fs.lstat(file, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n) return;
  const sha = createHash("sha256");
  for await (const bytes of (await fs.open(file, "r")).createReadStream())
    sha.update(bytes);
  return [
    stat.dev,
    stat.ino,
    stat.birthtimeNs,
    stat.mtimeNs,
    sha.digest("hex"),
  ].join("/");
}

export async function reviewFiles(root, action = "list", names = []) {
  const parent = path.dirname(await fs.realpath(root));
  const directory = path.join(root, "release");
  const registry = path.join(directory, "review-files.json");
  const files = (await fs.readdir(parent, { withFileTypes: true }))
    .filter((e) => e.isFile() && review.test(e.name))
    .map((e) => e.name);
  if (action === "list") return { remaining: files };
  if (!["track", "clean"].includes(action))
    throw Error("Expected list, track or clean");
  if (action === "track") await fs.mkdir(directory, { recursive: true });
  for (const [target, kind] of [
    [directory, "isDirectory"],
    [registry, "isFile"],
  ]) {
    const st = await fs.lstat(target).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (st && (!st[kind]() || (kind === "isFile" && st.nlink !== 1)))
      throw Error("Unsafe review registry");
  }
  const records = JSON.parse(
    await fs.readFile(registry, "utf8").catch((e) => {
      if (e.code === "ENOENT") return "{}";
      throw e;
    }),
  );
  const removed = [];
  if (action === "track") {
    if (!names.length)
      throw Error("Specify individual, disposable project files");
    for (const name of names) {
      if (!files.includes(name))
        throw Error("Expected a regular review file in the project parent");
      const file = path.join(parent, name);
      const id = await fingerprint(file);
      if (!id) throw Error("Cannot track a linked file");
      records[file] = id;
    }
  } else {
    for (const name of files) {
      const file = path.join(parent, name);
      if (!Object.hasOwn(records, file) || typeof records[file] !== "string")
        continue;
      if ((await fingerprint(file)) !== records[file]) continue;
      await fs.unlink(file);
      removed.push(name);
    }
    // A changed, renamed or absent file needs a fresh, explicit decision.
    if (Object.keys(records).length) await fs.unlink(registry);
  }
  if (action === "track")
    await fs.writeFile(registry, JSON.stringify(records), { mode: 0o600 });
  return { removed, remaining: files.filter((f) => !removed.includes(f)) };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  console.log(
    await reviewFiles(
      fileURLToPath(new URL("..", import.meta.url)),
      process.argv[2],
      process.argv.slice(3),
    ),
  );
