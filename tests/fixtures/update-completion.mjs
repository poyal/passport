import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// The updated application and the updater are separate processes. The latter
// owns the lock until the final journal entry and backup cleanup are finished.
export async function verifyUpdateCompletion(transaction, timeout = 10_000) {
  const deadline = performance.now() + timeout;
  const lock = path.join(transaction, "lock");
  for (;;) {
    try {
      await fs.access(lock);
    } catch (error) {
      if (error.code === "ENOENT") break;
      throw error;
    }
    assert.ok(performance.now() < deadline, "Updater did not release its lock");
    await delay(100);
  }
  const journal = await fs.readFile(
    path.join(transaction, "journal.jsonl"),
    "utf8",
  );
  const last = JSON.parse(journal.trimEnd().split("\n").at(-1));
  assert.equal(last.state, "complete", "Update did not commit");
  await assert.rejects(fs.access(path.join(transaction, "error.txt")), {
    code: "ENOENT",
  });
}
