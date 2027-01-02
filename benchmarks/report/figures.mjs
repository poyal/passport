import { ids, median, stacks } from "./data.mjs";

export const names = {electron:"Electron",wails:"Wails",tauri:"Tauri"};
export const osNames = {win:"Windows",mac:"Mac mini"};
export const num = (n,digits=1) => Number.isFinite(n) ? n.toLocaleString("ko-KR",{maximumFractionDigits:digits}) : "—";
const average = (rows,key) => rows.length ? rows.reduce((sum,r)=>sum+r[key],0)/rows.length : null;
const pct = (n,max) => Number.isFinite(n)&&max>0 ? (100*n/max).toFixed(3)+"%" : "0%";

export function startPhases(res) {
  const panels=Object.entries(res).map(([os,d])=>{
    const groups=stacks.map(k=>{
      const a=d.rows.filter(r=>r.stack===k&&r.scenario==="startup"&&Number.isFinite(r.windowMs)&&Number.isFinite(r.shellAfterWindowMs));
      return {k,n:a.length,window:average(a,"windowMs"),shell:average(a,"shellAfterWindowMs"),total:average(a,"start")};
    });
    const max=Math.max(...groups.map(g=>g.total??0));
    const lines=groups.map(g=>'<div class="phase-row"><div><b>'+names[g.k]+'</b><strong>'+num(g.total,0)+' <small>ms</small></strong></div><div class="phase-rail" aria-hidden="true"><i style="width:'+pct(g.window,max)+'"></i><i style="width:'+pct(g.shell,max)+'"></i></div><p>'+num(g.window,0)+' ms 화면 준비 <span>+</span> '+num(g.shell,0)+' ms 셸 응답</p></div>').join("");
    return '<div data-phase="'+os+'"><p class="phase-host">'+osNames[os]+' · 산술평균 · 후보별 '+groups.map(g=>g.n).filter((n,i,a)=>a.indexOf(n)===i).join("~")+'회</p>'+lines+'</div>';
  });
  return '<figure class="phase-figure"><figcaption><b>첫 셸 응답까지, 어디서 시간이 들까요?</b></figcaption><div class="phase-switch interactive" role="group" aria-label="시작 구간 기기"><button type="button" data-phase-key="win" aria-pressed="true">Windows</button><button type="button" data-phase-key="mac" aria-pressed="false">Mac mini</button></div>'+panels.join("")+'<div class="legend phase-legend"><span><i></i>실행 → 화면 준비</span><span><i></i>화면 준비 → 셸 응답</span></div></figure>';
}

export function loadMap(res) {
  return '<figure class="viz"><figcaption><b>16패널을 10분간 실행한 각 회차의 입력 지연</b><span>입력 왕복 p95 · 최초 판정 아래에 완료된 전면 재측정 결과를 표시합니다.</span></figcaption><div class="matrix-pair">'+Object.entries(res).map(([os,d])=>{
    let rows="";
    for(const k of stacks){
      let cells="";
      for(let i=1;i<=3;i++){
        const r=d.rows.find(row=>row.stack===k&&row.scenario==="sustained"&&row.round===i);
        const time=["통과","기준 미달"].includes(r?.status)?r.stages.find(s=>s.wire)?.p95:null;
        const valid=Number.isFinite(time), level=!valid?"none":time<100?"fast":time<1000?"slow":"severe";
        const label=!valid?(r?.status||"대기"):time<1000?num(time)+" ms":num(time/1000,2)+"초";
        const rerun=d.retests.flatMap(g=>g.rows).findLast(row=>row.stack===k&&row.scenario==="sustained"&&row.round===i);
        const newer=rerun&&["통과","기준 미달"].includes(rerun.status)?rerun.stages.find(s=>s.wire)?.p95:null;
        cells+='<td class="time-cell '+level+'">'+label+(rerun?'<small class="retry-cell">재측정 '+(Number.isFinite(newer)?num(newer)+' ms':rerun.status)+'</small>':'')+'</td>';
      }
      rows+='<tr><th scope="row">'+names[k]+'</th>'+cells+'</tr>';
    }
    return '<div class="matrix-box"><table><caption>'+osNames[os]+'</caption><thead><tr><th scope="col">후보</th><th scope="col">1회</th><th scope="col">2회</th><th scope="col">3회</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
  }).join("")+'</div><div class="legend heat-legend"><span><i class="fast"></i>100 ms 미만</span><span><i class="slow"></i>100 ms~1초 미만</span><span><i class="severe"></i>1초 이상</span><span><i class="none"></i>유효값 없음</span></div></figure>';
}

export function soakMap(res){
  const tables=Object.entries(res).map(([os,host])=>{
    const controlled=os==="mac";
    const evidence=controlled?host.retests.flatMap(d=>d.rows):host.rows;
    const rows=stacks.map(k=>{
      const complete=evidence.filter(r=>r.stack===k&&r.scenario==="soak"&&["통과","기준 미달"].includes(r.status)&&r.stages.length===6);
      const cells=Array.from({length:6},(_,stage)=>{
        const n=median(complete.map(r=>r.stages[stage].p95)),level=!Number.isFinite(n)?"none":n<100?"fast":n<1000?"slow":"severe";
        return '<td class="soak-cell '+level+'">'+(Number.isFinite(n)?num(n,0):"—")+'</td>';
      }).join("");
      return '<tr><th scope="row">'+names[k]+'<small>'+complete.length+'/3회</small></th>'+cells+'</tr>';
    }).join("");
    return '<div class="matrix-box"><table><caption>'+osNames[os]+' · '+(controlled?"전면 재측정":"최초 실행")+'</caption><thead><tr><th scope="col">후보</th>'+[5,10,15,20,25,30].map(m=>'<th scope="col">'+m+'분</th>').join("")+'</tr></thead><tbody>'+rows+'</tbody></table></div>';
  }).join("");
  return '<figure class="viz soak-map"><figcaption><b>30분 동안 입력 지연이 어떻게 변했을까요?</b><span>5분 구간별 입력 p95 (ms) · 완주한 회차의 중앙값 · 매 구간 사이에 16개 세션 재연결</span></figcaption><div class="matrix-pair">'+tables+'</div><p class="fig-note">초록은 100 ms 미만, 노랑은 100 ms 이상, 빨강은 1초 이상입니다. — 표시는 완주 기록을 기다리는 구간입니다.</p></figure>';
}
export function burstRange(res){
  const panels=Object.entries(res).map(([os,host])=>{
    const trials=(os==="win"?host.rows:host.retests.flatMap(r=>r.rows))
      .filter(r=>r.scenario==="burst"&&["통과","기준 미달"].includes(r.status));
    const groups=stacks.map(k=>{
      const rows=trials.filter(r=>r.stack===k);
      const speeds=[16,1024].map(size=>median(rows.flatMap(r=>r.stages.filter(s=>s.size===size&&s.wire).map(s=>s.throughput))));
      return {k,n:rows.length,speeds};
    });
    const max=Math.max(1,...groups.flatMap(g=>g.speeds).filter(Number.isFinite));
    return '<h4>'+osNames[os]+' · '+(os==="win"?"최초 실행":"전면 재측정")+'</h4><div class="abplot">'+groups.map(g=>'<div><b>'+names[g.k]+'</b> <small>'+g.n+'/3회</small>'+g.speeds.map((value,i)=>'<div class="abrow"><span>'+(i?"1 GiB":"16 MiB")+'</span><div class="track"><i class="abbar '+(i?"new":"old")+'" style="width:'+pct(value,max)+'"></i></div><b>'+num(value,2)+'</b></div>').join("")+'</div>').join("")+'</div>';
  }).join("");
  return '<figure class="viz"><figcaption><b>출력량이 16 MiB에서 1 GiB로 커지면?</b><span>튜닝 전 프로토타입 · 완주 회차의 처리량 중앙값(MiB/s) · 같은 기기 안에서 동일 눈금</span></figcaption>'+panels+'</figure>';
}
export function productVolume(res) {
  const sizes=[16,64,256,1024];
  const first=Object.fromEntries(Object.entries(res).map(([os,d])=>[os,d.product.runs.find(r=>r.id===ids[os].base)?.burst??[]]));
  const values=sizes.map(size=>Object.keys(osNames).map(os=>first[os].find(s=>s.size===size)?.p95));
  const top=Math.max(1,Math.ceil(Math.max(0,...values.flat().filter(Number.isFinite))/1000));
  const groups=sizes.map((size,i)=>'<div class="volume-group"><div class="volume-pair">'+values[i].map((v,j)=>{
    const os=Object.keys(osNames)[j],valid=Number.isFinite(v);
    return '<div class="volume-column" aria-label="'+osNames[os]+' '+size+' MiB '+(valid?num(v)+' ms':'완료값 없음')+'"><div class="column-meter '+os+(valid?'':' missing')+'" style="height:'+pct(v,top*1000)+'"><b>'+(valid?num(v/1000,2)+'초':'미완료')+'</b></div></div>';
  }).join("")+'</div><b>'+num(size)+' <small>MiB</small></b></div>').join("");
  return '<figure class="viz volume"><figcaption><b>Passport 1.4.1 · 대량 출력 중 한 번의 입력이 돌아오기까지</b><span>첫 전체 시험 · 입력 왕복 p95</span></figcaption><div class="legend os-legend"><span><i></i>Windows</span><span><i></i>Mac mini</span></div><div class="volume-scroll"><div class="volume-grid"><div class="volume-axis" aria-hidden="true"><span>'+top+'초</span><span>'+num(top/2)+'초</span><span>0</span></div>'+groups+'</div></div><p class="fig-note">출력량별로 두 기기의 관측값을 표시했습니다. Windows 1,024 MiB 단계는 제한 시간 안에 끝나지 않았습니다.</p></figure>';
}

export function imeMatrix(res) {
  const tables=Object.entries(res).map(([os,d])=>{
    const rows=stacks.map(k=>{
      const cells=["control","ime"].map(sc=>{
        const a=d.ime.filter(r=>r.stack===k&&r.scenario===sc),passed=a.filter(r=>r.pass).length;
        const units=a.map(r=>r.pass?'<i class="pass">✓</i>':'<i class="fail">×</i>').join("");
        return '<td><div class="ime-cell"><span class="units" aria-hidden="true">'+units+'</span><b>'+passed+'/'+a.length+'</b></div></td>';
      });
      return '<tr><th scope="row">'+names[k]+'</th>'+cells.join("")+'</tr>';
    });
    return '<div class="matrix-box"><table><caption>'+osNames[os]+'</caption><thead><tr><th>후보</th><th>일반 입력란</th><th>터미널</th></tr></thead><tbody>'+rows.join("")+'</tbody></table></div>';
  });
  return '<figure class="viz"><figcaption><b>두벌식 조합·삭제 성공 횟수</b><span>표식 하나가 실제 시험 한 회입니다.</span></figcaption><div class="matrix-pair">'+tables.join("")+'</div></figure>';
}

export function progressChart(rows,states) {
  const counts=states.map(s=>rows.filter(r=>r.status===s).length);
  return '<div class="progress-track" aria-hidden="true">'+counts.map((n,i)=>n?'<i class="state-'+i+'" style="width:'+pct(n,rows.length)+'"></i>':"").join("")+'</div><div class="progress-key">'+states.map((s,i)=>'<span><i class="state-'+i+'"></i>'+s+' <b>'+counts[i]+'</b></span>').join("")+'</div>';
}

