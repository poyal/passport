import fs from "node:fs/promises";
import path from "node:path";
import { LocalAdapter } from "../files";
import { safeName } from "./exchange";

// Only main creates these grants, after the viewer's native folder picker.
// Neither a remote endpoint nor an ordinary absolute path is a grant.
export class ViewerFolder {
  private adapter = new LocalAdapter();
  readonly endpoint = this.adapter.endpoint;

  private constructor(private root: string) {
    this.endpoint.id = "here:" + this.endpoint.id;
    this.endpoint.label = "이 기기";
    this.endpoint.initialPath = root;
  }

  static async open(selected: string) {
    const root = await fs.realpath(selected);
    if (!(await fs.stat(root)).isDirectory()) throw Error("폴더를 선택하세요.");
    return new ViewerFolder(root);
  }

  private async directory(id: unknown, folder: string) {
    const denied = () =>
      Error("이 기기에서 선택한 폴더 안의 경로만 사용할 수 있습니다.");
    if (
      id !== this.endpoint.id ||
      typeof folder !== "string" ||
      !path.isAbsolute(folder)
    )
      throw denied();
    const relative = path.relative(this.root, folder);
    if (path.isAbsolute(relative) || relative.split(path.sep).includes(".."))
      throw denied();
    let current = this.root;
    for (const part of relative ? relative.split(path.sep) : []) {
      if (process.platform === "win32" && /:|[. ]$/.test(part)) throw denied();
      current = path.join(current, part);
      const stat = await fs.lstat(current);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw denied();
    }
    if (path.relative(current, await fs.realpath(current))) throw denied();
    return current;
  }

  async list(id: string, folder: string, recursive: boolean) {
    const dir = await this.directory(id, folder);
    return {
      path: dir,
      entries: await this.adapter.list(dir, { skipUnreadable: !recursive }),
    };
  }

  async file(id: string, folder: string, name: string) {
    return path.join(await this.directory(id, folder), safeName(name));
  }

  async create(id: string, folder: string, name: string, action: string) {
    const target = await this.file(id, folder, name);
    if (action === "mkdir") await fs.mkdir(target);
    else if (action === "touch")
      await fs.writeFile(target, "", { flag: "wx", mode: 0o600 });
    else throw Error("이 기기에서 허용되지 않은 파일 작업입니다.");
  }
}
