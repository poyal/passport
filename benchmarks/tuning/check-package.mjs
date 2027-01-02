import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {brotliDecompressSync} from "node:zlib";

const [work,cargoBuild,output]=process.argv.slice(2).map(p=>path.resolve(p));
const meta=JSON.parse(await fs.readFile(path.join(work,"build.json"),"utf8"));
const js=await fs.readFile(path.join(work,"benchmarks/frameworks/assets/app.js"));
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
assert.equal(hash(js),meta.frontend);
const electron=meta.binaries.electron;
const app=electron.app?path.join(electron.app,"Contents/Resources/app"):electron.args[0];
assert.deepEqual(await fs.readFile(path.join(app,"assets/app.js")),js,"Electron app assets");
const wails=await fs.readFile(meta.binaries.wails.exe);
assert.equal(hash(wails),meta.binaries.wails.sha256);
assert(wails.includes(js),"Wails embedded JavaScript differs");
const tauri=await fs.readFile(meta.binaries.tauri.exe);
assert.equal(hash(tauri),meta.binaries.tauri.sha256);
async function findEncoded(dir){
  for(const entry of await fs.readdir(dir,{withFileTypes:true})){
    const file=path.join(dir,entry.name);
    if(entry.isDirectory()){
      const found=await findEncoded(file);if(found)return found;
    }else if(entry.isFile()&&path.basename(dir)==="tauri-codegen-assets"&&entry.name.endsWith(".js")){
      const compressed=await fs.readFile(file);
      if(tauri.includes(compressed)&&brotliDecompressSync(compressed).equals(js))return compressed;
    }
  }
}
const compressed=await findEncoded(cargoBuild);
assert(compressed,"Tauri executable lacks the Brotli payload for the measured JavaScript");
await fs.writeFile(output,JSON.stringify({frontend:meta.frontend,source:meta.source,bytes:js.length,
  verified:["electron","wails","tauri"],tauriCompressedSha256:hash(compressed)},null,2));
