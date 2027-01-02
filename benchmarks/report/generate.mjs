import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { data, ids, root } from "./data.mjs";
import { render } from "./render.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(root, "benchmarks/desktop-comparison.html");
const checks = path.join(root, "release/checks");
const archive = path.join(checks, "framework-mac-evidence/final");
const primary = path.join(checks, "frameworks", ids.win.full);
const read = name => fs.readFile(path.join(here, name), "utf8");
const watch = process.argv.includes("--watch");
async function generate() {
  const [values, template, css, figures, js] = await Promise.all([data(), read("template.html"), read("report.css"), read("figures.css"), read("controls.js")]);
  const slots = { ...render(values, JSON.parse(await read("output-fix.json"))), CSS: css+"\n"+figures, JS: js };
  const doc = template.replace(/@@([A-Z]+)@@/g, (_, key) => {
    if (!(key in slots)) throw Error("보고서 항목 누락 " + key);
    return slots[key];
  });
  const tmp = output + "." + process.pid + ".tmp";
  try {
    await fs.writeFile(tmp, doc, "utf8");
    await fs.rename(tmp, output);
  } finally {
    await fs.rm(tmp, {force:true});
  }
  console.log(new Date().toISOString(), output);
  return values.clean && values.refined.win?.finished && values.refined.mac?.finished && values.res.win.rows.every(r => !["대기","진행 중"].includes(r.status))
    && Object.values(values.res).every(d => d.product.runs.filter(r => ["passed","failed"].includes(r.state)
      && [10,30].every(t => r.stress.some(s => s.minutes === t))).length >= 3);
}
async function entries(dir) {
  try {
    return await fs.readdir(dir,{withFileTypes:true});
  } catch (e) {
    if(e.code !== "ENOENT") throw e;
    return [];
  }
}
async function signature() {
  const paths=[path.join(archive,"cleanup.json"),path.join(archive,"verified-handoff.json"),path.join(checks,"tuning/tuning-cleanup.json")];
  for(const platform of ["win32","darwin","win32-refine","darwin-refine"]) for(const name of ["state.json","audit.json","embedded.json"]) paths.push(path.join(checks,"tuning",platform,name));
  const progress=path.join(checks,"framework-mac-evidence/progress/product");
  const mac=path.join(checks,"framework-mac-evidence");
  for(const group of await entries(mac)) if(group.isDirectory()&&group.name.endsWith("-darwin-controlled")){
    const dir=path.join(mac,group.name);
    for(const trial of await entries(dir)) if(trial.isDirectory()) paths.push(path.join(dir,trial.name,"trial.json"));
  }
  for(const e of await entries(progress)) if(e.isDirectory()) paths.push(path.join(progress,e.name,"artifact.json"));
  for(const f of await entries(here)) if(f.isFile())paths.push(path.join(here,f.name));
  for (const e of await entries(primary)) if(e.isDirectory()) {
    paths.push(path.join(primary,e.name,"events.jsonl"),path.join(primary,e.name,"trial.json"));
  }
  for (const e of await entries(checks)) if(e.isDirectory() && e.name>=ids.win.base && e.name.endsWith("-win-x64-e2e-passive")) {
    const dir=path.join(checks,e.name);
    paths.push(path.join(dir,"artifact.json"));
    for (const c of await entries(path.join(dir,"results"))) if(c.isDirectory()) {
      for(const name of ["terminal-stress.json","terminal-large-text.json"]) paths.push(path.join(dir,"results",c.name,name));
    }
  }
  return (await Promise.all(paths.sort().map(async f=>{
    try { const stat=await fs.stat(f); return path.relative(checks,f)+" "+stat.size+" "+stat.mtimeMs; }
    catch(e) { if(e.code!=="ENOENT") throw e; return ""; }
  }))).join("\n");
}
if (!watch) {
  const finished=await generate();
  if(process.argv.includes("--worker"))console.log(finished?"closed":"open");
} else {
  let last = null;
  for (;;) {
    try {
      const signatureNow=await signature();
      if (signatureNow !== last) {
        const result=execFileSync(process.execPath,[fileURLToPath(import.meta.url),"--worker"],{encoding:"utf8",windowsHide:true}).trim();
        console.log(result.split(/\r?\n/)[0]);
        if (result.endsWith("\nclosed")) break;
        last=signatureNow;
      }
    } catch (e) {
      console.error(new Date().toISOString(),e.message);
    }
    await wait(60_000);
  }
}

