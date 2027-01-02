import { ids, median, stacks } from "./data.mjs";
import { burstRange, imeMatrix, loadMap, names, num, osNames, productVolume, progressChart, soakMap, startPhases } from "./figures.mjs";
import { auditView, bestView, bestPlot, repeatView, tuningView } from "./review.mjs";
const languages = { electron:"TypeScript", wails:"Go", tauri:"Rust" };
const scNames = { startup:"첫 셸 응답",idle:"빈 창 대기","local-idle":"셸 하나 대기",check:"PTY·4 MiB 입력",single:"1패널 30초",sustained:"16패널 10분",burst:"포화 출력",soak:"16패널 30분" };
const states = ["통과","기준 미달","미완료","표시 제외","진행 중","대기"];
const cssStates = ["s-ok","s-bad","s-bad","s-ex","s-open",""];
const metrics = {start:["첫 셸 응답","ms"],idle:["유휴 메모리","MiB"],pack:["설치 파일","MiB"]};
const escape = (s) => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const cell = (type,value) => "<"+type+">"+value+"</"+type+">";
const row = (cells,attrs="") => "<tr"+attrs+">"+cells.map(v=>cell("td",v)).join("")+"</tr>";
function table(title, heads, rows, ledger=false) {
  return '<div class="tablewrap'+(ledger?' ledger-scroll':'')+'" tabindex="0" role="region" aria-label="'+escape(title)+'"><table><caption>'+escape(title)+'</caption><thead><tr>'+heads.map(h=>cell("th",h)).join("")+"</tr></thead><tbody>"+rows.join("")+"</tbody></table></div>";
}
const chip = (v) => '<span class="pill '+(cssStates[states.indexOf(v)]||"")+'">'+escape(v)+'</span>';
const complete = r => r.status==="통과"||r.status==="기준 미달";
const done = r => !["진행 중","대기"].includes(r.status);
const of = (list,k,s) => list.filter(r=>r.stack===k&&r.scenario===s);
const med = (list,f) => median(list.map(r=>r[f]));
function basic(list,k) {
  const starts=of(list,k,"startup").filter(complete);
  const memory=s=>med(of(list,k,s).filter(complete),"ram");
  return {start:med(starts,"start"), idle:memory("idle"),local:memory("local-idle"),pack:med(starts,"pack"),installed:med(starts,"installed"),n:starts.length};
}
function charts(res) {
  const all=Object.fromEntries(Object.entries(res).map(([os,d])=>[os,stacks.map(k=>basic(d.rows,k))]));
  return Object.entries(metrics).map(([key,[label,unit]])=>{
    const max=Math.max(...Object.values(all).flat().map(r=>r[key]).filter(Number.isFinite));
    return '<div class="chart-group" data-metric="'+key+'"><h3 class="chart-title">'+label+' <small>'+unit+'</small></h3><div class="charts">'+Object.entries(all).map(([os,bs])=>{
    const vals=bs.map(b=>b[key]);
    return '<div class="chart"><h4>'+osNames[os]+'<small>'+label+' · '+unit+'</small></h4>'+stacks.map((k,i)=>'<div class="barrow"><span>'+names[k]+'</span><div class="track" aria-hidden="true"><div class="bar '+k+'" style="width:'+(max>0?100*vals[i]/max:0).toFixed(2)+'%"></div></div><b>'+num(vals[i])+'</b></div>').join("")+'</div>';
  }).join("")+'</div></div>';}).join("");
}
function basics(res) {
  return Object.entries(res).map(([os,d])=>{
    const p=d.product;
    const rows=[row(["Passport 1.4.1",p.launches,num(p.start),num(p.empty),num(p.local),num(p.pack),num(p.installed)],' class="product"')];
    for (const k of stacks) {
      const b=basic(d.rows,k);
      rows.push(row([names[k]+" · "+languages[k],b.n,num(b.start),num(b.idle),num(b.local),num(b.pack),num(b.installed)]));
    }
    return table(osNames[os]+" · 시작 시간과 크기",["대상","시작 회차","첫 셸 (ms)","빈 창 (MiB)","셸 1개 (MiB)","설치 파일 (MiB)","설치 후 (MiB)"],rows);
  }).join("");
}
function loadTables(res) {
  const rows=[];
  for(const scenario of ["single","sustained","soak"]) for(const [os,d] of Object.entries(res)) for(const k of stacks) {
    const list=of(d.rows,k,scenario), eligible=list.filter(complete);
    // For soak each trial contributes once, even when six epochs are recorded.
    const trialMetric = f => median(eligible.map(r=>med(r.stages.filter(s=>s.wire),f)));
    const mem=eligible.map(r=>r.ram).filter(Number.isFinite);
    rows.push(row([scNames[scenario],osNames[os],names[k],eligible.length+"/3",list.filter(r=>r.status==="통과").length,
      num(trialMetric("p95")),num(trialMetric("render")),num(trialMetric("throughput"),3),num(median(mem)),num(med(eligible,"cpu"))],
      k==="electron"?' class="sep"':""));
  }
  let html=loadMap(res)+'<details><summary>1패널·16패널 성능과 CPU·메모리 수치 보기</summary><div class="details-body">'+table("최초 실행 · 완료한 회차의 중앙값",["부하","기기","후보","완주/계획","기준 통과","입력 p95 (ms)","표시 p95 (ms)","합산 MiB/s","최대 RAM (MiB)","CPU (%)"],rows)+'</div></details>';
  html+='<p class="note">기준을 넘긴 완주 회차도 중앙값에 포함했습니다. 30분은 먼저 회차 안의 여섯 구간을 중앙값으로 요약했습니다. 빈칸(—)은 유효값이 없는 항목입니다. CPU 100%는 논리 코어 하나에 해당합니다.</p>';
  const otherWindowsRuns=of(res.win.rows,"electron","sustained").filter(r=>r.round!==3&&complete(r));
  const otherWindowsP95=median(otherWindowsRuns.map(r=>med(r.stages,"p95")));
  html+='<p class="note">Windows Electron의 10분 3회차 중 같은 PC에서 보고서 검증용 숨김 브라우저를 잠시 실행했습니다. 해당 회차를 뺀 '+otherWindowsRuns.length+'회의 입력 p95 중앙값은 '+num(otherWindowsP95)+' ms입니다.</p>';
  const bursts=[];
  for(const [os,d] of Object.entries(res)) for(const k of stacks){
    const list=of(d.rows,k,"burst");
    for(const size of [16,64,256,1024]){
      const parts=list.filter(r=>r.status!=="표시 제외").flatMap(r=>r.stages).filter(s=>s.size===size&&s.wire);
      bursts.push(row([osNames[os],names[k],num(size),parts.length+"/3",num(med(parts,"p95")),num(med(parts,"render")),num(med(parts,"throughput"),2)],size===16?' class="sep"':""));
    }
  }
  const first=stacks.map(k=>of(res.win.rows,k,"sustained").find(r=>r.round===1&&complete(r))?.ram);
  const slow=of(res.win.rows,"wails","sustained").find(r=>r.round===2&&r.status==="기준 미달")?.stages[0];
  if(first.every(Number.isFinite)) html+='<p class="callout"><strong>Windows의 16패널 부하에서는 Wails에 큰 편차가 있었습니다.</strong> 첫 회차 최대 메모리는 Electron '+num(first[0]/1024,2)+' GiB, Wails '+num(first[1]/1024,2)+' GiB, Tauri '+num(first[2]/1024,2)+' GiB였습니다.'+(slow?' Wails 2회차는 수신 바이트를 확인했지만 입력 p95가 '+num(slow.p95/1000,2)+'초로 100 ms 기준을 넘었습니다.':'')+'</p>';
  html+='<details><summary>후보별 포화 출력 · 16 MiB부터 1 GiB까지 보기</summary><div class="details-body"><p>수신 바이트와 화면 표식까지 확인한 단계의 중앙값입니다. 중간에 멈춘 실행은 앞에서 완료한 단계에만 포함됩니다.</p>'+table("최초 실행 · 출력 크기별 중앙값",["기기","후보","출력 (MiB)","단계 확인/계획","입력 p95 (ms)","표시 p95 (ms)","처리량 (MiB/s)"],bursts)+'</div></details>';
  for(const group of res.mac.retests){
    const retried=[];
    for(const scenario of ["sustained","burst","soak"]) for(const k of stacks){
      const a=of(group.rows,k,scenario);
      if(!a.length) continue;
      const groupStages=scenario==="burst"?[16,64,256,1024]:[null];
      for(const size of groupStages){
        const eligible=a.filter(r=>scenario==="burst"?r.status!=="표시 제외":complete(r));
        const sets=eligible.map(r=>r.stages.filter(s=>s.wire&&(size===null||s.size===size))).filter(s=>s.length);
        const value=key=>median(sets.map(s=>med(s,key)));
        retried.push(row([names[k],scNames[scenario],size===null?"전체":size+" MiB",a.length,a.filter(r=>r.status==="통과").length,sets.length,num(value("p95")),num(value("render")),num(value("throughput"),2)]));
      }
    }
    html+='<h3>Mac 전면 창에서 다시 측정한 결과</h3><p>최초 측정이 중단된 회차만 같은 패키지와 입력 일정으로 다시 실행했습니다. 마지막 물리 입력 이후 3분 이상 기다렸으며, 전면을 잃은 회차는 제외했습니다. 포화 출력은 바이트 대조를 끝낸 단계까지 표시합니다.</p>'+table("Mac · 전면 재측정",["후보","부하","단계","재시도","회차 통과","유효 회차","입력 p95 (ms)","표시 p95 (ms)","MiB/s"],retried);
  }
  return html;
}
function products(res,isolated) {
  const stress=[],burst=[],large=[];
  for(const [os,d] of Object.entries(res)) {
    const formal=d.product.runs.filter(r=>r.id!==isolated&&["passed","failed"].includes(r.state)&&[10,30].every(m=>r.stress.some(s=>s.minutes===m)));
    const completed=formal.filter(r=>r.burst.some(s=>s.size===1024));
    large.push(osNames[os]+" "+completed.length+"/"+formal.length+"회");
    let n=0;
    for(const r of d.product.runs) {
      const only=r.id===isolated, name=only?"1 GiB 단독":(++n)+"차";
      for(const t of r.stress) stress.push(row([osNames[os],name,t.minutes+"분",num(t.p95),num(t.render),num(t.peak),num(t.growth)]));
      for(const size of only?[1024]:[16,64,256,1024,8]){
        const b=r.burst.find(t=>t.size===size);
        burst.push(row([osNames[os],name,size===8?"8 (긴 줄)":num(size),b?"완료값 있음":r.state==="running"?"진행 중":"완료값 없음",num(b?.p95),num(b?.render),num(b?.throughput,2),num(b?.peak)]));
      }
    }
  }
  return {STRESS:table("제품 · 회차별 16패널 실측",["기기","회차","시간","입력 p95 (ms)","표시 p95 (ms)","최대 RAM (MiB)","워밍업 후 증감 (MiB)"],stress),
    PRODUCTFINISH:'<p><strong>정식 Passport 1 GiB 출력 완주</strong> · '+large.join(" · ")+'입니다. 같은 회차에서 10분·30분 지속 부하도 실행했으며, 단독 진단은 이 횟수에서 제외했습니다.</p>',
    BURST:table("제품 · 크기별 완료값",["기기","회차","출력 (MiB)","상태","입력 p95 (ms)","프레임 간격 p95 (ms)","MiB/s","최대 RAM (MiB)"],burst)};
}
function paste(res) {
  const hash="676a37b48cdd92e7e98740bb0e762f2c2e4b5daef85a0ecef4dacb2e20380299";
  return table("PTY 크기 변경과 붙여넣기 · 성공/실행",["기기",...Object.values(names)],Object.entries(res).map(([os,d])=>row([osNames[os],...stacks.map(k=>{
    const a=of(d.rows,k,"check").filter(done);
    return a.filter(r=>r.status==="통과"&&r.pasteBytes===4194304&&r.paste===hash).length+"/"+a.length;
  })])));
}
function stageName(r,s) {
  if(!s) return "—";
  if(r.scenario==="burst") return num(s.size)+" MiB";
  if(r.scenario==="soak") return (s.stage*5)+"–"+((s.stage+1)*5)+"분";
  return "전체";
}
function ledger(res) {
  const rows=[];
  for(const [os,d] of Object.entries(res)) {
    for(const r of [...d.rows,...d.retests.flatMap(g=>g.rows)]) {
      const attrs=' data-os="'+os+'" data-stack="'+r.stack+'" data-sc="'+r.scenario+'" data-status="'+r.status+'"';
      const parts=r.stages.length?r.stages:[null];
      for(const stage of parts) {
        const eligible=r.status!=="표시 제외";
        const s=eligible?stage:null;
        const outcome=s?(s.wire?(s.gate?"확인":"성능 미달"):"검증 미달"):"—";
        const background=os==="win"&&r.stack==="electron"&&r.scenario==="sustained"&&r.round===3?"보고서 브라우저 검증 병행":"";
        rows.push(row([osNames[os],names[r.stack],scNames[r.scenario],r.round,r.retry?"전면 재측정":"최초",chip(r.status),stageName(r,stage),
          outcome,num(eligible?r.start:null),num(s?.count),num(s?.p95),num(s?.worstInput),num(s?.render),num(s?.worst),num(s?.throughput,3),num(r.ram),
          num(r.cpu),num(r.procs),num(r.scenario==="soak"&&complete(r)?r.growth:null),escape([r.reason,background].filter(Boolean).join(" · ")||"—")],attrs));
      }
    }
  }
  return '<p class="note">회차가 여러 단계면 같은 실행의 RAM·CPU가 반복됩니다. 최대 표시는 해당 단계의 가장 늦은 렌더 프레임이며, RAM 증감은 5~10분 구간과 마지막 5분 구간 중앙값의 차이입니다.</p>'+
    table("최초 실행 및 전면 재측정 · 회차와 단계",["기기","후보","시나리오","회차","실행","회차 판정","출력 단계","단계 판정","시작 (ms)","입력 수","입력 p95 (ms)","최대 입력 (ms)","표시 p95 (ms)","최대 표시 (ms)","MiB/s","최대 RAM (MiB)","CPU (%)","최대 프로세스 수","RAM 증감 (MiB)","비고"],rows,true);
}
function status(res,clean){
  let html='<div class="statusgrid">';
  for(const [os,d] of Object.entries(res)){
    const a=d.rows;
    html+='<div class="statusitem"><p>'+osNames[os]+' 최초 실행</p><strong>'+a.filter(done).length+' / '+a.length+'회 판정</strong>'+progressChart(a,states)+'</div>';
  }
  const retry=res.mac.retests.flatMap(r=>r.rows);
  const latest=new Map(retry.filter(done).map(r=>[[r.stack,r.scenario,r.round].join("-"),r]));
  const stitched=res.mac.rows.map(r=>latest.get([r.stack,r.scenario,r.round].join("-"))??r);
  html+='</div><p>Mac 최초 실행에서 끝까지 완료하지 못한 23회 중 '+latest.size+'회를 전면 창에서 다시 측정했습니다. 같은 후보·부하·회차에 재측정 판정을 적용하면 전체 '+stitched.length+'회 중 '+stitched.filter(r=>r.status==="통과").length+'회가 기준을 통과합니다. 처음부터 창이 숨겨진 최초 회차는 표시 성능 비교에서 제외했습니다. 다른 최초 회차의 프레임 시간 초과는 당시의 창 가림 여부를 원본만으로 특정할 수 없습니다.</p>';
  html+='<p class="note">Mac 전면 재측정의 로컬 회수 판정 '+retry.filter(done).length+'/23회 · 정식 제품 10분·30분 결과 회수 '+Object.entries(res).map(([os,d])=>osNames[os]+" "+d.product.runs.filter(r=>[10,30].every(t=>r.stress.some(s=>s.minutes===t))).length+"/3회").join(" · ")+' · 원격 정리 '+(clean?"확인 완료":"완료 기록 대기")+'</p>';
  return html;
}
function methods(res) {
  const rows=[
    ["시험 기기","Windows 11 x64 · Intel Core i7-8700B · 64 GB, Mac mini · macOS 27.2.1 arm64 · Apple M4 · 16 GB. 서로 다른 장비이므로 후보 간 차이는 각 운영체제 안에서 읽습니다."],
    ["사용 버전","후보는 Electron 44.10.0, Wails 2.17.1, Tauri 2.12.7입니다. 두 기기에서 같은 프로토타입 소스를 빌드했습니다."],
    ["동일한 화면","React 19.3.0, xterm.js 6.0.0, 10,000줄 스크롤백, 같은 폰트와 1,200×640 CSS 픽셀 터미널 영역을 썼습니다. Mac 창 내부는 Electron·Wails 1,280×800, Tauri 1,280×768이었고 터미널 영역은 같았습니다."],
    ["시작·배포","후보 순서를 회차마다 바꾸고 매회 새 작업 폴더를 만들었습니다. Windows에서는 새 앱·WebView2 데이터 경로를 지정했습니다. Mac Electron도 별도 앱 경로를 썼지만 Wails·Tauri의 WebKit 저장소가 매번 초기화됐는지는 확인되지 않았습니다. OS 파일 캐시는 유지했습니다. Windows 설치 파일 세 개에는 같은 PortableGit이 들어 있습니다."],
    ["터미널과 네트워크","로컬 셸은 각 후보의 네이티브 PTY를 사용했습니다. 부하 시험은 동일한 OS OpenSSH와 루프백 서버를 사용하고, 최대 32 KiB씩 읽은 뒤 xterm 쓰기 완료를 기다렸습니다. 실제 WAN 지연과 암호 라이브러리 차이는 범위 밖입니다."],
    ["부하 판정","16패널 10분은 패널마다 61,440,000바이트, 총 예약 입력 300회입니다. 지속 부하 통과 기준은 입력 p95 100 ms 미만, 표시 p95 250 ms 미만, 최대 표시 3초 미만, 목표 수신 속도의 95% 이상입니다. 각 단계는 서버 수신량·마지막 화면 표식·예약 입력 수를 대조하고 출력 종료 뒤 입력 발송이 0회인지 확인합니다."],
    ["집계 방법","p95는 회차 안의 최근접 순위입니다. 회차 사이 중앙값은 짝수일 때 가운데 두 값의 평균입니다. 메모리는 앱·웹뷰·GPU 프로세스 합계이며 Windows는 working set, Mac은 RSS입니다. 웹뷰가 포착되지 않은 회차의 자원 값은 비워 두었습니다."],
    ["두벌식 시험","Windows는 포커스 확인 후 Microsoft IME에 스캔 코드를 보냈고, Mac은 로그인한 GUI에서 각 시험 창의 네이티브 키 이벤트를 사용했습니다. 이모지는 Windows 시험 입력 이벤트와 Mac 텍스트 클라이언트로 보냈습니다. 두벌식 준비가 확인된 36회에서 조합·삭제·최종 문구를 확인했습니다."],
  ];
  return '<dl class="method">'+rows.map(([a,b])=>'<dt>'+a+'</dt><dd>'+b+'</dd>').join("")+'</dl>';
}
function source(res,tuning,refined) {
  const parts=["후보 비교 소스 SHA-256 <code>"+escape(res.win.host.source)+"</code>",
    "공통 프런트엔드 SHA-256 <code>2a8e5c1cb1e985d9756d53ee7875452a34c0c8b2d544a2cba0976efbf242835c</code>",
    "성능 패키지 소스 스냅샷 <code>c0059ea3d8c1533fbc810a0bf5d0a10a5f4c8682</code>"];
  for(const [os,d] of Object.entries(res)) {
    const add=(label,id)=>parts.push(osNames[os]+" "+label+" <code>"+escape(id)+"</code>");
    add("후보",ids[os].full);add("두벌식",ids[os].ime);add("제품 시작",ids[os].product);
    for(const r of d.product.runs) add("제품 부하",r.id);
    for(const r of d.retests) add("전면 재측정",r.id);
    for(const [label,groups] of [["1차 튜닝",tuning],["2차 튜닝",refined]]){
      const run=groups[os];if(!run)continue;
      add(label+" 시작",run.start);add(label+" 프런트엔드 SHA-256",run.build.frontend);
      parts.push(osNames[os]+" "+label+" 원본 디렉터리 <code>release/checks/tuning/"+(os==="win"?"win32":"darwin")+(groups===refined?"-refine":"")+"</code>");
    }
  }
  parts.push("원본 파일은 저장소의 <code>release/checks/frameworks</code>, <code>release/checks/framework-mac-evidence</code> 및 제품별 <code>*-e2e-passive/results</code> 아래에 있습니다. 정식 제품 크기는 1.4.1 릴리스 기록과 Windows 배포본·Mac 설치 앱의 파일 합계를 사용했습니다. 제품 E2E 기록의 소스 지문은 시험 저장소를 가리킵니다. 설치 앱은 1.4.1로 지정했고 각 회차에 설치 실행 파일의 지문을 별도로 남기지는 않았습니다.");
  return '<ul class="sources">'+parts.map(v=>'<li>'+v+'</li>').join("")+'</ul>';
}
function filters() {
  const fields=[["os","기기",osNames],["stack","후보",names],["sc","시나리오",scNames],["status","판정",Object.fromEntries(states.map(v=>[v,v]))]];
  return fields.map(([key,label,choices])=>'<label>'+label+'<select data-field="'+key+'"><option value="">전체</option>'+Object.entries(choices).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join("")+'</select></label>').join("");
}
function outputFix(data) {
  const rows = [];
  const volumes = [];
  const labels = {baseline:"1.4.1 원본",candidate:"타이머 제거",wide:"최종 수정"};
  const rate = samples => median(samples.map(s => s.throughputMiBps));
  const limit = Math.ceil(Math.max(...Object.values(data.platforms).flatMap(p =>
    Object.values(p.single).map(rate))) / 5) * 5;
  const charts = [];
  for (const [os, p] of Object.entries(data.platforms)) {
    const bars = [];
    for (const [key, trials] of Object.entries(p.single)) {
      const m = field => median(trials.map(t => t[field]));
      const speed = rate(trials);
      rows.push(row([osNames[os],labels[key],trials.length,num(speed,2),num(m("durationMs")/1000,2),num(m("inputLoopbackP95Ms")),num(m("meanCpuPercentOneCore")),num(m("peakWorkingSetMiB"),0)]));
      bars.push('<div class="top-row"><div><span>'+labels[key]+'</span><b>'+num(speed,2)+' MiB/s</b></div><div class="phase-rail" aria-hidden="true"><i style="width:'+(speed/limit*100).toFixed(2)+'%"></i></div></div>');
    }
    charts.push('<div><h4>'+osNames[os]+'</h4>'+bars.join("")+'</div>');
    for (const run of p.full) {
      const s = run.stages.find(stage => stage.inputMiB === 1024);
      volumes.push(row([osNames[os],labels[run.variant],run.id,s ? "완주" : "미완주",num(s?.durationMs/1000,1),num(s?.throughputMiBps,2),num(s?.inputLoopbackP95Ms),num(s?.meanCpuPercentOneCore),num(s?.peakWorkingSetMiB,0)]));
    }
  }
  const wails = Object.entries(data.wails).map(([os,{base,queue4}]) =>
    row([osNames[os],num(base.cpu),num(queue4.cpu),num(base.ram,0),num(queue4.ram,0)]));
  const {win, mac} = data.platforms;
  const speedup = p => num(rate(p.single.wide)/rate(p.single.baseline),1);
  const macGiB = key => mac.full.filter(r => r.variant === key).map(r => r.stages.find(s => s.inputMiB === 1024));
  const peak = trials => num(median(trials.map(s => s.peakWorkingSetMiB)),0);
  return '<p class="callout"><strong>최종 수정본은 Windows와 Mac에서 전체 시험을 각각 두 번 완주했습니다.</strong> 64 MiB 처리량은 Windows에서 '+speedup(win)+'배, Mac에서 '+speedup(mac)+'배였습니다. Mac 1 GiB에서는 첫 수정이 '+num(rate(macGiB("candidate")),2)+' MiB/s로 가장 빨랐고, 최종 수정은 '+num(rate(macGiB("wide")),2)+' MiB/s에 최대 RAM을 '+peak(macGiB("candidate"))+' → '+peak(macGiB("wide"))+' MiB로 줄였습니다.</p>'+
    '<figure class="viz"><figcaption><b>동일한 64 MiB 로그를 처리한 속도</b><span>막대가 길수록 빠릅니다. 두 기기에 같은 눈금을 적용했습니다.</span></figcaption><div class="best-grid">'+charts.join("")+'</div></figure>'+
    table("64 MiB 단독 시험 · 회차별 값의 중앙값",["기기","구현","회차","MiB/s","시간 (초)","입력 p95 (ms)","평균 CPU (%)","최대 RAM (MiB)"],rows)+
    '<p class="note">기기마다 같은 Electron과 1.4.1 화면·프리로드를 사용해 실제 창과 루프백 SSH로 비교했습니다. 제품은 자동 로그 기록과 강조 표시를 켰습니다. CPU는 앱 프로세스들의 누적 CPU 시간 차이로 구했으며 논리 코어 하나가 100%입니다. RAM은 0.5초 간격과 단계 양 끝에서 측정한 워킹셋 합계입니다. 공유 페이지가 중복될 수 있습니다. 입력 지연은 셸 에코가 앱에 도착할 때까지입니다.</p>'+
    table("전체 시험 안의 1 GiB 단계 · 각 회차 실측",["기기","구현","회차 ID","1 GiB","시간 (초)","MiB/s","입력 p95 (ms)","평균 CPU (%)","최대 RAM (MiB)"],volumes)+
    '<p class="note">전체 시험은 16 → 64 → 256 → 1,024 MiB 로그와 8 MiB 긴 줄을 순서대로 전송합니다. 12분 전체 제한, 입력 한 건당 5초 제한, RAM 3 GiB 제한을 유지했습니다. 각 단계에서 수신 바이트 수, 연결 상태, 화면의 마지막 표식을 확인했습니다. 처리 시간에는 실행 중 입력 왕복과 마지막 표식 확인이 포함됩니다. 기존 설치본 전체 시험의 1 GiB 완주는 Windows 0/3회, Mac 3/3회였습니다.</p>'+
    '<p>기존 시험은 최신 메모리 표본 한 개로 상한을 판정해 그사이의 초과를 놓칠 수 있었습니다. 재검증에서는 단계 중 수집한 모든 표본과 마지막 측정값을 판정에 포함하고, 수정 전후에 같은 95백분위 계산을 적용했습니다.</p>'+
    '<details><summary>Go 후보의 튜닝 전후 장시간 CPU·메모리 보기</summary><div class="details-body">'+
    table("Wails 프로토타입 · 16패널 10분 · 조건별 1회",["기기","기존 CPU (%)","튜닝 CPU (%)","기존 최대 RAM (MiB)","튜닝 최대 RAM (MiB)"],wails)+
    '<p>이 시험에서 장시간 자원을 다시 측정한 후보는 Wails입니다. 아래의 Electron·Wails·Tauri 30분 비교는 각 후보의 튜닝 전 결과입니다.</p></div></details>'+
    '<details><summary>재검증에 사용한 빌드와 원자료</summary><div class="details-body"><p>두 기기 모두 Electron '+escape(win.builds.electron)+' 개발 런타임에서 1.4.1 패키지의 화면과 프리로드를 실행했습니다. 원본과 수정본은 메인 프로세스 번들을 교체해 비교했습니다. 창 크기는 1,440 × 900으로 요청했고, 시험마다 새 프로필을 사용했습니다. 이번 수정의 16패널 30분 자원 사용량은 별도로 측정하지 않았습니다.</p><p>최종 메인 번들 SHA-256 <code style="overflow-wrap:anywhere">'+escape(data.finalMainSha256)+'</code></p><p>로컬 원자료는 <code style="overflow-wrap:anywhere">release/checks/output-fix-20261128/{win,mac}/evidence</code>에 있습니다. <code>benchmarks/report/collect-output-fix.mjs</code>가 시험 판정과 창 종료 기록을 검사한 뒤 표의 입력 파일을 생성합니다.</p></div></details>';
}
export function render(d, fixes) {
  const {res}=d;
  return {
    OUTPUTFIX:outputFix(fixes),
    BESTPLOT:bestPlot(d.tuning,d.refined),SOAK:soakMap(res),BURSTRANGE:burstRange(res),
    TIME:new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date())+" KST",
    TABS:[["all",["전체 지표"]],...Object.entries(metrics)].map(([k,[v]],i)=>'<button type="button" data-key="'+k+'" aria-pressed="'+(i===0)+'">'+v+'</button>').join(""),
    CHARTS:charts(res), BASICS:basics(res), LOAD:loadTables(res), ...products(res,d.isolated),
    AUDIT:auditView(d),BEST:bestView(d.tuning,d.refined),WARM:repeatView(d.tuning.win),TUNING:tuningView(d.tuning,d.refined),PHASES:startPhases(res),VOLUME:productVolume(res),IME:imeMatrix(res),PASTE:paste(res),STATUS:status(res,d.clean),LEDGER:ledger(res),FILTERS:filters(),METHOD:methods(res),SOURCE:source(res,d.tuning,d.refined)};
}


