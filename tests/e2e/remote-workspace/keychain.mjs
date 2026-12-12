// Explicitly opt in on macOS. Use the real login keychain only if it is already
// locked in this launch session. Never lock, unlock or change any login keychain.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import electron from "electron";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { privateKeychainTrial } from "./private-keychain.mjs";

const probe = `import ctypes as c, pathlib, os, pwd
home=pathlib.Path(pwd.getpwuid(os.getuid()).pw_dir)
assert home==pathlib.Path.home()
sec=c.CDLL('/System/Library/Frameworks/Security.framework/Security')
assert sec.SecKeychainSetUserInteractionAllowed(False)==0
ref=c.c_void_p()
status=c.c_uint32()
assert sec.SecKeychainCopyDefault(c.byref(ref))==0
size=c.c_uint32(4096)
buff=c.create_string_buffer(size.value)
assert sec.SecKeychainGetPath(ref,c.byref(size),buff)==0
assert pathlib.Path(os.fsdecode(buff.value)).samefile(home/'Library/Keychains/login.keychain-db')
assert sec.SecKeychainGetStatus(ref,c.byref(status))==0
print(int(not(status.value&1)))`;
const locked = () =>
  execFileSync("/usr/bin/python3", ["-c", probe], {
    encoding: "utf8",
  }).trim() === "1";
assert.equal(process.platform, "darwin");
assert.equal(process.argv[2], "--locked-login");
assert(locked(), "Requires an already locked login keychain");
const port = Number(process.argv[3]);
assert(Number.isInteger(port) && port > 1024 && port < 65536);
const dir = await fs.mkdtemp(path.join(import.meta.dirname, "keychain-trial-"));
const guide = spawn(
  process.execPath,
  [
    path.join(import.meta.dirname, "guide.cjs"),
    "127.0.0.1",
    String(port),
    path.join(dir, "guide"),
  ],
  {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, PASSPORT_BIND: "127.0.0.1" },
  },
);
const done = once(guide, "close");
let ran = false;
try {
  const input = createInterface({ input: guide.stdout });
  for await (const text of input) {
    if (!text.startsWith("passport1.")) continue;
    await privateKeychainTrial(dir, text);
    assert(locked());
    // Playwright unconditionally adds --use-mock-keychain on macOS. Launch
    // Electron itself without any test switches to exercise native safeStorage.
    const profile = path.join(dir, "profile");
    await fs.mkdir(profile);
    const result = execFileSync(
      electron,
      [path.join(import.meta.dirname, "keychain-entry.cjs")],
      {
        input: text,
        encoding: "utf8",
        env: { ...process.env, PASSPORT_DATA_DIR: profile },
        timeout: 25000,
      },
    );
    const native = JSON.parse(
      result.split("\n").find((line) => line.startsWith('{"native":')),
    );
    assert(native.native);
    const files = (await fs.readdir(profile)).filter((s) =>
      s.startsWith("remote-device.bin"),
    );
    console.log(
      JSON.stringify({
        ...native,
        locked: locked(),
        deviceFiles: files.length,
      }),
    );
    if (native.denied) {
      assert(!native.registered);
      assert.equal(files.length, 0);
    } else {
      assert(native.available && native.registered);
      assert.deepEqual(files, ["remote-device.bin"]);
    }
    ran = true;
    break;
  }
  assert(ran, "Loopback guide did not start");
} finally {
  guide.stdin.end("quit\n");
  await done;
  await fs.rm(dir, { recursive: true, force: true });
}
