import fs from "node:fs/promises";
import path from "node:path";

function quantile95(xs) {
  const a=xs.filter(Number.isFinite).sort((x,y)=>x-y);
  return a.length?a[Math.ceil(.95*a.length)-1]:null;
}
const lines=async p=>(await fs.readFile(p,"utf8")).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
const expected=(s,e)=>{
  if(s==="burst") return [16,64,256,1024][e.stage]*1048576;
  return {check:102400,single:30*102400,sustained:600*102400,soak:300*102400}[s];
};
export async function audit(dir, rows, source) {
  const a={records:0,windows:0,stages:0,samples:0,geometryBad:0,sourceBad:0,packageBad:0,protocolBad:0,pasteBad:0,pastes:0,unattributedMemory:0};
  const hashes=new Map();
  for(const r of rows){
    if(["대기","진행 중"].includes(r.status)||r.noTrial)continue;
    const folder=path.join(dir,[r.stack,r.scenario,r.round].join("-"));
    const t=JSON.parse(await fs.readFile(path.join(folder,"trial.json"),"utf8"));
    const ev=await lines(path.join(folder,"events.jsonl"));
    a.records++;
    const w=ev.find(e=>e.event==="window");
    if(w){a.windows++;if(w.gridWidth!==1200||w.gridHeight!==640||w.width<1200||w.height<640)a.geometryBad++;}
    if(t.source!==source)a.sourceBad++;
    if(!/^[0-9a-f]{64}$/.test(t.packageSha256)||hashes.has(r.stack)&&hashes.get(r.stack)!==t.packageSha256)a.packageBad++;
    hashes.set(r.stack,t.packageSha256);
    if(r.status==="통과"&&r.scenario!=="startup"&&!Number.isFinite(r.ram))a.unattributedMemory++;
    for(const e of ev){
      if(e.event==="paste"){
        a.pastes++;
        if(e.bytes!==4194304||e.sha256!=="676a37b48cdd92e7e98740bb0e762f2c2e4b5daef85a0ecef4dacb2e20380299")a.pasteBad++;
      }
      if(e.event!=="output")continue;
      const sample=e.samples??[],timed=e.rate!==0,total=expected(r.scenario,e);
      const count=timed?Math.ceil(total/102400/2):Math.min(32,Math.max(4,Math.ceil(total/4194304)));
      const panes=["sustained","soak"].includes(r.scenario)?16:1;
      a.stages++;a.samples+=sample.length;
      if(total!==e.total||e.panes!==panes||e.rate!==(r.scenario==="burst"?0:102400)||count!==sample.length||count!==e.probeCount||e.lateDispatches!==0||!e.wireVerified||e.visible!=="visible"||!(e.elapsedMs>0)
        || sample.some(s=>s.length!==4||!s.every(Number.isFinite)||s[1]<s[0]||s[0]<s[2]-.5))a.protocolBad++;
      if(r.stack==="wails"&&r.scenario==="sustained"&&r.round===2&&t.bin.endsWith(".exe")){
        const mem=await lines(path.join(folder,"processes.jsonl"));
        const peaks=mem.map(g=>g.processes.filter(p=>p.role==="app"));
        const totalRam=g=>g.reduce((n,p)=>n+p.bytes,0);
        const peak=peaks.reduce((top,g)=>totalRam(g)>totalRam(top)?g:top,[]);
        const root=peak.find(p=>p.id===t.pid);
        const web=peak.filter(p=>p.name==="msedgewebview2.exe");
        a.slow={dispatch:quantile95(sample.map(s=>s[2])),after:quantile95(sample.map(s=>s[0]-s[2])),frameAfter:quantile95(sample.map(s=>s[1]-s[0])),
          root:root?.bytes/1048576,web:web.length?Math.max(...web.map(p=>p.bytes))/1048576:null};
      }
    }
  }
  return a;
}

