// Test the production Group's storage boundary with a real, expendable macOS
// keychain. The Electron safeStorage test for the login keychain is separate.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { expect } from "@playwright/test";
import { Group } from "./group.cjs";

// Only operate on the newly created private keychain. Never use the default
// keychain or change its lock state. Only the fixture file holds test records.
const keychain = `import ctypes as c, pathlib, sys, json, os
request=json.load(sys.stdin)
cmd=request["cmd"]
root=pathlib.Path.cwd()
assert root.name.startswith('lab-keychain-') and root.stat().st_uid==os.getuid()
assert (root.stat().st_mode&0o077)==0 and str(root.stat().st_ino)==request["rootInode"]
file=root/'fixture.keychain-db'
assert not file.is_symlink()
sec=c.CDLL('/System/Library/Frameworks/Security.framework/Security')
def check(rc):
 if rc: raise Exception("Private keychain OSStatus %d" % rc)
check(sec.SecKeychainSetUserInteractionAllowed(False))
ref=c.c_void_p()
password=request["password"].encode()
if cmd=='create':
 assert not file.exists()
 check(sec.SecKeychainCreate(bytes(file),len(password),password,False,None,c.byref(ref)))
else:
 assert file.is_file() and file.stat().st_nlink==1 and file.stat().st_uid==os.getuid()
 check(sec.SecKeychainOpen(bytes(file),c.byref(ref)))
assert ref.value
service=b'PassportLab'
slot=request["slot"].encode()
if cmd=='delete':check(sec.SecKeychainDelete(ref))
elif cmd=='lock':check(sec.SecKeychainLock(ref))
elif cmd=='unlock':check(sec.SecKeychainUnlock(ref,len(password),password,True))
elif cmd=='status':
 status=c.c_uint32()
 check(sec.SecKeychainGetStatus(ref,c.byref(status)))
 print(int(bool(status.value&1)))
elif cmd=='put':
 value=request["value"].encode()
 check(sec.SecKeychainAddGenericPassword(ref,len(service),service,len(slot),slot,len(value),value,None))
elif cmd=='get':
 length=c.c_uint32()
 value=c.c_void_p()
 check(sec.SecKeychainFindGenericPassword(ref,len(service),service,len(slot),slot,c.byref(length),c.byref(value),None))
 sys.stdout.buffer.write(c.string_at(value,length.value))
 sec.SecKeychainItemFreeContent(None,value)
`;

export async function privateKeychainTrial(dir, invite) {
  assert.equal(process.platform, "darwin");
  const root = await fs.mkdtemp(path.join(dir, "lab-keychain-"));
  const password = randomBytes(32).toString("hex");
  const original = () =>
    execFileSync("/usr/bin/security", ["list-keychains"], { encoding: "utf8" });
  const searchList = original();
  // Security.framework replaces the file when an item is written.
  const rootInode = (await fs.stat(root, { bigint: true })).ino.toString();
  let created = false;
  const run = (cmd, slot = "", value = "") =>
    execFileSync("/usr/bin/python3", ["-c", keychain], {
      cwd: root,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 8000,
      input: JSON.stringify({
        cmd,
        password: cmd === "create" || cmd === "unlock" ? password : "",
        rootInode,
        slot,
        value,
      }),
    });
  const vault = {
    isEncryptionAvailable: () => run("status").trim() === "1",
    encryptString(value) {
      const slot = randomBytes(24).toString("hex");
      run("put", slot, value);
      return Buffer.from(slot);
    },
    decryptString(ref) {
      return run("get", ref.toString());
    },
  };
  const clients = [],
    signals = [];
  const open = (name) => {
    const g = new Group(
      path.join(root, name),
      vault,
      () => {},
      (s) => signals.push(s),
    );
    clients.push(g);
    return g;
  };
  try {
    run("create");
    created = true;
    run("unlock");
    assert(vault.isEncryptionAvailable());
    const a = open("Mac"),
      b = open("Peer");
    a.join(invite, "Mac");
    await expect.poll(() => a.snapshot().status).toBe("온라인");
    b.join(invite, "Peer");
    await expect.poll(() => a.snapshot().requests.length).toBe(1);
    a.manage("approve", b.id);
    await expect.poll(() => a.available(b.id) && b.available(a.id)).toBe(true);
    const file = path.join(root, "Mac");
    const ref = await fs.readFile(file);
    assert(JSON.parse(vault.decryptString(ref)).id === a.id);
    run("lock");
    assert(!vault.isEncryptionAvailable());
    assert.throws(
      () => vault.decryptString(ref),
      /Private keychain OSStatus -(25293|25308)/,
    );
    const sid = randomBytes(32).toString("base64url");
    const sdp = "m=application 9 UDP/DTLS/SCTP webrtc-datachannel";
    a.signal(b.id, sid, "offer", sdp);
    await expect.poll(() => signals.length).toBe(1);
    b.signal(a.id, sid, "answer", sdp);
    await expect.poll(() => signals.length).toBe(2);
    a.signal(b.id, sid, "close", "");
    await expect.poll(() => signals.length).toBe(3);
    assert.equal(signals[2].type, "close");
    assert.equal(signals[2].sdp, "");
    assert(signals.every((s) => s.sid === sid));
    assert.throws(
      () => a.setOptions(true, { ...a.power, ac: "off" }),
      /OS 보안 저장소/,
    );
    assert.equal(a.power.ac, "always");
    a.stop();
    const restart = open("Mac");
    restart.start();
    assert(!restart.id && !restart.receiving && restart.snapshot().registered);
    assert.match(restart.snapshot().status, /기기 키를 읽지 못했습니다/);
    assert(ref.equals(await fs.readFile(file)));
    run("unlock");
    restart.start();
    assert.equal(restart.id, a.id);
    await expect.poll(() => restart.available(b.id)).toBe(true);
    console.log(
      "PASS private keychain: warm signed offer/answer/close, locked read and change denied, registration retained, restart after unlock",
    );
  } finally {
    for (const g of clients) g.stop();
    if (created) run("delete");
    assert(original() === searchList, "User keychain list changed");
  }
}
