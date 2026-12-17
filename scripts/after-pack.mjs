import path from "node:path";
import { access, readdir } from "node:fs/promises";
import { Arch } from "builder-util";
import { prepareWindowsPty } from "./prepare-node-pty.mjs";
import { patchPtyInput } from "./patch-pty-input.mjs";
import { verifyShell } from "./prepare-shell.mjs";

export default async function afterPack(context) {
  const resources = context.packager.getResourcesDir(context.appOutDir);
  const scripts =
    context.electronPlatformName === "win32"
      ? ["enable.bash", "powershell/enable.ps1", "powershell/PathPredictor.cs"]
      : ["enable.zsh"];
  if (context.electronPlatformName === "darwin")
    await verifyShell(path.join(resources, "terminal"));
  await Promise.all(
    scripts.map((script) =>
      access(path.join(resources, "terminal/autosuggestions", script)),
    ),
  );
  const destination = path.join(
    resources,
    "app.asar.unpacked/node_modules/node-pty",
  );
  if (context.electronPlatformName === "win32") {
    // Portable Git copies these files from the build PC on first Bash startup.
    const etc = path.join(
      resources,
      "terminal/runtime",
      Arch[context.arch],
      "etc",
    );
    for (const file of await readdir(etc)) {
      if (/^(hosts|networks|protocols|services)$/i.test(file))
        throw new Error(
          `Build machine file found in packaged Bash: etc/${file}`,
        );
    }
    await prepareWindowsPty(
      path.join(context.packager.projectDir, "node_modules/node-pty"),
      destination,
      Arch[context.arch],
    );
  }
  await patchPtyInput(destination);
}
