import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";

const folder=path.resolve(process.argv[2]);
const readJSON=async p=>JSON.parse(await fs.readFile(p,"utf8"));
const readLines=async p=>(await fs.readFile(p,"utf8")).split(/\r?\n/).filter(Boolean).map(JSON.parse);
const d=await readJSON(path.join(folder,"state.json"));
assert(d.finished,"measurement still active");
const q95=a=>a.slice().sort((x,y)=>x-y)[Math.ceil(.95*a.length)-1];
const ids=new Set(),coverage={trials:0,valid:0,excluded:0,samples:0,memorySamples:0,checkedOutputBytes:0,paired:{},frontend:d.build.frontend,patch:d.build.patch,source:d.build.source};
const fg=await readLines(path.join(folder,"foreground.jsonl"));
assert.match(d.build.frontend,/^[0-9a-f]{64}$/);
for(const k of ["electron","wails","tauri"])assert.match(d.build.binaries[k].sha256,/^[0-9a-f]{64}$/);
for(const t of d.trials){
  assert(!ids.has(t.name)&&/^[a-z0-9-]+$/.test(t.name));ids.add(t.name);
  const dir=path.join(folder,t.name);
  assert.deepEqual(t,await readJSON(path.join(dir,"record.json")));
  const ev=await readLines(path.join(dir,"events.jsonl"));
  coverage.trials++;
  if(!t.eligible){coverage.excluded++;continue;}
  coverage.valid++;
  assert.equal(ev.at(-1).event,"passed");
  assert(ev.every((e,i)=>Number.isFinite(e.at)&&(!i||e.at>=ev[i-1].at)));
  const w=ev.find(e=>e.event==="window");assert.equal(w.visible,"visible");
  assert.deepEqual([w.gridWidth,w.gridHeight],[1200,640]);
  if(t.scenario==="startup"){
    assert.equal(ev.find(e=>e.event==="shell-ready").at-t.launch,t.start);
    assert.equal(w.at-t.launch,t.window);
    continue;
  }
  const paste=ev.find(e=>e.event==="paste"),end=ev.find(e=>e.event==="focus-end");
  assert.equal(paste.bytes,4194304);assert.equal(paste.sha256,"676a37b48cdd92e7e98740bb0e762f2c2e4b5daef85a0ecef4dacb2e20380299");
  assert(ev.find(e=>e.event==="focus-start").focused&&end.focused&&!end.lostFocus);
  const focus=fg.filter(e=>e.pid===t.pid&&e.at>=t.launch&&e.at<=end.at);
  assert(focus.filter(e=>e.at<=paste.at).at(-1)?.front);
  assert(focus.filter(e=>e.at>paste.at).every(e=>e.front));
  if(d.build.refinement){
    const digest=ev.find(e=>e.event==="output-integrity");
    assert(digest.equal);assert.equal(digest.bytes,188435);assert.equal(t.outputBytes,digest.bytes);
    coverage.checkedOutputBytes+=digest.bytes;
  }
  const stages=ev.filter(e=>e.event==="output"),counts=t.scenario==="sweep"?[4]:[t.scenario==="endurance"?300:15,4];
  assert.deepEqual(stages.map(s=>s.samples.length),counts);
  for(const [i,e] of stages.entries()){
    const summary=t.stages[i],timed=i===0&&stages.length===2;
    const target=timed?(t.scenario==="endurance"?600:30)*102400:16777216;
    assert.equal(e.total,target);assert.equal(e.panes,timed?16:1);assert.equal(e.rate,timed?102400:0);
    assert.equal(e.probeBasis,timed?"milliseconds":"payload bytes");
    assert(e.elapsedMs>0 && Number.isFinite(e.elapsedMs));
    for(const [index,s] of e.samples.entries()){
      assert(s.length===4 && s.every(Number.isFinite));
      // Dispatch is relative to the requested deadline. A browser timer can fire early.
      assert(s[1]>=s[0] && s[0]>=s[2]-.5 && s[3]>=0);
      assert(!index||s[3]>=e.samples[index-1][3]);
    }
    assert.equal(e.lateDispatches,0);assert.equal(e.probeCount,counts[i]);assert(e.wireVerified&&e.visible==="visible");
    assert.equal(q95(e.samples.map(x=>x[0])),summary.p95);
    assert.equal(q95(e.samples.map(x=>x[1])),summary.frame);
    assert.equal(Math.max(...e.samples.map(x=>x[1])),summary.worst);
    assert(Math.abs(summary.mibps-e.panes*target*1000/e.elapsedMs/1048576)<1e-9);
    coverage.samples+=e.samples.length;
  }
  if(t.scenario==="endurance"){
    const memory=await readLines(path.join(dir,"processes.jsonl"));
    assert.equal(memory.length,t.memory.samples);
    const attributed=memory.map(row=>row.processes.filter(p=>p.role==="app"))
      .filter(group=>group.some(p=>p.id!==t.pid&&/msedgewebview2|webkit.*webcontent|electron.*helper|electron\.exe/i.test(p.name)));
    assert.equal(attributed.length,t.memory.withWeb);
    const peaks=attributed.map(group=>group.reduce((sum,p)=>sum+p.bytes,0)/1048576);
    if(t.memory.peak!==null)assert.equal(Math.max(...peaks),t.memory.peak);
    coverage.memorySamples+=memory.length;
  }
}
for(const [k,selected] of Object.entries(d.picks)){
  const pairs=[];
  for(let r=1;r<=3;r++) if(["base",selected].every(v=>d.trials.some(t=>t.eligible&&t.name===["confirm",k,v,r,"fresh"].join("-")+(d.pairedRounds?.[k+"-"+r]??""))))pairs.push(r);
  coverage.paired[k]=pairs;
}
coverage.evidenceSha256=createHash("sha256").update(await fs.readFile(path.join(folder,"state.json"))).digest("hex");
await fs.writeFile(path.join(folder,"audit.json"),JSON.stringify(coverage,null,2));
console.log(JSON.stringify(coverage));

