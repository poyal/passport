import type {
  Calls,
  Endpoint,
  FileEntry,
  TransferJob,
} from "../../shared/model";
import { safeName } from "../../shared/remote-file";
import type { Client } from "./client";

type Channel = ReturnType<Client["fileChannel"]>;
type Request = Channel["peer"];
type Batch = Calls["transfer.add"]["input"] & { base: string };
type Progress = (bytes: number, total: number) => void;
type Listing = Calls["files.list"]["output"];
const here = (id: string) => id.startsWith("here:");
// macOS may return decomposed Korean names for files written from Windows.
// Treat equivalent spellings as a collision before publishing the file.
const nameKey = (name: string) => name.normalize("NFC").toLowerCase();
const child = (folder: string, name: string) =>
  (folder.startsWith("/")
    ? folder.replace(/\/$/, "") + "/"
    : folder.replace(/[\\/]$/, "") + "\\") + safeName(name);

function check(signal: AbortSignal) {
  if (signal.aborted) throw Error("전송이 취소되었습니다.");
}

// Each side holds one Exchange. The receiver only publishes the complete file.
// A picker may be cancelled before either end has opened its temporary file.
async function copyStream(
  read: Request,
  write: Request,
  sourceName: string | undefined,
  targetName: string | undefined,
  progress: Progress,
  signal: AbortSignal,
) {
  check(signal);
  const source = await read("file.start", { name: sourceName, write: false });
  if (!source) {
    if (sourceName !== undefined) throw Error("원본 파일을 열 수 없습니다.");
    return;
  }
  let finished = false;
  let target;
  try {
    check(signal);
    if (!Number.isSafeInteger(source.size) || source.size < 0)
      throw Error("파일 크기를 확인하세요.");
    target = await write("file.start", {
      name: targetName ?? sourceName ?? safeName(source.name),
      size: source.size,
      write: true,
    });
    if (!target) {
      if (targetName !== undefined) throw Error("대상 파일을 열 수 없습니다.");
      return;
    }
    let offset = 0;
    while (offset < source.size) {
      check(signal);
      const part = await read("file.part", { token: source.token, offset });
      check(signal);
      const ack = await write("file.part", {
        token: target.token,
        offset,
        data: part.data,
      });
      if (
        !Number.isSafeInteger(part.offset) ||
        ack.offset !== part.offset ||
        part.offset <= offset ||
        part.offset > source.size
      )
        throw Error("파일 크기가 일치하지 않습니다.");
      offset = part.offset;
      progress(offset, source.size);
    }
    check(signal);
    await read("file.end", { token: source.token, offset });
    finished = true;
    check(signal);
    await write("file.end", { token: target.token, offset });
    target = undefined;
  } finally {
    if (target)
      await write("file.abort", { token: target.token }).catch(() => {});
    if (!finished)
      await read("file.abort", { token: source.token }).catch(() => {});
  }
}

type Task = {
  job: TransferJob;
  base: string;
  abort: AbortController;
  // Only resume directories created by this very transfer. An unrelated
  // directory with the same name still obeys the user's conflict policy.
  published: Map<string, string>;
};

export class OrbitFiles {
  private endpoints = new Map<string, Endpoint>();
  private work = new Map<string, Task>();
  private running = false;
  private closed = false;
  private picker?: AbortController;
  constructor(
    private channel: Channel,
    private update: (jobs: TransferJob[]) => void,
  ) {}

  private endpoint(id: string) {
    const endpoint = this.endpoints.get(id);
    if (!endpoint || this.closed) throw Error("파일 위치를 다시 연결하세요.");
    return endpoint;
  }
  async connect(host: string, previous?: string) {
    if (previous && this.inUse(previous))
      throw Error("전송이 끝난 뒤 위치를 변경하세요.");
    const local = host === "here";
    const ep: Endpoint | undefined = local
      ? await this.channel.local("folder.pick", {})
      : await this.channel.peer("files.connect", {
          hostId: host === "local" ? null : host,
        });
    if (!ep) return;
    if (
      typeof ep.id !== "string" ||
      here(ep.id) !== local ||
      this.endpoints.has(ep.id)
    )
      throw Error("파일 연결 정보를 확인할 수 없습니다.");
    if (!local && ep.protocol === "local") ep.label = "원격지 PC";
    this.endpoints.set(ep.id, ep);
    if (previous) {
      try {
        await this.close(previous);
      } catch (e) {
        await this.close(ep.id).catch(() => {});
        throw e;
      }
    }
    if (this.closed) {
      await this.close(ep.id).catch(() => {});
      return;
    }
    return ep;
  }
  private inUse(id: string) {
    return (
      !!this.picker ||
      [...this.work.values()].some(
        ({ job }) =>
          (job.state === "running" || job.state === "queued") &&
          (job.source === id || job.destination === id),
      )
    );
  }
  async close(id: string) {
    if (!this.endpoints.has(id)) return;
    // Keep the old endpoint usable if the peer is still transferring.
    if (here(id)) await this.channel.local("folder.close", { id });
    else await this.channel.peer("files.close", { id });
    this.endpoints.delete(id);
  }
  async list(id: string, path: string, recursive = false): Promise<Listing> {
    this.endpoint(id);
    return here(id)
      ? this.channel.local("folder.list", { id, path, recursive })
      : this.channel.peer("files.list", { id, path, recursive });
  }
  async action(input: Calls["files.action"]["input"]) {
    this.endpoint(input.id);
    if (this.inUse(input.id) && input.action !== "mkdir")
      throw Error("전송이 끝난 뒤 파일을 변경하세요.");
    if (here(input.id)) {
      const { id, paths, action, name } = input;
      await this.channel.local("folder.create", {
        id,
        path: paths[0],
        action,
        name,
      });
    } else await this.channel.peer("files.action", input);
  }
  private stream(id: string, path: string): Request {
    this.endpoint(id);
    return here(id)
      ? (kind, data) => this.channel.local(kind, { ...data, folder: id, path })
      : (kind, data) => this.channel.peer(kind, { ...data, id, path });
  }
  async quick(
    id: string,
    path: string,
    name: string | undefined,
    progress: Progress,
    abort: AbortController,
  ) {
    if (
      this.running ||
      this.picker ||
      here(id) ||
      this.endpoint(id).protocol !== "local"
    )
      throw Error("기기 간 전송이 끝난 뒤 다시 시도하세요.");
    this.picker = abort;
    try {
      const peer = this.stream(id, path);
      await copyStream(
        name ? peer : this.channel.local,
        name ? this.channel.local : peer,
        name,
        undefined,
        progress,
        abort.signal,
      );
    } finally {
      this.picker = undefined;
    }
  }
  async add(input: Batch, published = new Map<string, string>()) {
    const { base, ...request } = input;
    const source = this.endpoint(input.source),
      dest = this.endpoint(input.destination);
    if (!here(source.id) && !here(dest.id)) {
      await this.channel.peer("transfer.add", request);
      return;
    }
    if (
      source.protocol !== "local" ||
      dest.protocol !== "local" ||
      source.id === dest.id
    )
      throw Error(
        "이 기기와 서버 사이에 파일을 옮기려면 원격지 PC를 경유하세요.",
      );
    if (input.conflict === "overwrite")
      throw Error("기기 간 직접 전송은 기존 파일을 덮어쓸 수 없습니다.");
    if (this.picker) throw Error("파일 선택 전송을 먼저 마쳐 주세요.");
    const job: TransferJob = {
      ...request,
      id: "direct:" + crypto.randomUUID(),
      state: "queued",
      bytes: 0,
      total: 0,
      files: 0,
      skipped: 0,
      speed: 0,
    };
    this.work.set(job.id, {
      job,
      base,
      published,
      abort: new AbortController(),
    });
    this.notify();
    void this.pump();
  }
  private notify() {
    if (!this.closed)
      this.update([...this.work.values()].map(({ job }) => ({ ...job })));
  }
  async cancel(id: string) {
    const task = this.work.get(id);
    if (!task) return this.channel.peer("transfer.cancel", { id });
    task.abort.abort();
    if (task.job.state === "queued") task.job.state = "cancelled";
    this.notify();
  }
  async retry(id: string) {
    const task = this.work.get(id);
    if (!task) return this.channel.peer("transfer.retry", { id });
    if (!["cancelled", "error"].includes(task.job.state)) return;
    const { source, destination, target, paths, conflict } = task.job;
    await this.add(
      {
        source,
        destination,
        target,
        paths,
        conflict,
        base: task.base,
      },
      new Map(task.published),
    );
  }
  dispose() {
    this.closed = true;
    this.picker?.abort();
    for (const item of this.work.values()) item.abort.abort();
    for (const id of this.endpoints.keys()) void this.close(id).catch(() => {});
    this.endpoints.clear();
  }
  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      for (const task of this.work.values()) {
        const { job, abort } = task;
        if (this.closed) break;
        if (job.state !== "queued") continue;
        job.state = "running";
        this.notify();
        try {
          await this.copy(task);
          task.published.clear();
          job.state = "completed";
        } catch (e) {
          job.state = abort.signal.aborted ? "cancelled" : "error";
          if (job.state === "error")
            job.error = e instanceof Error ? e.message : "전송 실패";
        }
        job.speed = 0;
        this.notify();
      }
    } finally {
      this.running = false;
    }
  }
  private async copy({ job, base, abort: { signal }, published }: Task) {
    const { source, destination } = job;
    const selected = new Set(job.paths);
    const { entries } = await this.list(source, base);
    const roots = entries.filter((e) => selected.has(e.path));
    if (!roots.length || roots.length !== selected.size)
      throw Error("원본 목록이 변경되었습니다. 새로고침 후 다시 선택하세요.");
    let last = performance.now(),
      bytes = 0;
    const visit = async (
      from: string,
      to: string,
      items: FileEntry[],
      depth: number,
    ): Promise<void> => {
      check(signal);
      if (depth > 128) throw Error("폴더 깊이 제한을 초과했습니다.");
      const known = new Map(
        (await this.list(destination, to)).entries.map((e) => [
          nameKey(e.name),
          e.kind,
        ]),
      );
      check(signal);
      for (const item of items) {
        check(signal);
        if (item.kind === "link") {
          job.skipped++;
          continue;
        }
        const name = safeName(item.name);
        const key = child(from, name);
        const previous = published.get(key);
        const resume =
          previous !== undefined && known.get(nameKey(previous)) === item.kind;
        if (resume && item.kind === "file") {
          job.skipped++;
          continue;
        }
        let out = resume ? previous : name;
        if (!resume && known.has(nameKey(name))) {
          if (job.conflict === "skip") {
            job.skipped++;
            continue;
          }
          const index = item.kind === "file" ? name.lastIndexOf(".") : -1;
          const stem = index > 0 ? name.slice(0, index) : name,
            ext = index > 0 ? name.slice(index) : "";
          let n = 1;
          while (known.has(nameKey(out)))
            out = safeName(stem + " (" + n++ + ")" + ext);
        }
        known.set(nameKey(out), item.kind);
        if (item.kind === "directory") {
          const children = await this.list(source, key, true);
          check(signal);
          if (!resume)
            await this.action({
              id: destination,
              action: "mkdir",
              paths: [to],
              name: out,
            });
          published.set(key, out);
          await visit(key, child(to, out), children.entries, depth + 1);
        } else {
          const before = job.bytes;
          await copyStream(
            this.stream(source, from),
            this.stream(destination, to),
            name,
            out,
            (done, size) => {
              job.bytes = before + done;
              job.total = before + size;
              const now = performance.now();
              if (now - last >= 120) {
                job.speed = ((job.bytes - bytes) * 1000) / (now - last);
                last = now;
                bytes = job.bytes;
                this.notify();
              }
            },
            signal,
          );
          published.set(key, out);
          job.files++;
          this.notify();
        }
      }
    };
    await visit(base, job.target, roots, 0);
  }
}
