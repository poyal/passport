import fs from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import { build as vite } from "vite";
import { guideArtifact } from "./guide.mjs";
import { prepareShell } from "../../../scripts/prepare-shell.mjs";

// Build from the repository root into a NEW disposable directory. Production
// bundles never import the sharing hook or the test controller.
const out = path.resolve(process.argv[2]);
const product = process.argv[3] === "--product";
const guide = product ? await guideArtifact() : undefined;
await fs.mkdir(out);
if (product) {
  const module = path.join(
    "resources",
    "terminal",
    "helper",
    process.platform + "-" + process.arch,
    "passport_auth.node",
  );
  await fs.mkdir(path.dirname(path.join(out, module)), { recursive: true });
  await fs.copyFile(module, path.join(out, module));
}
const test = path.resolve("tests/e2e/remote-workspace");
const pkg = JSON.parse(await fs.readFile("package.json", "utf8"));
await fs.writeFile(
  path.join(out, "package.json"),
  JSON.stringify({
    name: pkg.name,
    version: pkg.version,
    main: pkg.main,
    type: "module",
  }),
);
const external = [
  "electron",
  "better-sqlite3",
  "node-pty",
  "basic-ftp",
  "ssh2",
  "font-list",
];
for (const target of ["main", "preload"]) {
  await build({
    entryPoints: [`src/${target}/index.ts`],
    platform: "node",
    format: "cjs",
    bundle: true,
    external,
    outfile: path.join(out, "dist", target, "index.cjs"),
  });
}
await vite({
  plugins: product
    ? []
    : [
        {
          name: "one-pane-lan-trial",
          transform(code, id) {
            if (id.replaceAll("\\", "/").endsWith("/src/renderer/main.tsx"))
              return (
                code + '\nimport "../../tests/e2e/remote-workspace/host.mjs";'
              );
          },
        },
      ],
  build: { outDir: path.join(out, "dist/renderer") },
  logLevel: "warn",
});
if (!product) {
  await build({
    entryPoints: [path.join(test, "viewer.mjs")],
    bundle: true,
    outfile: path.join(out, "viewer.js"),
    platform: "browser",
    format: "iife",
  });
  await fs.copyFile(
    path.join(test, "viewer.html"),
    path.join(out, "viewer.html"),
  );
} else {
  for (const name of [
    "live-host.mjs",
    "keychain.mjs",
    "private-keychain.mjs",
    "keychain-entry.cjs",
  ])
    await fs.copyFile(path.join(test, name), path.join(out, name));
  await fs.writeFile(
    path.join(out, "claude-host.sh"),
    (await fs.readFile(path.join(test, "claude-host.sh"), "utf8")).replaceAll(
      "\r\n",
      "\n",
    ),
  );
  await build({
    entryPoints: ["src/main/remote/group.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: path.join(out, "group.cjs"),
  });
  await fs.copyFile(guide, path.join(out, "guide.cjs"));
}
await fs.copyFile(
  path.join(test, "fixture.mjs"),
  path.join(out, "fixture.mjs"),
);
await build({
  entryPoints: [
    path.join(test, product ? "product-station.mjs" : "station.mjs"),
  ],
  bundle: true,
  platform: "node",
  packages: "external",
  format: "esm",
  outfile: path.join(out, "station.mjs"),
});
// These fixtures are shared across OSes, even when built on Windows.
await prepareShell("darwin");
for (const name of ["editing", "autosuggestions"]) {
  await fs.cp(
    path.join("resources/terminal", name),
    path.join(out, "resources/terminal", name),
    { recursive: true },
  );
}
