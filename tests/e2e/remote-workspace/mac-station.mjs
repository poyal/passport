import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import readline from "node:readline";

// One request at a time per isolated Mac. User traffic takes the application's
// WebRTC path, never this SSH control connection.
export function macStation(host, macPath, macNode) {
  assert(
    /^[\w][\w.-]*$/.test(host) &&
      path.posix.isAbsolute(macPath) &&
      path.posix.isAbsolute(macNode),
  );
  const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
  const remoteDir = path.posix.dirname(macPath);
  const packaged = process.env.PASSPORT_MAC_E2E_EXECUTABLE;
  const executable = packaged
    ? " PASSPORT_E2E_EXECUTABLE=" + quote(path.posix.resolve(macPath, packaged))
    : "";
  const shell = `cd ${quote(remoteDir)} && export HOME=${quote(remoteDir + "/home")} TMPDIR=${quote(remoteDir + "/temp")} PATH=${quote(path.posix.dirname(macNode))}:/usr/bin:/bin:/usr/sbin:/sbin${executable} && exec ${quote(macNode)} ${quote(macPath + "/station.mjs")} --product-host`;
  const ssh = spawn(
    "ssh",
    [
      "-T",
      "-o",
      "BatchMode=yes",
      "-o",
      "StrictHostKeyChecking=yes",
      "-o",
      "ConnectTimeout=8",
      "-o",
      "UpdateHostKeys=no",
      "-o",
      "ClearAllForwardings=yes",
      "-o",
      "ForwardAgent=no",
      host,
      shell,
    ],
    { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] },
  );
  const exit = once(ssh, "close");
  const responses = readline
    .createInterface({ input: ssh.stdout })
    [Symbol.asyncIterator]();
  async function remote(name, value) {
    ssh.stdin.write(JSON.stringify({ name, value }) + "\n");
    let timer;
    const timedOut = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Mac trial timed out: " + name)),
        45000,
      );
    });
    try {
      for (;;) {
        const { value: line, done } = await Promise.race([
          responses.next(),
          timedOut,
        ]);
        if (done) throw new Error("Mac trial ended during " + name);
        if (!line.startsWith('{"ok":')) continue;
        const result = JSON.parse(line);
        if (!result.ok) throw new Error(name + ": " + result.error);
        return result.result;
      }
    } catch (error) {
      ssh.stdin.end();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  return { remote, ssh, exit };
}
