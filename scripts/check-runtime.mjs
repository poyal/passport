// npm audit does not check the Node binary embedded in Electron.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import electron from "electron";

const expected = JSON.parse(readFileSync("package.json", "utf8"))
  .devDependencies.electron;
const versions = JSON.parse(
  execFileSync(
    electron,
    ["-e", "console.log(JSON.stringify(process.versions))"],
    {
      windowsHide: true,
      timeout: 15000,
      encoding: "utf8",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    },
  ),
);
assert.equal(
  versions.electron,
  expected,
  "설치한 Electron과 앱의 지정 버전이 다릅니다.",
);
console.log(
  "Electron",
  versions.electron,
  "· Chromium",
  versions.chrome,
  "· 내장 Node.js",
  versions.node,
  "· 빌드 Node.js",
  process.versions.node,
);
// A lower upstream version requires checking Electron's own backports.
// It is not evidence that a particular CVE applies to this build.
for (const [name, version] of [
  ["빌드", process.versions.node],
  ["Electron 내장", versions.node],
]) {
  const [major, minor] = version.split(".").map(Number);
  const baseline = new Map([
    [22, 24],
    [24, 24],
    [26, 15],
  ]).get(major);
  if (baseline !== undefined && minor < baseline)
    console.warn(
      name +
        " Node.js " +
        version +
        " · 2026-12-09 보안 릴리스 " +
        major +
        "." +
        baseline +
        ".0 미만입니다. " +
        (name === "빌드"
          ? "빌드 환경을 업데이트하세요."
          : "Electron의 보안 패치 반영 여부를 확인하세요."),
    );
}
