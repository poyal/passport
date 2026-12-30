// Trial controller only. A real idle desktop has no marker confirmation.
// A newer confirmation must not restart the grace period for an older gap.
export function tracker(){
  let expected=0,serial=0,waiting=0,submitted=0,requests=0;
  return {
    confirm(id){
      if(Number.isInteger(id)&&id>expected&&id<=60&&id%16>0&&id%16<=12)expected=id;
    },
    pending(last){return expected>last},
    assess(now,last,painted,visible,reset=false){
      const atReset=reset===true&&last===0;
      if(!visible||!Number.isSafeInteger(last)||(!atReset&&(last<=0||last%16<1||last%16>12))||last>=expected||
          !Number.isSafeInteger(painted)||painted<2||painted>0x7fffffff){
        waiting=0;return 0;
      }
      if(serial!==painted||waiting===0){serial=painted;waiting=now;return 0;}
      return now-waiting>=1250&&serial>submitted&&requests<2?serial:0;
    },
    sent(id){submitted=id;requests++;}
  };
}
function requestRenewal(app,serial){
  return app.evaluate((_,n)=>{
    const sessions=globalThis.desktopLabWorkers;
    return sessions.size===1&&sessions.values().next().value.renew(n);
  },serial);
}
// Only the instrumented source can attest the neutral marker before round
// one. A first frame or startup delta is not proof that desktop changes work.
export async function checkOpening(app,neutral,read,wait,now=()=>performance.now()){
  if(neutral!==0)throw Error('unconfirmed opening marker');
  const gate=tracker(),start=now();
  gate.confirm(1);
  let sent=0,seen=-1;
  for(let i=0;i<=36;i++){
    const {id,serial,visible}=await read();
    seen=visible===true?id:-1;
    if(seen===0)break;
    const n=gate.assess(now(),0,serial,visible===true,true);
    if(!sent&&n&&await requestRenewal(app,n)){gate.sent(n);sent=n;}
    if(i!==36)await wait(175);
  }
  return [seen,sent,Math.round(now()-start)];
}
// The previous chart ended at 60 and the source confirmed a neutral strip.
// Never treat a merely idle or unrecognized desktop as a missed reset.
export async function checkReset(app,read,wait,now=()=>performance.now()){
  const gate=tracker(),start=now();
  gate.confirm(1);
  let sent=0,seen=-1;
  for(let i=0;i<21;i++){
    const {id,serial}=await read();
    seen=id;
    if(id===0)break;
    const n=gate.assess(now(),0,serial,id===60,true);
    if(!sent&&n&&await requestRenewal(app,n)){gate.sent(n);sent=n;}
    if(i!==20)await wait(175);
  }
  return [seen,sent,Math.round(now()-start)];
}
export function watchChart(page,app){
  const gate=tracker();
  let busy=false,stopped=false,error,last=0;
  const checks=[];
  const tick=async()=>{
    if(busy||stopped||error||!gate.pending(last))return;
    busy=true;
    try{
      const info=await page.evaluate(()=>window.passportLabProgress());
      if(stopped)return;
      last=info.last;
      const serial=gate.assess(performance.now(),last,info.serial,info.visible,info.reset);
      if(!serial)return;
      const ok=await requestRenewal(app,serial);
      if(ok){gate.sent(serial);checks.push([serial,last]);}
    }catch(e){error=e;}finally{busy=false;}
  };
  const timer=setInterval(tick,175);
  return {
    confirm(id){gate.confirm(id)},
    async finish(allowLate){
      clearInterval(timer);
      const pause=ms=>new Promise(r=>setTimeout(r,ms));
      const deadline=performance.now()+(allowLate?3200:0);
      while(!error&&performance.now()<deadline&&gate.pending(last)){
        await tick();
        if(gate.pending(last))await pause(80);
      }
      stopped=true;
      while(busy)await pause(10);
      if(error&&allowLate)throw error;
      return checks;
    }
  };
}
