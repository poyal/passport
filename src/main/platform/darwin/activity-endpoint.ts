import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ActivityEndpoint } from "../contracts";

export function createDarwinActivityEndpoint(
  root = os.tmpdir(),
): ActivityEndpoint {
  // Darwin's sockaddr_un has 104 bytes including the trailing NUL. Reserve
  // the six characters mkdtemp adds and count UTF-8 bytes, not JS characters.
  const fits = (prefix: string, name: string) =>
    Buffer.byteLength(path.join(root, prefix + "XXXXXX", name)) < 104;
  const [base, prefix, name] = fits("passport-events-", "events.sock")
    ? [root, "passport-events-", "events.sock"]
    : fits("pp-", "e")
      ? [root, "pp-", "e"]
      : ["/tmp", "passport-events-", "events.sock"];
  const directory = fs.mkdtempSync(path.join(base, prefix));
  try {
    fs.chmodSync(directory, 0o700);
  } catch (error) {
    fs.rmSync(directory, { recursive: true, force: true });
    throw error;
  }
  const address = path.join(directory, name);
  return {
    address,
    listening() {
      fs.chmodSync(address, 0o600);
    },
    dispose() {
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
}
