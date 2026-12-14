import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";

const require = createRequire(import.meta.url);
const sha = (source) => createHash("sha256").update(source).digest("hex");

// Accept exactly the reviewed upstream file or the result of our own patch.
function patch(file, original, patched, transform) {
  const source = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  if (sha(source) === patched) return;
  const next = transform(source);
  if (sha(source) !== original || sha(next) !== patched)
    throw new Error("의존성이 변경되었습니다. 호환 패치를 검토하세요. " + file);
  writeFileSync(file, next);
}

// electron-winstaller -> temp 0.9.4 uses the callback API from rimraf 2.
// Keep generated filenames literal, including brackets in a temp directory.
patch(
  createRequire(require.resolve("electron-winstaller")).resolve("temp"),
  "ab00e9972ccbd639a4558519f40ad6839cb2c616b3da6cb9c12dea2828c6c9c9",
  "74c47a433b6339aca190b95084f2f26d4f0d2247c74dbc7abad006c8c03269b8",
  (source) =>
    source
      .replace(
        "let rimraf     = require('rimraf');",
        "const { rimraf: remove, rimrafSync } = require('rimraf');",
      )
      .replace(
        "const rimrafSync = rimraf.sync;",
        "const rimraf = require('node:util').callbackify(remove);",
      )
      .replaceAll("{ maxBusyTries: 6 }", "{ maxRetries: 6, glob: false }"),
);

// npm skips ssh2's optional install.js. Build once after fixing the six calls
// to Context::GetIsolate removed in Node 26. This module is only for Node.
const binding = require.resolve("ssh2/lib/protocol/crypto/src/binding.cc");
patch(
  binding,
  "2b976ce86c43b0d2bda5ae104b0fb075b1ad8ecda65c6a0a7979be040475f88c",
  "79d4b6546837fdf903325184db6eef866a913631bdd3a8d04604a433b3b1ebe8",
  (source) =>
    source.replaceAll(
      "Local<Context> context = Nan::GetCurrentContext();\n    v8::Isolate* isolate = context->GetIsolate();",
      "v8::Isolate* isolate = v8::Isolate::GetCurrent();",
    ),
);
execFileSync(
  process.execPath,
  [
    require.resolve("node-gyp/bin/node-gyp.js"),
    "rebuild",
    "--real_openssl_major=" + process.versions.openssl.split(".")[0],
  ],
  { cwd: dirname(dirname(binding)), stdio: "inherit", windowsHide: true },
);
const crypto = require("ssh2/lib/protocol/crypto.js");
await crypto.init;
if (!crypto.bindingAvailable) throw new Error("Node SSH 모듈 로딩 실패");
