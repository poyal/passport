import { build } from "esbuild";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  absWorkingDir: here,
  entryPoints: ["web/app.jsx"],
  bundle: true,
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  outfile: "assets/app.js",
  assetNames: "fonts/[name]-[hash]",
  loader: { ".woff2": "file", ".woff": "file" },
  target: ["safari17", "chrome120"],
});
await fs.copyFile(
  path.join(here, "web/index.html"),
  path.join(here, "assets/index.html"),
);
await fs.cp(path.join(here, "assets"), path.join(here, "wails/assets"), {
  recursive: true,
});
