import { lstat, opendir } from "node:fs/promises";
import path from "node:path";

const unsafe = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u;

// Only the authenticated shell chooses the root. The renderer supplies a
// literal draft, never an absolute directory or a command to evaluate.
async function fileSuffix(cwd: string, word: string, signal: AbortSignal) {
  const parts = word.split("/");
  const prefix = parts.pop()!;
  if (
    prefix.length < 2 ||
    parts.length > 8 ||
    parts.some((part) => !part || part === "..") ||
    !path.isAbsolute(cwd) ||
    cwd.startsWith("\\\\")
  )
    return;
  let directory = cwd;
  for (const part of parts) {
    if (part === ".") continue;
    directory = path.join(directory, part);
    if (signal.aborted || !(await lstat(directory)).isDirectory()) return;
  }
  // Do not queue a recursive search or buffer an entire large directory.
  let remaining = 2048;
  const entries = await opendir(directory);
  for await (const entry of entries) {
    if (signal.aborted || --remaining < 0) return;
    if (!entry.name.startsWith(prefix) || unsafe.test(entry.name)) continue;
    const tail = entry.name.slice(prefix.length);
    if (!tail && !entry.isDirectory()) continue;
    const escaped = tail.replace(/[^\p{L}\p{M}\p{N}._+/-]/gu, "\\$&");
    return escaped + (entry.isDirectory() ? "/" : "");
  }
}

// One prompt's context lives only in main, never in scrollback, activity
// records, snapshots, or the renderer's bootstrap document.
export class ReadlineSuggestions {
  private readonly history: string[] = [];
  private readonly commands: string[];
  private pending?: AbortController;
  constructor(
    private readonly cwd: string,
    raw: string,
  ) {
    const [commands, history = ""] = raw.split("\x1f", 2);
    this.commands = commands.split("\n").filter((s) => /^[\w.+-]+$/.test(s));
    // HISTTIMEFORMAT is empty in the prompt hook. Ignore multi-line entries
    // entirely instead of suggesting a partial command.
    for (const line of history.replace(/\r?\n$/, "").split(/\r?\n/)) {
      const match = /^ *\d+[ *] (.*)$/.exec(line);
      if (match) this.history.push(match[1]);
      else if (this.history.length) this.history[this.history.length - 1] = "";
    }
    this.history.reverse();
  }

  cancel() {
    this.pending?.abort();
    this.pending = undefined;
  }

  async lookup(draft: string): Promise<string | undefined> {
    this.cancel();
    if (
      draft.length < 2 ||
      draft.length > 1024 ||
      unsafe.test(draft) ||
      /^\s/.test(draft)
    )
      return;
    const previous = this.history.find(
      (s) =>
        s.length > draft.length &&
        s.length <= 1024 &&
        !unsafe.test(s) &&
        s.startsWith(draft),
    );
    if (previous) return previous.slice(draft.length);
    if (!/^[\p{L}\p{M}\p{N}_.+ /-]+$/u.test(draft)) return;
    const word = draft.slice(draft.lastIndexOf(" ") + 1);
    if (word.length < 2) return;
    if (word === draft && !word.includes("/")) {
      return this.commands
        .find((s) => s.length > word.length && s.startsWith(word))
        ?.slice(word.length);
    }
    const request = (this.pending = new AbortController());
    const deadline = setTimeout(() => request.abort(), 200);
    try {
      const suffix = await fileSuffix(this.cwd, word, request.signal);
      if (!request.signal.aborted) return suffix;
    } catch {
      // Missing, inaccessible or disappearing paths simply have no hint.
    } finally {
      clearTimeout(deadline);
      if (this.pending === request) this.pending = undefined;
    }
  }
}
