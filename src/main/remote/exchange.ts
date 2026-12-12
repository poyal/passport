import fs, { type FileHandle } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { windowsDeviceName } from "../../shared/share";

export function safeName(name: string) {
  if (
    typeof name !== "string" ||
    !name ||
    name.length > 220 ||
    /[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|[. ]$/.test(name) ||
    windowsDeviceName(name)
  )
    throw Error("기기 간 전송할 파일 이름을 확인하세요.");
  return name;
}
type State = {
  file: FileHandle;
  size: number;
  offset: number;
  token: string;
  target?: string;
  temp?: string;
};
const block = 192 * 1024;
// One outstanding block per direction. An interrupted upload never publishes a
// partial file. A link, unlike rename, cannot overwrite an existing destination.
export class Exchange {
  private state?: State;
  private timer?: NodeJS.Timeout;
  private busy = false;
  private disposed = false;
  constructor(private protect: (file: string) => Promise<void>) {}
  async execute(op: string, i: any) {
    if (this.busy || this.disposed)
      throw Error("다른 파일을 처리 중이거나 연결이 종료되었습니다.");
    this.busy = true;
    clearTimeout(this.timer);
    try {
      if (op === "file.start") {
        if (this.state) throw Error("진행 중인 전송을 먼저 취소하세요.");
        if (
          typeof i.path !== "string" ||
          !path.isAbsolute(i.path) ||
          i.path.includes("\0")
        )
          throw Error("절대 경로를 선택하세요.");
        const token = randomUUID(),
          name = safeName(path.basename(i.path));
        if (i.write === true) {
          if (!Number.isSafeInteger(i.size) || i.size < 0)
            throw Error("파일 크기를 확인하세요.");
          const temp = path.join(
            path.dirname(i.path),
            ".passport-" + token + path.extname(name),
          );
          const file = await fs.open(temp, "wx", 0o600);
          this.state = {
            file,
            size: i.size,
            offset: 0,
            token,
            target: i.path,
            temp,
          };
        } else {
          if (!(await fs.lstat(i.path)).isFile())
            throw Error("일반 파일만 보낼 수 있습니다.");
          const file = await fs.open(i.path, "r");
          this.state = { file, size: 0, offset: 0, token };
          const stat = await file.stat();
          if (!stat.isFile()) throw Error("일반 파일만 보낼 수 있습니다.");
          this.state.size = stat.size;
        }
        return { token, name, size: this.state.size };
      }
      const state = this.state;
      if (!state || i.token !== state.token)
        throw Error("파일 전송이 만료되었습니다.");
      if (op === "file.abort") {
        await this.cleanup();
        return;
      }
      if (i.offset !== state.offset)
        throw Error("파일 전송 순서가 바뀌었습니다.");
      if (op === "file.end") {
        if (state.size !== state.offset)
          throw Error("파일이 모두 전송되지 않았습니다.");
        if (state.temp && state.target) {
          await state.file.sync();
          await state.file.close();
          await this.protect(state.temp);
          if (this.disposed) throw Error("연결이 종료되었습니다.");
          try {
            await fs.link(state.temp, state.target);
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code === "EEXIST")
              throw Error(
                "같은 이름의 파일이 있습니다. 다른 이름을 사용하세요.",
              );
            throw e;
          }
        }
        await this.cleanup();
        return;
      }
      if (op !== "file.part" || state.offset >= state.size)
        throw Error("전송 요청을 확인하세요.");
      if (state.target) {
        if (typeof i.data !== "string" || i.data.length > block * 2)
          throw Error("전송 크기를 확인하세요.");
        const data = Buffer.from(i.data, "base64");
        if (
          !data.length ||
          data.length > block ||
          data.length + state.offset > state.size
        )
          throw Error("전송 크기를 확인하세요.");
        await state.file.writeFile(data);
        state.offset += data.length;
        return { offset: state.offset };
      }
      const buffer = Buffer.allocUnsafe(
        Math.min(state.size - state.offset, block),
      );
      const { bytesRead } = await state.file.read(
        buffer,
        0,
        buffer.length,
        state.offset,
      );
      if (!bytesRead) throw Error("전송 중 원본 파일이 변경되었습니다.");
      state.offset += bytesRead;
      return {
        data: buffer.subarray(0, bytesRead).toString("base64"),
        offset: state.offset,
      };
    } catch (e) {
      await this.cleanup();
      throw e;
    } finally {
      this.busy = false;
      if (this.disposed) await this.cleanup();
      else if (this.state)
        this.timer = setTimeout(() => void this.cleanup(), 60000);
    }
  }
  private async cleanup() {
    clearTimeout(this.timer);
    const state = this.state;
    this.state = undefined;
    if (!state) return;
    await state.file.close().catch(() => {});
    if (state.temp) await fs.unlink(state.temp).catch(() => {});
  }
  close() {
    this.disposed = true;
    if (!this.busy) void this.cleanup();
  }
}
