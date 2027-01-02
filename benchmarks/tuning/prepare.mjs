import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {copyAssets} from "./assets.mjs";

const here=path.dirname(fileURLToPath(import.meta.url));
const repo=path.resolve(process.argv[2]), work=path.resolve(process.argv[3]);
const source="c0059ea3d8c1533fbc810a0bf5d0a10a5f4c8682";
const win=process.platform==="win32";
const refined=process.argv.includes("--refine");
const uiArg=process.argv.indexOf("--ui-assets");
if(!win&&process.platform!=="darwin") throw Error("Run on a native test host");
const run=(exe,args,cwd=work)=>execFileSync(exe,args,{cwd,stdio:"inherit",windowsHide:true});
const base=path.join(work,"benchmarks/frameworks"), original=path.join(repo,"benchmarks/frameworks");
const bin=path.join(work,"bin");
await fs.mkdir(work,{recursive:true});
if(!await fs.stat(path.join(work,".patched")).catch(()=>null)){
  const archive=path.join(work,"sources.tar");
  run("git",["-c","core.autocrlf=false","archive","--format=tar","-o",archive,source,"benchmarks/frameworks"],repo);
  run("tar",["-xf",archive]);await fs.unlink(archive);
  const patch=path.join(work,"transport.patch");
  await fs.writeFile(patch,(await fs.readFile(path.join(here,"transport.patch"),"utf8")).replaceAll("\r\n","\n"));
  for(const file of ["electron/main.cjs","tauri/src/main.rs","wails/main.go","web/app.jsx","fixture.mjs","payload.mjs"]){
    const p=path.join(base,file);
    await fs.writeFile(p,(await fs.readFile(p,"utf8")).replaceAll("\r\n","\n"));
  }
  run("git",["init","-q"]);run("git",["-c","core.autocrlf=false","apply","--whitespace=nowarn",patch]);
  if(refined){
    const extra=path.join(work,"refine.patch");
    await fs.writeFile(extra,(await fs.readFile(path.join(here,"refine.patch"),"utf8")).replaceAll("\r\n","\n"));
    run("git",["-c","core.autocrlf=false","apply","--whitespace=nowarn",extra]);
  }
  await fs.symlink(await fs.realpath(path.join(repo,"node_modules")),path.join(work,"node_modules"),win?"junction":"dir");
  await fs.writeFile(path.join(work,".patched"),source);
}
await fs.mkdir(bin,{recursive:true});
const copy=(a,b)=>fs.cp(a,b,{recursive:true,verbatimSymlinks:true});
const hash=async file=>createHash("sha256").update(await fs.readFile(file)).digest("hex");
const inputs={source,patch:await hash(path.join(here,"transport.patch")),refinement:refined?await hash(path.join(here,"refine.patch")):null};
let assets;
if(uiArg!==-1){
  assets=await copyAssets(path.resolve(process.argv[uiArg+1]),[path.join(base,"assets"),path.join(base,"wails/assets")],inputs);
}else{
  await fs.copyFile(path.join(repo,"tsconfig.json"),path.join(work,"tsconfig.json"));
  run(process.execPath,[path.join(base,"build-ui.mjs")]);
}
await copy(path.join(original,"tauri/icons"),path.join(base,"tauri/icons"));
const binaries={};
for(const stack of ["electron","wails","tauri"]){
  const app=path.join(bin,stack+".app");
  let exe,appSource;
  if(stack==="electron"){
    if(win){
      appSource=path.join(base,"electron");
      exe=path.join(repo,"node_modules/electron/dist/electron.exe");
    }else{
      if(!await fs.stat(app).catch(()=>null)) await copy(path.join(original,"bin/electron/Electron.app"),app);
      appSource=path.join(app,"Contents/Resources/app");
      await copy(path.join(base,"electron"),appSource);
      exe=path.join(app,"Contents/MacOS/Electron");
    }
    await copy(path.join(base,"assets"),path.join(appSource,"assets"));
  } else {
    exe=win?path.join(bin,stack+".exe"):path.join(app,"Contents/MacOS/PassportLab");
    if(!win){
      await fs.mkdir(path.dirname(exe),{recursive:true});
      await fs.copyFile(path.join(original,"bin",stack,"PassportLab.app/Contents/Info.plist"),path.join(app,"Contents/Info.plist"));
    }
    if(stack==="wails") run("go",["build","-mod=readonly","-trimpath","-tags","desktop,production","-ldflags",win?"-s -w -H windowsgui":"-s -w","-o",exe,"."],path.join(base,"wails"));
    else{
      // Keep older experiments' compiled build scripts out of the release.
      process.env.CARGO_TARGET_DIR=path.join(work,"cargo-target");
      run("cargo",["build","--release","--locked","--offline"],path.join(base,"tauri"));
      await fs.copyFile(path.join(process.env.CARGO_TARGET_DIR,"release","passport-tauri-bench"+(win?".exe":"")),exe);
    }
  }
  if(!win) run("codesign",["--force","--deep","--sign","-",app]);
  binaries[stack]={exe,app:win?null:app,args:stack==="electron"&&win?[appSource]:[],sha256:createHash("sha256").update(await fs.readFile(exe)).digest("hex")};
}
await fs.writeFile(path.join(work,"build.json"),JSON.stringify({...inputs,frontend:await hash(path.join(base,"assets/app.js")),assets,binaries},null,2));

