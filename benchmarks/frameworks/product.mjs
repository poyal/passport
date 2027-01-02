import { closeCleanly } from "../../tests/fixtures/electron-exit.ts";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { electron } from "../../scripts/e2e-electron.mjs";
const here = path.dirname(fileURLToPath(import.meta.url)),
  win = process.platform === "win32";
const exe = process.env.PASSPORT_E2E_EXECUTABLE;
if (!exe || !path.isAbsolute(exe))
  throw Error("Set PASSPORT_E2E_EXECUTABLE to the 1.4.1 release");
process.env.PASSPORT_E2E_MODE = "passive";
const output = path.resolve(
  process.env.PASSPORT_LAB_RESULTS ||
    path.join(here, "../../release/checks/frameworks"),
);
const dir = path.join(
  output,
  "product-" + new Date().toISOString().replace(/[:.]/g, "-"),
);
await fs.mkdir(dir, { recursive: true });
console.log(dir);
async function memory(app) {
  return app.evaluate(({ app }) =>
    app
      .getAppMetrics()
      .map((p) => ({
        type: p.type,
        bytes: p.memory.workingSetSize * 1024,
        cpu: p.cpu.percentCPUUsage,
      })),
  );
}
for (let i = 0; i < 10; i++) {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), "passport-product-"));
  let app;
  try {
    const started = Date.now();
    app = await electron.launch({
      executablePath: exe,
      args: [],
      env: { PASSPORT_DATA_DIR: data },
    });
    const version = await app.evaluate(({ app }) => app.getVersion());
    if (version !== "1.4.1") throw Error("Unexpected version " + version);
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "호스트", exact: true }).waitFor();
    const windowMs = Date.now() - started,
      empty = await memory(app);
    const id = await page.evaluate(
      async ({ win, data }) => {
        const api = window.passport,
          boot = await api.call("bootstrap", undefined);
        Object.assign(boot.document.settings.terminal, {
          shell: win ? "cmd" : "zsh",
          cwd: data,
          profileIds: [],
        });
        await api.call("save", boot.document);
        const target = await api.call("terminal.create", undefined),
          next = await api.call("bootstrap", undefined);
        const work = next.document.workspaces.find(
          (w) => w.id === target.workspaceId,
        );
        await api.call("session.connect", {
          id: target.paneId,
          hostId: work.root.hostId,
        });
        return target.paneId;
      },
      { win, data },
    );
    await page.evaluate(
      async ({ id, win }) => {
        const api = window.passport;
        await new Promise((resolve, reject) => {
          let tail = "";
          const timer = setTimeout(() => {
            off();
            reject(Error("shell echo timed out"));
          }, 30000);
          const off = api.onEvent((e) => {
            if (e.kind === "output" && e.id === id) {
              tail = (tail + e.data).slice(-4096);
              if (tail.includes("LOCAL_READY")) {
                clearTimeout(timer);
                off();
                resolve();
              }
            }
          });
          api
            .call("session.input", {
              id,
              data: win
                ? "echo LOCAL^_READY\r"
                : "printf 'LOCAL%sREADY\\n' _\r",
            })
            .catch((e) => {
              clearTimeout(timer);
              off();
              reject(e);
            });
        });
      },
      { id, win },
    );
    const shellMs = Date.now() - started;
    await new Promise((r) => setTimeout(r, 5000));
    const local = await memory(app);
    await fs.appendFile(
      path.join(dir, "startup.jsonl"),
      JSON.stringify({
        round: i + 1,
        version,
        platform: process.platform,
        windowMs,
        shellMs,
        empty,
        local,
      }) + "\n",
    );
    console.log(i + 1, shellMs);
  } finally {
    if (app) {
      await closeCleanly(app);
    }
    await fs.rm(data, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  }
}
