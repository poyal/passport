import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { audit } from "./audit.mjs";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const checks = path.join(root, "release/checks");
const mac = path.join(checks, "framework-mac-evidence");
const final = path.join(mac, "final");
const win = path.join(checks, "frameworks");
export const stacks = ["electron", "wails", "tauri"];
export const scenarios = ["startup", "idle", "local-idle", "check", "single", "sustained", "burst", "soak"];
export const M = 2 ** 20;
export const ids = {
  win: {full:"2026-11-27T14-17-56-537Z-win32-full", ime:"2026-11-27T14-51-48-061Z-win32-ime", product:"product-2026-11-27T14-15-43-788Z", base:"20261127T125235Z-598ee4e-win-x64-e2e-passive"},
  mac: {full:"2026-11-27T13-52-56-295Z-darwin-full", ime:"2026-11-27T14-39-24-darwin-ime", product:"product-2026-11-27T13-38-36-127Z", base:"20261127T124852Z-e1dcf0e-mac-arm64-e2e-passive"},
};
const isolated = "20261127T141738Z-598ee4e-dirty-win-x64-e2e-passive";
const read = (file) => fs.readFile(file, "utf8");
const missing = (error) => { if (error.code !== "ENOENT") throw error; return null; };
const json = (file) => read(file).then(JSON.parse).catch(missing);
const dirs = (dir) => fs.readdir(dir, {withFileTypes:true}).then((a) => a.filter((f) => f.isDirectory()).map((f) => f.name).sort()).catch((e) => missing(e) ?? []);
async function lines(file) {
  const raw = await read(file).catch(missing);
  if (!raw) return [];
  const list = raw.split(/\r?\n/);
  // A live writer may still be appending the final line.
  return list.filter((v,i) => v && (i < list.length-1 || v.trimEnd().endsWith("}"))).map(JSON.parse);
}
const ordered = (xs) => xs.filter(Number.isFinite).sort((a,b) => a-b);
export function median(xs) {
  const a=ordered(xs), mid=Math.floor(a.length/2);
  return a.length ? (a.length%2 ? a[mid] : (a[mid-1]+a[mid])/2) : null;
}
function quantile(xs,p) {
  const a=ordered(xs);
  return a.length ? a[Math.ceil(p*a.length)-1] : null;
}
const max = (xs) => xs.length ? Math.max(...xs) : null;
const sum = (xs) => xs.reduce((a,b) => a+b, 0);
export function resources(samples, pid) {
  const app=samples.map((s)=>s.processes.filter((p)=>p.role==="app"));
  const attributed=app.map(ps=>ps.some(p=>p.id!==pid && /webkit.*webcontent|msedgewebview2|electron.*helper|electron\.exe/i.test(p.name)));
  if (!attributed.some(Boolean)) return {};
  const mem=app.map((ps,i)=>attributed[i]?sum(ps.map(p=>p.bytes))/M:null);
  const cpu=[];
  for(let i=1;i<samples.length;i++) {
    if(!attributed[i-1]||!attributed[i]) continue;
    const prev=new Map(app[i-1].map((p)=>[p.id,p.cpuMs]));
    const delta=samples[i].at-samples[i-1].at;
    if(delta>0) cpu.push(100*sum(app[i].filter((p)=>prev.has(p.id)).map((p)=>Math.max(0,p.cpuMs-prev.get(p.id))))/delta);
  }
  const start=samples[0].at, end=samples.at(-1).at;
  const warm=median(mem.filter((_,i)=>samples[i].at>=start+300000&&samples[i].at<start+600000));
  const tail=median(mem.filter((_,i)=>samples[i].at>=end-300000));
  return {ram:max(mem.filter(Number.isFinite)), cpu:median(cpu), procs:max(app.filter((_,i)=>attributed[i]).map(ps=>ps.length)), growth:warm===null||tail===null?null:tail-warm};
}
function stage(e, timed) {
  const lat=(e.samples??[]).map((s)=>s[0]), frames=(e.samples??[]).map((s)=>s[1]);
  const rate=e.elapsedMs>0?1000*e.total/e.elapsedMs:null;
  const wire=!!e.wireVerified&&e.visible==="visible"&&lat.length>0&&lat.length===e.probeCount&&e.lateDispatches===0;
  const p95=quantile(lat,.95), render=quantile(frames,.95), worst=max(frames);
  const gate=wire&&(!timed||(p95<100&&render<250&&worst<3000&&rate>=102400*.95));
  return {stage:e.stage, size:e.total/M, p95, worstInput:max(lat), render, worst, count:lat.length, wire, gate, throughput:rate===null?null:rate*e.panes/M};
}
async function trial(dir, stack, scenario, round, present, retry=false, failure) {
  const id=[stack,scenario,round].join("-");
  const base={stack,scenario,round,retry,status:"대기", stages:[]};
  if(!present.has(id)) return failure?{...base,status:"미완료",reason:"실행 기록 생성 전 준비 실패",noTrial:true}:base;
  const f=(n)=>path.join(dir,id,n);
  const t=await json(f("trial.json"));
  const ev=await lines(f("events.jsonl"));
  const w=ev.find((x)=>x.event==="window"), pasted=ev.find((x)=>x.event==="paste");
  const excluded=t?.eligible===false || (!!w&&w.visible!=="visible");
  const stages=ev.filter((x)=>x.event==="output").map((x)=>stage(x,["sustained","soak"].includes(scenario)));
  const expected={single:1,check:1,sustained:1,burst:4,soak:6}[scenario]??0;
  const status=excluded?"표시 제외":!t?(failure?"미완료":"진행 중"):!t.pass?"미완료":stages.length!==expected||stages.some((s)=>!s.gate)?"기준 미달":"통과";
  let reason="";
  if(excluded) reason=w?.visible==="hidden"?"시작할 때 창이 숨겨짐":"전면 표시 조건 미확인";
  else if(!t&&failure)reason=String(failure.reason).includes("Malformed OpenSSH private key")?"시험 SSH 키 준비 실패":"실행 요약 생성 전 실패";
  else if(t&&!t.pass) {
    const raw=String(t.reason??"");
    reason=/render timeout|app\.js:44:37[0-9]{2}/i.test(raw)?"표시 프레임 대기 시간 초과":"종료 확인 실패";
  } else if(status==="기준 미달") reason="입력·표시·수신 기준 미충족";
  const shell=ev.find(e=>e.event==="shell-ready");
  const windowMs=w?.at-t?.launch, shellAfterWindowMs=shell?.at-w?.at;
  const phases=scenario==="startup" && t?.pass && !excluded && windowMs>=0 && shellAfterWindowMs>=0
    && windowMs+shellAfterWindowMs===t.startupMs ? {windowMs,shellAfterWindowMs} : {};
  return {...base,...phases,status,reason,noTrial:!t&&!!failure,stages,start:t?.startupMs,pack:t?.packageBytes/M,installed:t?.installedBytes/M,
    packageHash:t?.packageSha256,paste:pasted?.sha256,pasteBytes:pasted?.bytes,
    ...(t&&!excluded ? resources(await lines(f("processes.jsonl")),t.pid) : {})};
}
async function matrix(dir, retry=false) {
  const present=new Set(await dirs(dir)), rows=[];
  const host=await json(path.join(dir,"host.json"));
  const errors=await json(path.join(dir,"failures.json"))??[];
  if(!host) return {rows,host:null};
  for(const s of scenarios) for(const k of stacks) for(let r=1;r<=(s==="startup"?10:3);r++) {
    if(retry&&!present.has([k,s,r].join("-"))) continue;
    rows.push(await trial(dir,k,s,r,present,retry,errors.find(e=>e.stack===k&&e.scenario===s&&e.round===r)));
  }
  return {rows,host};
}
async function productRun(dir,id, fallback) {
  const result=fallback?path.join(dir,"results"):path.join(dir,id,"results");
  const metadata=await json(fallback?path.join(dir,"baseline-artifact.json"):path.join(dir,id,"artifact.json"));
  if(!metadata)return null;
  const stress=[], burst=[];
  for(const sub of await dirs(result)){
    const a=await json(path.join(result,sub,"terminal-stress.json"));
    if(a) stress.push({minutes:Math.round(a.durationMs/60000),p95:a.inputLoopbackP95Ms,render:a.renderP95Ms,peak:a.peakWorkingSetMiB,growth:a.workingSetGrowthMiB});
    const b=await json(path.join(result,sub,"terminal-large-text.json"));
    if(b) for(const x of b.stages) burst.push({size:x.inputMiB,shape:x.shape,p95:x.inputLoopbackP95Ms,render:x.frameP95Ms,peak:x.peakWorkingSetMiB,throughput:x.throughputMiBps});
  }
  return {id,state:metadata.status,stress:stress.sort((a,b)=>a.minutes-b.minutes),burst};
}
async function product(os,location,verified) {
  const id=ids[os];
  const launches=await lines(path.join(location,id.product,"startup.jsonl"));
  const mem=(field)=>median(launches.map((r)=>sum(r[field].map((p)=>p.bytes))/M));
  const folder=os==="win"?checks:path.join(verified?final:path.join(mac,"progress"),"product");
  const found=(await dirs(folder)).filter((name)=>name>=id.base&&name.endsWith(os==="win"?"-win-x64-e2e-passive":"-mac-arm64-e2e-passive"));
  const runs=[];
  if(os==="mac"&&!found.includes(id.base)) runs.push(await productRun(mac,id.base,true));
  for(const d of found){const entry=await productRun(folder,d,false); if(entry&&(d===id.base||d===isolated||entry.stress.length||os==="mac")) runs.push(entry);}
  const release=await read(path.join(root,"docs/releases/v1.4.1/AGENTS.md"));
  const name=os==="win"?"Passport-1.4.1-win-x64.exe":"Passport-1.4.1-mac-arm64.dmg";
  const line=release.split("\n").find((l)=>l.includes("`"+name+"`"));
  const pkg=Number(line.split("|")[2].trim())/M;
  return {launches:launches.length, start:median(launches.map((r)=>r.shellMs)), window:median(launches.map((r)=>r.windowMs)),
    empty:mem("empty"),local:mem("local"),pack:pkg,installed:(os==="win"?1321560642:433785454)/M,runs:runs.filter(Boolean)};
}
export async function data() {
  const res={};
  const verified=!!await json(path.join(final,"verified-handoff.json"));
  for(const os of ["win","mac"]){
    const archive=path.join(final,"frameworks");
    const location=os==="win"?win:verified?archive:mac;
    const dir=path.join(location,ids[os].full);
    const main=await matrix(dir);
    if(!main.host) throw Error("필수 원본 누락 "+dir);
    const ime=[];
    for(const k of stacks) for(const sc of ["control","ime"]) for(let i=1;i<=3;i++){
      const v=await json(path.join(location,ids[os].ime,[k,sc,i].join("-"),"trial.json"));
      if(v) ime.push({stack:k,scenario:sc,status:v.status,pass:v.pass});
    }
    const retests=[];
    for(const d of (await dirs(location)).filter((n)=>n.endsWith("-darwin-controlled"))) {
      const ret=await matrix(path.join(location,d),true);
      if(ret.host?.source!==main.host.source) throw Error("재측정의 소스 해시 불일치 "+d);
      for(const r of ret.rows) {
        const original=main.rows.find(p=>p.stack===r.stack&&p.scenario===r.scenario&&p.round===r.round);
        if(r.packageHash && r.packageHash!==original?.packageHash) throw Error("재측정의 패키지 해시 불일치 "+d);
      }
      retests.push({id:d,...ret,audit:await audit(path.join(location,d),ret.rows,main.host.source)});
    }
    res[os]={...main, ime, retests, audit:await audit(dir,main.rows,main.host.source),product:await product(os,location,verified)};
  }
  if(res.win.host.source!==res.mac.host.source) throw Error("플랫폼 간 비교 소스 불일치");
  const cleanup=await json(path.join(final,"cleanup.json"));
  const tuning={},refined={},replays={};
  for(const [os,platform] of [["win","win32"],["mac","darwin"]]) {
    tuning[os]=await json(path.join(checks,"tuning",platform,"state.json"));
    refined[os]=await json(path.join(checks,"tuning",platform+"-refine","state.json"));
    if(os==="mac"&&verified){
      tuning.mac??=await json(path.join(final,"frameworks/native-tuning/primary/state.json"));
      refined.mac??=await json(path.join(final,"frameworks/native-tuning/refined/state.json"));
    }
    for(const tag of [platform,platform+"-refine"]) replays[tag]=await json(path.join(checks,"tuning",tag,"audit.json"));
  }
  const tuneCleanup=await json(path.join(checks,"tuning/tuning-cleanup.json"));
  const uiChecks={};
  for(const [phase,set] of [["primary",tuning],["refine",refined]]){
    const manifest=await json(path.join(checks,"tuning","ui-"+phase,"manifest.json"));
    const mac=set.mac?.build;
    const files=Object.entries(manifest?.files??{});
    const matching=files.filter(([name,digest])=>mac?.assets?.[name]===digest).length;
    const suffix=phase==="refine"?"-refine":"";
    const embedded={};
    for(const [os,platform] of [["win","win32"],["mac","darwin"]]){
      const proof=await json(path.join(checks,"tuning",platform+suffix,"embedded.json"));
      embedded[os]=proof&&proof.frontend===set[os]?.build.frontend?proof.verified.length:null;
    }
    uiChecks[phase]={total:files.length,matching,embedded};
    if(mac&&manifest&&(mac.frontend!==manifest.files["app.js"]||matching!==files.length))set.mac=null;
  }
  return {res,tuning,refined,replays,uiChecks,tuneClean:!!tuneCleanup?.originalRestored&&tuneCleanup?.remaining?.length===0&&tuneCleanup?.processes?.length===0,clean:!!cleanup&&cleanup.remaining?.length===0&&cleanup.processes?.length===0,isolated};
}
