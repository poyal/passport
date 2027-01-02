import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";

const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const accepted=/^(?:app\.js|app\.css|index\.html|fonts\/[\w.-]+\.woff2?)$/;

export async function copyAssets(bundle, targets, expected){
  const manifest=JSON.parse(await fs.readFile(path.join(bundle,"manifest.json"),"utf8"));
  for(const key of ["source","patch","refinement"]) assert.equal(manifest[key]??null,expected[key]??null);
  for(const file of ["app.js","app.css","index.html"]) assert(manifest.files[file]);
  assert(Object.keys(manifest.files).some(file=>file.startsWith("fonts/")));
  for(const [file,digest] of Object.entries(manifest.files)){
    assert(accepted.test(file)&&!file.includes(".."));
    const bytes=await fs.readFile(path.join(bundle,file));
    assert.equal(sha(bytes),digest,file);
    for(const root of targets){
      const dest=path.join(root,file);
      await fs.mkdir(path.dirname(dest),{recursive:true});
      await fs.writeFile(dest,bytes);
    }
  }
  return manifest.files;
}

async function exportAssets(work,destination){
  const {source,patch,refinement,frontend}=JSON.parse(await fs.readFile(path.join(work,"build.json"),"utf8"));
  const root=path.join(work,"benchmarks/frameworks/assets"),files={};
  const visit=async dir=>{
    for(const entry of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      const target=path.join(dir,entry.name);
      if(entry.isDirectory()){await visit(target);continue;}
      const file=path.relative(root,target).split(path.sep).join("/");
      assert(entry.isFile()&&accepted.test(file));
      const bytes=await fs.readFile(target);
      files[file]=sha(bytes);
      const dest=path.join(destination,file);
      await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,bytes);
    }
  };
  await visit(root);
  assert.equal(files["app.js"],frontend);
  await fs.writeFile(path.join(destination,"manifest.json"),JSON.stringify({source,patch,refinement:refinement??null,files},null,2));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  await exportAssets(...process.argv.slice(2).map(p=>path.resolve(p)));
}
