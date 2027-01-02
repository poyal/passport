import {median,stacks} from "./data.mjs";
import {names,num,osNames} from "./figures.mjs";
const labels={base:"원본",transport:"전송 개선",overlap:"선읽기 1개",queue4:"화면 쓰기 최대 4개"};
const percent=(a,b)=>a>0&&Number.isFinite(b)?100*(b/a-1):null;
const fmtPct=v=>Number.isFinite(v)?(v>0?"+":"")+num(v)+"%":"—";
const table=(caption,heads,rows)=>'<div class="tablewrap" tabindex="0" role="region" aria-label="'+caption+'"><table><caption>'+caption+'</caption><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join("")+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(v=>'<td>'+v+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>';
export function repeatView(d){
  if(!d)return "";
  const groups=stacks.map(k=>["fresh","reused"].map(mode=>d.trials.filter(t=>t.eligible&&t.scenario==="startup"&&t.stack===k&&t.round>0&&t.profileMode===mode).map(t=>t.start)));
  if(groups.some(g=>g.some(rows=>rows.length<5)))return "";
  const values=groups.map(g=>g.map(median)),max=Math.max(...values.flat());
  return '<figure class="viz"><figcaption><b>Windows · 같은 프로필로 다시 열면 얼마나 빨라질까요?</b><span>같은 원본 모드에서 각 5회 중앙값 · 앱 실행부터 첫 셸 응답까지</span></figcaption><div class="abplot">'+values.map((v,i)=>'<div><b>'+names[stacks[i]]+'</b>'+v.map((n,j)=>'<div class="abrow warmbar"><span>'+(j?"재사용":"새 경로")+'</span><div class="track"><i class="abbar '+(j?"new":"old")+'" style="width:'+(100*n/max).toFixed(2)+'%"></i></div><b>'+num(n)+' ms</b></div>').join("")+'</div>').join("")+'</div></figure>';
}

export function auditView(data){
  const {res,tuning,refined,replays}=data;
  const cohorts=Object.entries(res).flatMap(([os,d])=>[[osNames[os],d.audit],...d.retests.filter(r=>r.audit.records).map(r=>[osNames[os]+" · 전면 재측정",r.audit])]);
  const rows=cohorts.map(([label,a])=>[label,a.records,a.stages,num(a.samples,0),a.geometryBad+'/'+a.windows,(a.sourceBad+a.packageBad===0?"일치":"불일치 발견"),a.protocolBad+'/'+a.stages,a.pasteBad+'/'+a.pastes,a.unattributedMemory]);
  const slow=res.win.audit.slow;
  const replayRows=[];
  for(const [label,set,suffix] of [["1차",tuning,""],["2차",refined,"-refine"]]){
    const builds=Object.values(set).map(r=>r?.build);
    const ui=data.uiChecks[suffix?"refine":"primary"];
    const equal=ui.total>0&&ui.matching===ui.total&&builds.every(Boolean)&&["source","frontend","patch","refinement"].every(k=>(builds[0][k]??null)===(builds[1][k]??null));
    for(const [os,platform] of [["win","win32"],["mac","darwin"]]){
      const d=replays[platform+suffix];
      replayRows.push([osNames[os],label,d?d.valid+" / "+d.trials:"대기",d?num(d.samples,0):"—",d?Object.values(d.paired).map(p=>p.length).join(" / "):"—",builds.every(Boolean)?(equal?"소스 일치 · 웹 자산 "+ui.matching+"/"+ui.total:"확인 필요"):"양쪽 회수 대기",ui.embedded[os]===3?"3/3 일치":"회수 대기"]);
    }
  }
  return '<h3>원본 기록 독립 재검산</h3>'+table("이상 건수 / 검사 건수",["기기","종료 기록","출력 단계","원시 입력 수","화면 규격 이상","소스·회차별 패키지 해시","부하 규격·입력 기록 이상","붙여넣기 이상","웹뷰 메모리 누락¹"],rows)+
    '<p class="note">¹ 통과 회차 중 시작 시험을 제외하고 웹뷰 자원을 확인할 수 없었던 횟수입니다. 소스 지문과 같은 후보의 회차별 패키지 지문을 대조했습니다. 출력량·패널 수·예정 입력 수·표시 상태·시간 순서를 시나리오 정의와 다시 대조했습니다.</p>'+
    table("튜닝 원본 재생 검사 · 단계별 전면 창, 바이트 수, p95와 처리량",["기기","실험","유효/전체 회차","원시 입력 수","유효 쌍 (Electron / Wails / Tauri)","두 OS의 소스·UI 지문","패키지 안의 실제 JS"],replayRows)+
    '<p class="note">Mac에서 먼저 실행한 45회는 독립 빌드의 JavaScript 지문이 달라 비교에서 전부 제외했습니다. 원시는 <code>release/checks/tuning/mac-excluded-local-ui.tgz</code>에 보존했습니다. 본 비교에서는 JavaScript, CSS, HTML과 두 폰트의 SHA-256을 확인합니다. Mac Rust 빌드는 이전 입력 시험 캐시에서 분리했습니다.</p>'+
    '<p class="note">Mac 튜닝 전용 파일과 프로세스 정리 '+(data.tuneClean?"확인 완료":"완료 기록 대기")+' · 기존 장시간 시험 전체의 원격 정리 '+(data.clean?"확인 완료":"완료 기록 대기")+'</p>'+
    (slow?'<p class="callout"><strong>Windows Wails 10분 2회차를 분해한 결과</strong> 예약 시각부터 입력 발송까지 p95는 '+num(slow.dispatch)+' ms, 발송 후 응답 수신까지는 '+num(slow.after)+' ms였습니다. 메모리 정점에서 Go 앱 본체는 '+num(slow.root,0)+' MiB, 가장 큰 WebView2 프로세스는 '+num(slow.web,0)+' MiB였습니다. 두 구간의 p95는 서로 더할 수 없습니다.</p>':'')+
    '<ul><li>최초 시험의 창 표시는 시작·출력 종료 시점에 기록했습니다. 전체 구간의 전면 여부가 확인되지 않은 최초 회차가 있습니다. 튜닝 비교는 OS가 주기적으로 관측한 전면 창과 문서 포커스 이벤트까지 검사합니다.</li><li>처리량의 끝 시각은 마지막 표식을 앱이 수신한 때입니다. 마지막 DOM 표식 확인은 그 뒤에 수행합니다. 표시 지연은 브라우저의 다음 애니메이션 프레임에서 관측한 값입니다.</li><li>출력 중 입력 표식을 읽기 위해 상단 네 줄을 예약합니다. 전체 화면을 스크롤하는 일반 셸 사용과 스크롤백의 실제 누적량은 달라질 수 있습니다.</li><li>Mac은 같은 앱 번들의 WebKit 저장소가 재사용될 수 있습니다. working set·RSS 합계에는 공유 페이지가 중복될 수 있으며, 측정 간격은 약 2초입니다.</li><li>운영체제마다 기기 한 대를 사용했습니다. CPU 온도와 클럭을 고정하지 않았고, 후보 순서를 바꿔 시간 순서의 영향을 줄였습니다. 세 쌍은 탐색용 표본으로 하드웨어 전체에 대한 신뢰 구간을 제공하지 않습니다.</li></ul>';
}
function matched(d,k){
  const best=d.picks?.[k];
  const select=(v,i)=>d.trials.find(t=>t.name===["confirm",k,v,i,"fresh"].join("-")+(d.pairedRounds?.[k+"-"+i]??"")&&t.eligible);
  const pairs=[];
  for(let i=1;i<=3;i++){const a=select("base",i),b=select(best,i); if(a&&b)pairs.push([a,b]);}
  return {best,pairs};
}
const burst=t=>t.stages.find(s=>s.rate===0);
const paced=t=>t.stages.find(s=>s.rate>0);
const passes=s=>s&&s.p95<100&&s.frame<250&&s.worst<3000&&s.mibps>=16*102400*.95/1048576;
function pairedStats(d,k) {
  const {best,pairs}=matched(d,k),as=pairs.map(p=>p[0]),bs=pairs.map(p=>p[1]);
  const stat=(ts,stage,key)=>median(ts.map(t=>stage(t)[key]));
  const rateA=stat(as,burst,"mibps"),rateB=stat(bs,burst,"mibps");
  const change=median(pairs.map(([a,b])=>percent(burst(a).mibps,burst(b).mibps)));
  const wins=pairs.filter(([a,b])=>burst(b).mibps>burst(a).mibps).length;
  const safe=["p95","frame"].every(key=>[burst,paced].every(stage=>stat(bs,stage,key)<=stat(as,stage,key)*1.1+1));
  const allPaced=bs.every(t=>passes(paced(t)));
  const outcome=pairs.length<3?(d.finished?"쌍 부족":"집계 중"):change<5||wins<2?"처리량 개선 미재현":!safe?"지연 허용폭 초과":!allPaced?"지속 부하 기준 미달":"개선 재현";
  return {best,pairs,as,bs,stat,rateA,rateB,change,wins,outcome};
}
export function bestView(tuning,refined) {
  const rows=[];
  for(const os of Object.keys(osNames))for(const k of stacks){
    const options=[tuning[os],refined[os]].filter(Boolean).map(d=>pairedStats(d,k)).filter(s=>s.pairs.length===3).sort((a,b)=>b.rateB-a.rateB);
    const fastest=options[0],confirmed=options.find(s=>s.outcome==="개선 재현");
    rows.push([osNames[os],names[k],fastest?labels[fastest.best]:"—",num(fastest?.rateB,2),fastest?fmtPct(fastest.change):"—",fastest?.outcome??"재검증 대기",confirmed?labels[confirmed.best]+" · "+num(confirmed.rateB,2)+" MiB/s":"—"]);
  }
  return table("16 MiB 포화 출력 · 독립 재검증 3쌍을 확보한 방식",["기기","후보","가장 빠른 선정안","처리량 중앙값 (MiB/s)","원본 대비 쌍별 변화","그 방식의 종합 판정","지연 기준도 통과한 최고값"],rows);
}
export function bestPlot(tuning,refined){
  const results=Object.entries(osNames).map(([os,name])=>({name,rows:stacks.map(k=>{
    const ranked=[tuning[os],refined[os]].filter(Boolean).map(d=>pairedStats(d,k))
      .filter(s=>s.pairs.length===3).sort((a,b)=>b.rateB-a.rateB);
    return {name:names[k],found:ranked.find(s=>s.outcome==="개선 재현"),tested:ranked.length>0};
  })}));
  const limit=Math.max(1,...results.flatMap(os=>os.rows.map(r=>r.found?.rateB??0)));
  const parts=results.map(os=>'<div><h4>'+os.name+'</h4>'+os.rows.map(r=>{
    const value=r.found;
    return '<div class="top-row"><div><b>'+r.name+'</b><span>'+(value?num(value.rateB,2)+' MiB/s':r.tested?'통과안 없음':'재검증 중')+'</span></div><div class="track"><i class="abbar new" style="width:'+((value?.rateB??0)*100/limit).toFixed(2)+'%"></i></div><small>'+(value?labels[value.best]+' · 원본 대비 '+fmtPct(value.change):'　')+'</small></div>';
  }).join("")+'</div>').join("");
  return '<figure class="viz best-plot"><figcaption><b>입력·표시 지연 기준까지 통과한 최고 처리량</b><span>1패널 16 MiB 포화 출력 · 세 쌍의 중앙값 · 막대는 같은 눈금</span></figcaption><div class="best-grid">'+parts+'</div></figure>';
}
function reportHost(os,d){
  if(!d) return '<h4>'+osNames[os]+'</h4><p class="note">이 기기의 튜닝 결과 회수 대기 중입니다.</p>';
  const sweep=[], confirm=[], bars=[],warm=[];
  for(const k of stacks){
    for(const v of Object.keys(labels).filter(v=>d.trials.some(t=>t.stack===k&&t.variant===v&&t.scenario==="sweep"))){
      const all=d.trials.filter(t=>t.stack===k&&t.variant===v&&t.scenario==="sweep"),a=all.filter(t=>t.eligible).map(burst);
      sweep.push([names[k],labels[v],a.length+"/"+all.length,num(median(a.map(s=>s.mibps)),2),num(median(a.map(s=>s.p95))),num(median(a.map(s=>s.frame)))]);
    }
    const {best,pairs,as,bs,stat,rateA,rateB,change,wins,outcome}=pairedStats(d,k);
    confirm.push([names[k],labels[best]??"선정 중",pairs.length+"/3",num(rateA,2),num(rateB,2),fmtPct(change),wins+"/"+pairs.length,num(stat(as,paced,"p95"))+" → "+num(stat(bs,paced,"p95")),num(stat(as,burst,"p95"))+" → "+num(stat(bs,burst,"p95")),num(stat(as,paced,"frame"))+" → "+num(stat(bs,paced,"frame")),num(stat(as,burst,"frame"))+" → "+num(stat(bs,burst,"frame")),outcome]);
    if(pairs.length) bars.push({name:names[k],rateA,rateB,outcome});
    if(os==="win"){
      const samples=m=>d.trials.filter(t=>t.scenario==="startup"&&t.stack===k&&t.round>0&&t.profileMode===m&&t.eligible);
      const fresh=samples("fresh"),reuse=samples("reused");
      warm.push([names[k],fresh.length+" / "+reuse.length,num(median(fresh.map(t=>t.start))),num(median(reuse.map(t=>t.start)))]);
    }
  }
  const max=Math.max(...bars.flatMap(b=>[b.rateA,b.rateB]));
  const extra=d.trials.filter(t=>!t.eligible||/-(?:retry|pairretry|reselect)\d+$/.test(t.name));
  const exceptions=extra.length?'<details><summary>'+osNames[os]+' 제외·보충 회차 '+extra.length+'건 보기</summary><div class="details-body">'+table("원래 시도와 보충 시도를 모두 기재했습니다",["후보","방식","시험","회차","판정","원인·구분"],extra.map(t=>[names[t.stack],labels[t.variant],({sweep:"탐색",confirm:"재검증",endurance:"10분",startup:"시작"})[t.scenario],t.round,t.eligible?"유효":"제외",t.eligible?"보충 실행":String(t.reason).includes("Malformed OpenSSH private key")?"앱 실행 전 SSH 키 준비 실패":t.foreground&&(!t.foreground.native||!t.foreground.dom)?"전면·포커스 조건 미충족":"완주 또는 정확성 검증 실패"]))+'</div></details>':"";
  const plot=bars.length?'<figure class="viz"><figcaption><b>원본과 선정안의 포화 처리량</b><span>MiB/s · 높은 값이 유리합니다. 동일 회차끼리 대응한 중앙값입니다.</span></figcaption><div class="abplot">'+bars.map(b=>'<div><b>'+b.name+'</b> <small>'+b.outcome+'</small>'+[["원본",b.rateA],["선정안",b.rateB]].map(([label,rate],i)=>'<div class="abrow"><span>'+label+'</span><div class="track"><i class="abbar '+(i?"new":"old")+'" style="width:'+(100*rate/max).toFixed(2)+'%"></i></div><b>'+num(rate,2)+'</b></div>').join("")+'</div>').join("")+'</div></figure>':"";
  return '<h4>'+osNames[os]+' · '+(d.finished?"재검증 집계":"측정 중")+'</h4>'+plot+
    '<details><summary>'+osNames[os]+' 재검증 회차 수·입력·표시 지연 보기</summary><div class="details-body">'+table(osNames[os]+" · 독립 재검증, 동일 회차끼리 대응",["후보","선정한 방식","유효 쌍","원본 MiB/s","선정안 MiB/s","쌍별 변화 중앙값","더 빨랐던 쌍","16패널 입력 p95 (ms)","포화 입력 p95 (ms)","16패널 표시 p95 (ms)","포화 표시 p95 (ms)","판정"],confirm)+'</div></details>'+
    '<details><summary>'+osNames[os]+' 탐색 단계의 세 방식 비교</summary><div class="details-body">'+table("단일 패널 · 16 MiB 포화 출력",["후보","방식","유효/실행","MiB/s","입력 p95 (ms)","표시 p95 (ms)"],sweep)+'</div></details>'+exceptions+
    (warm.length&&d.trials.some(t=>t.scenario==="startup")?table("Windows · 새 프로필과 한 번 사용한 프로필의 첫 셸 응답",["후보","유효 회차 (새 경로 / 재사용)","새 경로 중앙값 (ms)","재사용 중앙값 (ms)"],warm):"");
}
function endurance(d,os){
  const rows=(d?.trials??[]).filter(t=>t.scenario==="endurance").map(t=>{
    const s=t.eligible?paced(t):null;
    return [osNames[os],labels[t.variant],t.eligible?(passes(s)?"기준 통과":"성능 미달"):"전면·수신 미검증",num(s?.n),num(s?.p95),num(s?.frame),num(s?.worst),num(s?.mibps,3),num(t.eligible?t.memory?.peak:null),t.memory?t.memory.withWeb+"/"+t.memory.samples:"—"];
  });
  return rows;
}
export function tuningView(tuning,refined){
  return '<h3>출력 전달 방식을 바꾼 뒤 재측정</h3><p>한 기기에서 후보별로 같은 릴리스 바이너리의 모드만 바꿨습니다. Electron과 Tauri는 바이트로 직접 전달했고 Wails는 Go 버퍼를 재사용하고 웹뷰 디코딩을 바꿨습니다. 선읽기 모드는 화면에 쓰는 동안 다음 조각 하나를 미리 요청합니다.</p>'+
    '<ol class="flow"><li><b>세 방식 탐색</b><span>단일 패널 16 MiB 포화 부하를 원본·전송 개선·선읽기로 각각 3회 실행합니다.</span></li><li><b>후보별 방식 선정</b><span>유효 2회 이상에서 입력·표시 p95가 원본 대비 10% + 1 ms 이내인 방식 중 처리량이 큰 쪽을 고릅니다. 조건에 맞는 방식이 없으면 가장 빠른 안을 재검증합니다.</span></li><li><b>새 회차로 재검증</b><span>원본과 선정안을 번갈아 실행합니다. 16패널 30초와 한 패널 16 MiB 포화를 한 쌍으로 세 번 반복합니다.</span></li></ol>'+
    Object.entries(tuning).map(([os,d])=>reportHost(os,d)).join("")+
    '<h3>2차 튜닝 · 화면 쓰기 대기열 확대</h3><p>Windows의 첫 탐색에서 세 후보 모두 한 조각을 미리 읽으면 빨라졌습니다. 이를 바탕으로 xterm.js의 다음 쓰기를 최대 네 건까지 허용하는 방식을 추가했습니다. 원본·1차에서 선정한 방식·새 방식을 같은 바이너리로 다시 비교합니다. 각 회차의 측정 전에는 한글·이모지·ANSI가 섞인 출력 188,435바이트를 한 바이트씩 대조합니다.</p>'+
    Object.entries(refined).map(([os,d])=>reportHost(os,d)).join("")+
    table("Wails · 16패널 10분 재현",["기기","방식","판정","입력 수","입력 p95 (ms)","표시 p95 (ms)","최대 표시 (ms)","MiB/s","회차 최대 RAM (MiB)","웹뷰 확인 표본/전체"],Object.entries(refined).flatMap(([os,d])=>endurance(d,os)))+
    '<p class="note">10분 재현은 회차당 입력 300건입니다. 메모리 정점은 같은 앱 실행의 기능 검사와 마지막 짧은 포화 출력까지 포함합니다. 플랫폼마다 원본과 선정안을 각 1회 실행하므로 드문 지연의 발생 확률을 추정하기는 어렵습니다.</p>'+
    '<p class="note">재현 판정은 유효 3쌍, 2쌍 이상 처리량 증가, 쌍별 증가율 중앙값 5% 이상, 입력·표시 p95 허용 범위 충족과 세 번의 지속 부하 기준 통과를 요구합니다. 포화 16 MiB의 회차당 입력은 4건이라 그 회차의 p95는 최댓값입니다. 최댓값 탐색 범위는 이 구현과 부하에 한정됩니다.</p>';
}

