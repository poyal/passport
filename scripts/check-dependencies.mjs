import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Compare the actual packages, not npm's cached node_modules/.package-lock.json.
export function checkDependencies(root) {
  const read = (file) =>
    JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  const { packages } = read("package-lock.json");
  const manifest = read("package.json");
  const errors = [];
  const installed = new Set();
  for (const kind of ["dependencies", "devDependencies"]) {
    const wanted = manifest[kind] ?? {};
    const locked = packages[""][kind] ?? {};
    for (const name of new Set([
      ...Object.keys(wanted),
      ...Object.keys(locked),
    ]))
      if (wanted[name] !== locked[name]) errors.push(name + " 선언 불일치");
  }
  function visit(dir, scoped = false) {
    const full = path.join(root, dir);
    if (!fs.existsSync(full)) return;
    for (const item of fs.readdirSync(full, { withFileTypes: true })) {
      if (item.name.startsWith(".") || item.isFile()) continue;
      const key = dir + "/" + item.name;
      if (!item.isDirectory()) {
        errors.push(key + " 링크 확인 필요");
        continue;
      }
      if (!scoped && item.name.startsWith("@")) {
        visit(key, true);
        continue;
      }
      const info = packages[key];
      if (!info) {
        errors.push(key + " 미등록");
        continue;
      }
      const actual = read(key + "/package.json");
      installed.add(key);
      const name = info.name ?? key.split("node_modules/").at(-1);
      if (name !== actual.name || actual.version !== info.version)
        errors.push(key + " " + actual.version + " → " + info.version);
      visit(key + "/node_modules");
    }
  }
  visit("node_modules");
  for (const [key, info] of Object.entries(packages))
    if (key && !info.optional && !installed.has(key))
      errors.push(key + " 누락");
  if (manifest.devDependencies?.electron) {
    const version = path.join(root, "node_modules/electron/dist/version");
    if (
      !fs.existsSync(version) ||
      fs.readFileSync(version, "utf8").trim().replace(/^v/, "") !==
        packages["node_modules/electron"]?.version
    )
      errors.push("Electron 실행 파일 버전 불일치");
  }
  if (errors.length)
    throw Error(
      "의존성을 확인하세요. npm ci로 다시 설치하세요.\n" + errors.join("\n"),
    );
  return installed.size;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  console.log("잠금 파일과 일치하는 패키지", checkDependencies(process.cwd()));
