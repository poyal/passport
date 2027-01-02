import path from "node:path";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
export async function sourceDigest() {
  const hash = createHash("sha256");
  async function walk(dir) {
    for (const f of (await fs.readdir(dir, { withFileTypes: true })).sort(
      (a, b) => (a.name < b.name ? -1 : 1),
    )) {
      if (
        f.name.endsWith(".md") ||
        [
          "assets",
          "bin",
          "target",
          "gen",
          "icons",
          ".DS_Store",
          "__pycache__",
        ].includes(f.name)
      )
        continue;
      const p = path.join(dir, f.name);
      if (f.isDirectory()) await walk(p);
      else {
        hash.update(path.relative(here, p).split(path.sep).join("/"));
        hash.update("\0");
        hash.update((await fs.readFile(p, "utf8")).replaceAll("\r\n", "\n"));
        hash.update("\0");
      }
    }
  }
  hash.update(
    await fs
      .readFile(path.join(here, "../../package-lock.json"), "utf8")
      .then((v) => v.replaceAll("\r\n", "\n")),
  );
  await walk(here);
  return hash.digest("hex");
}
