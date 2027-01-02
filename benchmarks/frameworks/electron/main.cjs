const { app, BrowserWindow, ipcMain } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const pty = require("node-pty");
const cfg = JSON.parse(process.env.PASSPORT_LAB_CONFIG);
const sessions = new Map();
let win;
app.setPath("userData", process.env.PASSPORT_LAB_PROFILE);
function open(id, kind) {
  if (!Number.isInteger(id) || id < 0 || id >= 16 || sessions.has(id))
    throw Error("invalid session");
  let source, write, stop, resize;
  if (kind === "ssh") {
    const [bin, ...args] = cfg.ssh;
    const child = spawn(bin, args, {
      stdio: ["pipe", "pipe", "inherit"],
      windowsHide: true,
    });
    source = child.stdout;
    child.on("error", (e) => source.destroy(e));
    write = (text) =>
      new Promise((resolve, reject) =>
        child.stdin.write(text, (e) => (e ? reject(e) : resolve())),
      );
    const finished = new Promise((resolve) => child.once("close", resolve));
    stop = () => {
      child.stdin.destroy();
      child.kill();
      source.destroy();
      return finished;
    };
  } else if (["local", "interactive"].includes(kind)) {
    const [bin, ...args] = kind === "local" ? cfg.local : cfg.interactive;
    const term = pty.spawn(bin, args, {
      name: "xterm-256color",
      cols: 80,
      rows: 24,
      encoding: null,
    });
    source = new Readable({
      read() {
        term.resume();
      },
    });
    term.onData((bytes) => {
      if (!source.push(Buffer.from(bytes))) term.pause();
    });
    const finished = new Promise((resolve) =>
      term.onExit(() => {
        source.push(null);
        resolve();
      }),
    );
    write = (text) => term.write(text);
    resize = (cols, rows) => term.resize(cols, rows);
    stop = () => {
      term.kill();
      term.resume();
      source.destroy();
      return finished;
    };
  } else throw Error("invalid transport");
  const iterator = source[Symbol.asyncIterator]();
  sessions.set(id, { iterator, write, resize, stop, left: Buffer.alloc(0) });
}
const ops = {
  config: () => process.env.PASSPORT_LAB_CONFIG,
  open,
  async read(id) {
    const s = sessions.get(id);
    if (!s.left.length) {
      let item;
      try {
        item = await s.iterator.next();
      } catch (error) {
        if (sessions.get(id) !== s) return "";
        throw error;
      }
      if (item.done) return "";
      s.left = Buffer.from(item.value);
    }
    const chunk = s.left.subarray(0, 32768);
    s.left = s.left.subarray(chunk.length);
    return chunk.toString("base64");
  },
  write: (id, text) => sessions.get(id).write(text),
  resize: (id, c, r) => sessions.get(id).resize(c, r),
  close(id) {
    const s = sessions.get(id);
    sessions.delete(id);
    return s?.stop();
  },
  report: (line) =>
    fs.appendFileSync(process.env.PASSPORT_LAB_LOG, line + "\n"),
  quit: () => {
    setImmediate(() => app.quit());
  },
};
app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    useContentSize: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.removeMenu();
  ipcMain.handle("bench", (e, op, ...args) => {
    if (e.senderFrame !== win.webContents.mainFrame || !Object.hasOwn(ops, op))
      throw Error("invalid call");
    return ops[op](...args);
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, "assets", "index.html"));
});
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  for (const id of sessions.keys()) ops.close(id);
});
