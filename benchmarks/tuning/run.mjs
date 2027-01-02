import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {spawn,execFileSync} from "node:child_process";
import {once} from "node:events";
import {createHash} from "node:crypto";
import {fileURLToPath,pathToFileURL} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import assert from "node:assert/strict";

const here=path.dirname(fileURLToPath(import.meta.url));
const repair=process.argv.includes("--repair");
const [work,out,priorDir]=process.argv.slice(2).filter(p=>p!=="--repair").map(p=>path.resolve(p));
const prior=priorDir?JSON.parse(await fs.readFile(path.join(priorDir,"state.json"),"utf8")):null;
if(prior&&!prior.finished) throw Error("Prior search and independent rerun are still pending");
const win=process.platform==="win32";
const stacks=["electron","wails","tauri"], variants=["base","transport","overlap"];
const choices=stack=>prior?["base",prior.picks[stack],"queue4"]:variants;
const modules=path.join(work,"benchmarks/frameworks");
const {fixture}=await import(pathToFileURL(path.join(modules,"fixture.mjs")));
const {pastePayload}=await import(pathToFileURL(path.join(modules,"payload.mjs")));
const verificationBytes=prior?Buffer.byteLength((await import(pathToFileURL(path.join(modules,"payload.mjs")))).outputIntegrityText()):null;
const digest=createHash("sha256").update(pastePayload()).digest("hex");
const build=JSON.parse(await fs.readFile(path.join(work,"build.json"),"utf8"));
const readLines=async p=>(await fs.readFile(p,"utf8").catch(e=>{if(e.code!=="ENOENT")throw e;return "";})).split(/\r?\n/).filter(Boolean).map(JSON.parse);
const exists=p=>fs.access(p).then(()=>true,()=>false);
const median=xs=>{const a=xs.filter(Number.isFinite).sort((a,b)=>a-b);return a.length?(a[(a.length-1)>>1]+a[a.length>>1])/2:null;};
const p95=xs=>{const a=xs.filter(Number.isFinite).sort((a,b)=>a-b);return a.length?a[Math.ceil(.95*a.length)-1]:null;};
const write=async(name,value)=>{const p=path.join(out,name);await fs.writeFile(p+".tmp",JSON.stringify(value,null,2));await fs.rename(p+".tmp",p);};
const ownedPid=exe=>execFileSync("/bin/ps",["-axo","pid=,comm="],{encoding:"utf8"}).split("\n").flatMap(l=>{const m=/^\s*(\d+)\s+(.+)$/.exec(l);return m?.[2]===exe?[Number(m[1])]:[];});
const log=path.join(out,"foreground.jsonl"),stop=path.join(out,"stop-observer"),target=path.join(out,"target.pid");
await fs.mkdir(out,{recursive:true});
await fs.rm(stop,{force:true});
const profiles=await fs.mkdtemp(path.join(work,"profiles-"));
const observer=win?spawn("powershell.exe",["-NoProfile","-File",path.join(here,"foreground.ps1"),out],{windowsHide:true}):
  spawn(process.env.PASSPORT_TUNING_OBSERVER||path.resolve(work,"../../observe-window"),[path.join(work,"bin")+"/",log,stop]);
const observerEnd=once(observer,"exit");
observerEnd.catch(()=>{});
const awake=win?null:spawn("/usr/bin/caffeinate",["-di","-w",String(process.pid)],{stdio:"ignore"});
const previous=repair?JSON.parse(await fs.readFile(path.join(out,"state.json"),"utf8")):null;
if(repair)assert(previous.finished&&previous.build.frontend===build.frontend);
const trials=previous?.trials??[];
const checks=previous??{platform:process.platform,arch:os.arch(),host:os.cpus()[0]?.model,build,
  start:new Date().toISOString(),order:"Latin-square sweep, paired counterbalanced holdout",trials};
checks.sessions??=[];
checks.sessions.push({start:new Date().toISOString(),runnerPid:process.pid,observerPid:observer.pid,awakePid:awake?.pid??null,profiles});
await write("state.json",checks);
async function trial(stack,variant,scenario,round,profileMode="fresh",suffix=""){
  const name=[scenario,stack,variant,round,profileMode].join("-")+suffix;
  const dir=path.join(out,name),record=path.join(dir,"record.json");
  if(await exists(record)) {const old=JSON.parse(await fs.readFile(record));if(!trials.some(t=>t.name===name))trials.push(old);return old;}
  await fs.mkdir(dir,{recursive:true});
  const profile=profileMode==="reused"?path.join(profiles,stack+"-reused"):await fs.mkdtemp(path.join(profiles,"trial-"));
  await fs.mkdir(profile,{recursive:true});
  const events=path.join(dir,"events.jsonl");await fs.writeFile(events,"");
  const result={name,stack,variant,scenario,round,profileMode,eligible:false};
  let server,proc,pid,end,sampler,samplerEnd;
  const bin=build.binaries[stack];
  try{
    // ssh2 can occasionally emit an unparsable Ed25519 private key. This
    // occurs during fixture construction, before the listener or any app starts.
    for(let attempt=1;!server;attempt++){
      try{server=await fixture(dir);}catch(e){
        if(attempt>=5||!String(e.message).includes("Malformed OpenSSH private key"))throw e;
        result.keyRetries=attempt;
      }
    }
    const long=scenario==="endurance",multi=scenario==="confirm"||long;
    const cfg={stack,variant,scenario,refined:!!prior,panes:multi?16:1,windows:win,pasteSha256:digest,ssh:server.ssh,
      interactive:server.ssh.map(v=>v==="-T"?"-tt":v),local:win?[path.join(process.env.SystemRoot,"System32/cmd.exe"),"/d","/q"]:["/bin/zsh","-dfi"]};
    const vars={PASSPORT_LAB_CONFIG:JSON.stringify(cfg),PASSPORT_LAB_LOG:events,PASSPORT_LAB_PROFILE:profile,HISTFILE:path.join(profile,"history"),ZDOTDIR:profile};
    if(!win) {assert.deepEqual(ownedPid(bin.exe),[]);vars.TMPDIR=process.env.TMPDIR||os.tmpdir();}
    const previousWeb=!win&&long?execFileSync("/bin/ps",["-axo","pid=,comm="],{encoding:"utf8"}).split("\n").filter(l=>l.includes("com.apple.WebKit.")).map(l=>parseInt(l.trim(),10)):[];
    const launch=Date.now();result.launch=launch;
    proc=win?spawn(bin.exe,bin.args,{cwd:profile,env:{...process.env,...vars},stdio:"ignore",windowsHide:false}):
      spawn("/usr/bin/open",["-n","-W",...Object.entries(vars).flatMap(([k,v])=>["--env",k+"="+v]),bin.app],{stdio:"ignore"});
    end=once(proc,"exit");end.catch(()=>{});
    if(win) {pid=proc.pid;await fs.writeFile(target,String(pid));}
    else {
      for(let i=0;i<60&&!pid&&proc.exitCode===null;i++){pid=ownedPid(bin.exe)[0];if(!pid)await sleep(50);}
    }
    result.pid=pid??null;
    if(pid&&long){
      const plog=path.join(dir,"processes.jsonl");
      sampler=win?spawn("powershell.exe",["-NoProfile","-File",path.join(modules,"sample.ps1"),String(pid),plog],{windowsHide:true,stdio:"ignore"}):
        spawn("/usr/bin/python3",[path.join(modules,"sample.py"),String(pid),plog,JSON.stringify(previousWeb)],{stdio:"ignore"});
      samplerEnd=once(sampler,"exit");samplerEnd.catch(()=>{});
    }
    const deadline=Date.now()+(long?760000:multi?125000:90000);
    while(proc.exitCode===null&&proc.signalCode===null&&Date.now()<deadline) await sleep(140);
    if(proc.exitCode===null&&proc.signalCode===null) throw Error("app timeout");
    const [code]=await end;
    const ev=await readLines(events),w=ev.find(e=>e.event==="window"),shell=ev.find(e=>e.event==="shell-ready");
    const done=ev.at(-1)?.event==="passed"&&code===0;
    const visible=w?.visible==="visible"&&w.gridWidth===1200&&w.gridHeight===640;
    if(scenario==="startup") {
      result.start=shell?.at-launch;result.window=w?.at-launch;result.eligible=!!(done&&visible&&Number.isFinite(result.start));
    }else{
      const p=ev.find(e=>e.event==="paste"),f=ev.find(e=>e.event==="focus-end"),focusStart=ev.find(e=>e.event==="focus-start");
      const fg=(await readLines(log)).filter(e=>e.pid===pid&&e.at>=launch&&e.at<=(f?.at??Date.now()));
      const initial=fg.filter(e=>e.at<=p?.at).at(-1)?.front;
      const front=!!initial&&!fg.some(e=>e.at>p?.at&&!e.front);
      result.foreground={native:front,dom:!!(focusStart?.focused&&f?.focused&&!f?.lostFocus)};
      result.paste=p?.bytes===4194304&&p?.sha256===digest;
      const integrity=ev.find(e=>e.event==="output-integrity");
      if(prior)result.outputBytes=integrity?.equal&&integrity.bytes===verificationBytes?integrity.bytes:0;
      result.stages=ev.filter(e=>e.event==="output").map(e=>{
        const samples=e.samples??[],duration=e.elapsedMs;
        const rate=e.rate===0?0:102400;
        const expected=rate?(long?300:15):4;
        const raw=samples.every(s=>s.length>=4&&s.slice(0,4).every(Number.isFinite)&&s[1]>=s[0]&&s[0]>=s[2]-.5);
        return {stage:e.stage,panes:e.panes,size:e.total,rate,n:samples.length,p95:p95(samples.map(s=>s[0])),frame:p95(samples.map(s=>s[1])),
          worst:Math.max(...samples.map(s=>s[1])),dispatch:p95(samples.map(s=>s[2])),mibps:1000*e.total*e.panes/duration/1048576,
          wire:!!(raw&&e.wireVerified&&e.visible==="visible"&&e.lateDispatches===0&&e.probeCount===expected&&samples.length===expected&&duration>0
            &&(rate?e.total===(long?600:30)*102400&&e.panes===16:e.total===16*1048576&&e.panes===1))};
      });
      result.eligible=!!(done&&visible&&result.foreground.native&&result.foreground.dom&&result.paste&&(!prior||result.outputBytes===verificationBytes)&&result.stages.length===(multi?2:1)&&result.stages.every(s=>s.wire));
      if(long&&sampler){
        const [sampleCode]=await samplerEnd;
        const logs=await readLines(path.join(dir,"processes.jsonl"));
        const sets=logs.map(s=>s.processes.filter(p=>p.role==="app"));
        const mem=sets.filter(ps=>ps.some(p=>p.id!==pid&&/msedgewebview2|webkit.*webcontent|electron.*helper|electron\.exe/i.test(p.name))).map(ps=>ps.reduce((n,p)=>n+p.bytes,0)/1048576);
        result.memory={samples:logs.length,withWeb:mem.length,peak:sampleCode===0&&mem.length?Math.max(...mem):null};
      }
    }
    if(!result.eligible) result.reason=String(ev.find(e=>e.event==="failed")?.reason??(!done?"app exit "+code:"focus, geometry or output validation")).split("\n")[0];
  } catch(e){result.reason=e.message;}
  finally{
    if(proc&&proc.exitCode===null&&proc.signalCode===null){
      if(!win&&pid&&ownedPid(bin.exe).includes(pid))process.kill(pid,"SIGTERM");
      proc.kill();await end.catch(()=>{});
    }
    await server?.close();
    if(sampler&&sampler.exitCode===null&&sampler.signalCode===null)sampler.kill();
  }
  await fs.writeFile(record,JSON.stringify(result,null,2));trials.push(result);
  console.log(name,result.eligible?"valid":"excluded",result.reason??"");
  await write("state.json",checks);
  return result;
}
function scored(stack) {
 return choices(stack).map(variant=>{
   const a=trials.filter(t=>t.stack===stack&&t.scenario==="sweep"&&t.variant===variant&&t.eligible).map(t=>t.stages[0]);
   return {variant,n:a.length,rate:median(a.map(s=>s.mibps)),input:median(a.map(s=>s.p95)),frame:median(a.map(s=>s.frame))};
 });
}
function choose(stack){
  const [base,...opts]=scored(stack);
  const ranked=opts.filter(x=>x.n>=2).sort((a,b)=>b.rate-a.rate);
  return (ranked.find(x=>base.n>=2&&x.input<=base.input*1.1+1&&x.frame<=base.frame*1.1+1)??ranked[0])?.variant??choices(stack)[1];
}
async function repeatPair(stack,mode,round,suffix,scenario="confirm"){
  const pair=round%2?["base",mode]:[mode,"base"];
  const records=[];
  for(const v of pair)records.push(await trial(stack,v,scenario,round,"fresh",suffix));
  return records.every(r=>r.eligible);
}
try{
  await sleep(1200);
  if(repair){
    const bad=trials.filter(t=>!t.eligible&&!["confirm","endurance"].includes(t.scenario)&&!t.name.includes("-retry")&&!trials.some(v=>v.eligible&&v.name.startsWith(t.name+"-retry")));
    for(const t of bad){
      const repeat=await trial(t.stack,t.variant,t.scenario,t.round,t.profileMode,"-retry1");
      if(!repeat.eligible) await trial(t.stack,t.variant,t.scenario,t.round,t.profileMode,"-retry2");
    }
    checks.initialPicks??={...checks.picks};
    checks.pairedRounds??={};
    for(const k of stacks){
      const previousChoice=checks.picks[k],selection=choose(k);
      const revised=selection!==previousChoice;
      for(let r=1;r<=3;r++){
        const key=k+"-"+r,previousSuffix=checks.pairedRounds[key]??"";
        const validPair=["base",selection].every(v=>trials.some(t=>t.name===["confirm",k,v,r,"fresh"].join("-")+previousSuffix&&t.eligible));
        if(!revised&&validPair)continue;
        const suffix=revised?"-reselect":"-pairretry";
        checks.pairedRounds[key]=suffix+"1";
        if(!await repeatPair(k,selection,r,suffix+"1")){
          checks.pairedRounds[key]=suffix+"2";
          await repeatPair(k,selection,r,suffix+"2");
        }
      }
      checks.picks[k]=selection;
      if(prior&&k==="wails"&&(revised||!["base",selection].every(v=>trials.some(t=>t.scenario==="endurance"&&t.stack===k&&t.variant===v&&t.eligible)))){
        await repeatPair(k,selection,1,"-pairretry1","endurance");
      }
    }
    checks.repaired=new Date().toISOString();
    await write("state.json",checks);
  } else {
  for(let r=0;r<3;r++)for(let j=0;j<3;j++)for(let v=0;v<3;v++){
    const stack=stacks[(j+r)%3],variant=choices(stack)[(v+j+r)%3];
    await trial(stack,variant,"sweep",r+1);
  }
  checks.picks={};
  for(const k of stacks)checks.picks[k]=choose(k);
  await write("state.json",checks);
  for(let r=0;r<3;r++)for(let j=0;j<3;j++){
    const k=stacks[(j+r)%3],pair=["base",checks.picks[k]];
    if((r+j)%2) pair.reverse();
    for(const v of pair) await trial(k,v,"confirm",r+1);
  }
  if(prior){
    // Investigate the outlier seen in the original Wails 10-minute cohort.
    for(const v of (win?["base",checks.picks.wails]:[checks.picks.wails,"base"])) await trial("wails",v,"endurance",1);
  }
  if(win&&!prior) for(const k of stacks){
    await trial(k,"base","startup",0,"reused");
    for(let r=1;r<=5;r++) for(const m of r%2?["fresh","reused"]:["reused","fresh"]) await trial(k,"base","startup",r,m);
  }
  checks.finished=new Date().toISOString();
  await write("state.json",checks);
  }
}finally{
  awake?.kill();
  await fs.writeFile(stop,"stop");
  await Promise.race([observerEnd,sleep(3000)]);if(observer.exitCode===null)observer.kill();
  await fs.rm(profiles,{recursive:true,force:true,maxRetries:6,retryDelay:450});
}

