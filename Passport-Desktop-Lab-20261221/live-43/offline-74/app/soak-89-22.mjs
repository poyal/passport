// Opt-in, isolated, view-only. The accelerated sender never takes an address.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {checkpoints,paintCheckpoints} from './checkpoint-89.mjs';
import {startMonitor} from './resources-88-17.mjs';
import {observe,chartOutcome,readMarkerStages} from './observe.mjs';

const seconds={fast15:15,pulse15:15,fast120:120,wall15:900,wall120:7200,cancel:20,drop:20,live15:900,live120:7200};
const sum=a=>a.reduce((s,n)=>s+n,0);
const stamp=()=>Math.round(performance.now());
export function resourceStats(rows,elapsed,period){
  assert(rows.length>=2,'resource sampler ended early');
  const first=rows[0],last=rows.at(-1);
  assert(period===1000||period===5000);
  for(const [i,r] of rows.entries()){
    assert(r.length===10&&r.every(n=>Number.isSafeInteger(n)&&n>=0));
    if(i){
      const prev=rows[i-1];
      assert(r[0]>prev[0]&&r[0]-prev[0]<=period*3+1500,'resource sampling gap');
      for(const k of [1,3,5])assert(r[k]>=prev[k],'CPU clock regressed');
    }
  }
  assert(last[0]+period*2+3000>=elapsed,'resource tail missing');
  const summary=[1,3,5].map(k=>({
    corePct:Math.round(1000*(last[k]-first[k])/(last[0]-first[0]))/10,
    privateKiB:[first[k+1],last[k+1],Math.max(...rows.map(r=>r[k+1]))],
    handles:[first[7+(k-1)/2],last[7+(k-1)/2],Math.max(...rows.map(r=>r[7+(k-1)/2]))]
  }));
  return {samples:rows.length,first:first[0],last:last[0],summary};
}
export function guardGrowth(rows){
  // Ignore warm-up. Stop if 3 successive one-minute means grow without
  // a pause by a large amount, or an absolute limit is crossed.
  const groups=new Map();
  for(const r of rows){
    const memory=r[2]+r[4]+r[6],handles=r[7]+r[8]+r[9];
    assert(memory<3*1024*1024&&handles<20000,'absolute resource guard');
    const index=Math.floor(r[0]/60000);
    if(index>0){
      if(!groups.has(index))groups.set(index,[]);
      groups.get(index).push([memory,handles]);
    }
  }
  const complete=[...groups.values()].slice(0,-1);
  if(complete.length<3)return;
  for(const k of [0,1]){
    const [a,b,c]=complete.slice(-3).map(g=>sum(g.map(r=>r[k]))/g.length);
    assert(!(c>b&&b>a&&c-a>(k?250:128*1024)),'sustained resource growth');
  }
}

export function verifySettled(readings){
  assert(Array.isArray(readings));
  const goals=[17,33,49,60];
  for(const [i,id] of goals.entries()){
    const a=readings.slice(i*3,i*3+3);
    assert.equal(a.length,3,'incomplete still observation');
    for(const [j,r] of a.entries()){
      assert(r.length===6&&r.every(x=>Number.isSafeInteger(x)&&x>=0));
      assert(r[0]===id&&r[5]===[100,300,550][j]&&r[1]>=r[5]-5&&r[1]<r[5]+200,'invalid still observation');
      assert(r[2]===0&&r[3]===0,'text changed while stationary');
    }
  }
  assert.equal(readings.length,12);
}

export async function runSoak({app,page,dir,state,soak,source,observer}){
  const duration=seconds[soak],live=soak.startsWith('live'),cancel=soak==='cancel',drop=soak==='drop';
  assert(duration&&live===!!source);
  const pulseTrial=soak==='pulse15',instrumented=live||pulseTrial;
  let notice=0;
  const started=stamp(),elapsed=()=>stamp()-started;
  const stop=new AbortController(),sample=checkpoints();
  const samples=[],rounds=[],observations=[],resources=[],pulses=[],stages=[];
  // Keep the final report bounded. A stopped trial still has the last
  // complete counters even if its final diagnostic line cannot be written.
  let fromPulse=0,fromStage=0;
  const flushTrace=()=>{
    if(soak!=='live120')return instrumented?{pulses,stages}:{};
    if(fromPulse!==pulses.length||fromStage!==stages.length){
      console.log('soakWindow='+JSON.stringify([fromPulse,fromStage,pulses.slice(fromPulse),stages.slice(fromStage)]));
      fromPulse=pulses.length;fromStage=stages.length;
    }
    return {traceSize:[fromPulse,fromStage]};
  };
  const canvas=page.locator('canvas[data-lab-canvas]');
  await canvas.waitFor({state:'attached',timeout:5000});
  const monitor=await startMonitor(app,dir,duration);
  let lastPulse=0,opening=null;
  const history=()=>app.evaluate(async (_,cursor)=>{
    if(!Number.isSafeInteger(cursor)||cursor<0)throw Error('invalid chart cursor');
    // A CDP evaluation may interrupt record() between the cumulative
    // increment and deletion of the old row. Only read on a fresh JS turn.
    await new Promise(resolve=>setTimeout(resolve,0));
    const h=globalThis.desktopLabTrace;
    const info=h.summary();
    const gap=info.retained+info.evicted+info.all.missing-info.last;
    if(gap){
      const keys=Array.from(h.rows.keys());
      info.range=[Math.min(...keys),Math.max(...keys),keys.length,h.rows.size,
        h.past?.missing,info.first,info.windows.reduce((n,v)=>n+v.missing,0)];
    }
    return {h:info,pulses:h.chartPulses.slice(cursor),mode:h.windowTrial,traffic:h.traffic,watch:h.watch,reader:h.reader,renewals:h.renewals,screenEvents:h.screenEvents,refresh:h.chartRefresh,deadline:h.discardedAtDeadline,
      error:globalThis.desktopLabRelayError??null,workers:globalThis.desktopLabWorkers.size,
      slots:globalThis.desktopLabSlotCount(),helpers:globalThis.desktopLabAudit.helpers};
  },pulses.length).then(v=>{
    for(const pulse of v.pulses){
      assert.equal(pulse[0],pulses.length+1,'missing chart sample');
      pulses.push(pulse);
    }
    if(v.pulses.length)lastPulse=elapsed();
    if(instrumented)stages.push([elapsed(),pulses.length,v.h.last,v.h.all.submitted,v.h.all.presented]);
    return v;
  });
  let lastCheck=0,lastChange=0,previous=0,requested=0,charts,chartError,chartDone=false;
  let points=paintCheckpoints(),fixtureAttached=false;
  const samplesOfPaint=(batch,final=false)=>{
    const data=points(batch,final);
    observations.push([elapsed(),data.length,data[0]?.[0]??0,data.at(-1)?.[0]??0,
      data.reduce((v,r)=>Math.max(v,r[1]),0)]);
    if(final)points=paintCheckpoints();
  };
  const checkpoint=(v,final=false)=>{
    if(v.h.range)console.log('historyGap='+JSON.stringify([v.h.last,v.h.evicted,v.h.retained,v.h.all.missing,v.h.late,v.h.invalid,v.h.range]));
    const p=sample(v.h,final);
    samples.push([elapsed(),p.serials,p.submitted,p.presented,p.mvsUs,p.writeUs,v.h.retained]);
    lastCheck=elapsed();
  };
  try{
    if(live){
      console.log('firstCanvas=1');
      let priorDisplays=(await state()).delivered;
      charts=observer.measure(page,source,app,false,null,true,{
        cycles:duration/60,signal:stop.signal,paint:samplesOfPaint,
        opening(value){opening=value;},
        async round(result){
          const delivered=(await state()).delivered;
          const reason=chartOutcome(result,delivered-priorDisplays);
          priorDisplays=delivered;
          const glyphs=result.rows.every(r=>r.glyph&&r.glyph.diff===0&&r.glyph.inkLost===0);
          const wrong=result.rows.some(r=>r.glyph&&(r.glyph.diff||r.glyph.inkLost))||
            result.restored.some(r=>r[2]||r[3])||result.quality.finalGlyph?.diff||result.quality.finalGlyph?.inkLost;
          let settled=true;
          try{verifySettled(result.restored)}catch{settled=false}
          const group={n:rounds.length+1,offset:elapsed(),reason,clock:result.clock,
            reset:result.reset,requested:result.requested,
            sightings:result.rows.map(r=>r.sightings),pipe:result.rows.map(r=>r.pipe),
            batchSpans:result.rows.map(r=>r.batchSpan),
            splits:result.rows.map(r=>r.split),
            ms:result.rows.map(r=>r.ms),restored:result.restored,glyphs,settled,
            finalText:result.quality.finalGlyph?.diff===0&&result.quality.finalGlyph?.inkLost===0,
            confirmed:result.summary.all.confirmed,backwards:result.quality.backwards};
          console.log('round='+JSON.stringify(group));
          // Timing uncertainty or a missing probe invalidates the final
          // verdict, but still retain the remaining rounds for diagnosis.
          assert(!wrong&&!group.backwards,'chart mismatch');
          assert(result.summary.all.shown>0&&reason!=='initial-only','frozen chart');
          rounds.push(group);
        }
      }).then(()=>{chartDone=true},e=>{chartError=e});
    }else{
      await page.evaluate(observe,{segmented:true,fixture:true,mask:Buffer.alloc(7680).toString('base64')});
      fixtureAttached=true;
    }
    let lastProgress=0;
    for(;;){
      if(chartError)throw chartError;
      const v=await history();
      const now=elapsed();
      const reading=monitor.latest();
      if(reading&&reading!==resources.at(-1)){
        resources.push(reading);
        if(duration>=900)guardGrowth(resources);
      }
      if(v.h.last!==previous){lastChange=now;previous=v.h.last;}
      assert(now<duration*1000+30000,'soak overrun');
      if(v.error&&!drop)throw Error('receiver failed: '+v.error+' after '+now+'ms at input '+v.h.last);
      if(!v.workers&&!v.helpers)break;
      // The sampling timer runs on a separate thread even when the Mac is
      // idle. Report a missing diagnostic stream apart from a frozen chart.
      if(live&&v.workers)assert(now-lastPulse<6000,'chart sampling stopped');
      if(pulseTrial&&!notice&&now>=1400&&v.h.last===2){
        // A specific synthetic update is withheld at serial 2, with
        // the same controller, worker, helper and acknowledgement path.
        assert.equal(await canvas.getAttribute('data-frame'),'2');
        assert(await app.evaluate(()=>globalThis.desktopLabWorkers.values().next().value.renew(2)));
        notice=now;
      }
      if(cancel&&!requested&&now>3500){
        assert.equal(v.slots,1);
        requested=stamp();
        await page.getByRole('button',{name:'원격 화면 1 닫기',exact:true}).evaluate(b=>b.click());
        continue;
      }
      if(requested)assert(stamp()-requested<7000,'cancel timeout');
      if(!live&&!requested)assert(now-lastChange<7500,'stalled fixture');
      if(now-lastCheck>=(duration>=900?5000:500)&&!requested){
        checkpoint(v);
        if(!live)samplesOfPaint(await page.evaluate(()=>window.takePassportPaints()));
      }
      if(now-lastProgress>=30000){
        if(soak==='live120')flushTrace();
        console.log('progress='+JSON.stringify([now,v.h.last,v.h.all.presented,v.h.retained]));
        if(soak==='wall120'&&reading)console.log('wallResources='+JSON.stringify(reading));
        lastProgress=now;
      }
      await delay(duration>=900?500:100);
    }
    const durationMs=elapsed();
    const rows=await monitor.stop();
    if(live){
      if(chartError)throw chartError;
      assert(chartDone&&rounds.length===duration/60,'chart stopped early');
    }else{
      const end=await page.evaluate(()=>window.finishPassportChart());
      fixtureAttached=false;
      samplesOfPaint(end,true);
    }
    const end=await history(),s=await state();
    const closeMs=requested?stamp()-requested:null;
    assert.equal(s.helpers+s.alive+end.workers+end.slots,0);
    assert(s.started===1&&s.ended===1&&s.helpersStarted===1&&s.delivered>1);
    assert.equal(s.invalidCommand+s.foreignStop+s.unknownNext,0);
    assert.equal(end.mode,3);
    let lastBatch=null;
    if(pulseTrial){
      assert(notice>=1400&&end.renewals.length===1&&end.refresh?.[0]===2);
      assert(pulses.length>=25&&pulses.at(-1)[7]===4800);
      assert(pulses.some(v=>v[2]>v[3]&&v[7]===2));
      const final=await app.evaluate(readMarkerStages,[4800]);
      lastBatch=final[4800]?.batch;
      assert(lastBatch&&lastBatch[0]>=1&&lastBatch[1]>=0);
    }
    if(drop||cancel){
      assert(end.h.last>0&&end.h.last<6400);
      if(drop)assert.equal(end.error,'receiver');
      else assert(requested&&closeMs<7000&&!end.error);
    }else{
      assert(!end.error);
      checkpoint(end,true);
      assert.equal(end.h.all.presented,s.delivered);
      assert.equal(sum(samples.map(a=>a[2])),end.h.last);
      assert.equal(sum(samples.map(a=>a[3])),s.delivered);
      assert(durationMs>=duration*1000-3000,'early termination');
      if(live){
        assert(end.traffic&&end.traffic.ms>=duration*1000-50);
        assert.equal(end.deadline,0,'unfinished final input');
      }else assert.equal(end.h.last,duration*(soak==='wall15'?40:soak==='wall120'?144:320));
    }
    const counts=resourceStats(rows,durationMs,duration>=900?5000:1000);
    const result={soak,durationMs,closeMs,inputs:end.h.last,retained:end.h.retained,evicted:end.h.evicted,
      outputs:s.delivered,paintCount:sum(observations.map(a=>a[1])),segments:observations.length,
      checkpoints:samples.length,rounds:rounds.length,counts,
      ...(live?{opening}:{}),
      ...(live||pulseTrial?{traffic:end.traffic,reader:end.reader,watch:end.watch,renewals:end.renewals,screenEvents:end.screenEvents,refresh:end.refresh}:{}),
      ...(pulseTrial?{notice,lastBatch}:{}),
      missingSplits:rounds.reduce((n,t)=>n+t.splits.filter(s=>!s).length,0),
      missingPipe:rounds.reduce((n,t)=>n+t.pipe.filter(s=>!s).length,0),
      missingBatches:rounds.reduce((n,t)=>n+t.batchSpans.filter(s=>!s).length,0),
      incompleteRounds:rounds.filter(r=>r.reason!=='complete'||!r.glyphs||!r.settled||!r.finalText).length,
      ended:s.ended,alive:s.alive,helpers:s.helpers,slots:end.slots,error:end.error};
    assert(result.paintCount>0);
    console.log('soakData='+JSON.stringify({samples,observations,resources:rows,...flushTrace()}));
    console.log('soakResult='+JSON.stringify(result));
    assert.equal(result.incompleteRounds,0,'incomplete observation; keep as diagnostic only');
    assert.equal(result.missingSplits,0,'incomplete stage timing; keep as diagnostic only');
    assert.equal(result.missingPipe+result.missingBatches,0,'incomplete handoff or batch timing; keep as diagnostic only');
  }catch(err){
    // Persist numeric progress even when a chart assertion prevents final totals.
    if(live||pulseTrial||soak==='wall120'){
      const tail=await history().catch(()=>null);
      console.log('soakInterrupted='+JSON.stringify({elapsed:elapsed(),samples,observations,resources,...(soak==='live120'?flushTrace():{pulses,stages}),
        last:tail?.h.last,outputs:tail?.h.all.presented,renewals:tail?.renewals,screenEvents:tail?.screenEvents,refresh:tail?.refresh,opening}));
    }
    throw err;
  }finally{
    stop.abort();
    if(charts)await charts;
    if(fixtureAttached)await page.evaluate(()=>window.finishPassportChart?.()).catch(()=>{});
    await monitor.stop();
  }
}
