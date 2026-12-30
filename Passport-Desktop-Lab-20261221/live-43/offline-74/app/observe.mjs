// One 48-event chart. Only synthetic IDs, quality counts and timing data leave the
// display. The renderer never returns pixels and the source uses no disk files.
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const now=()=>performance.timeOrigin+performance.now();
const round=v=>Math.round(v*10)/10;
const number=i=>16*Math.floor(i/12)+i%12+1;
const phase=id=>id%16>=10?'sustained':id%16===9?'onset':id===1?'start':id%16===1?'transition':'still';

// Only the active chart promises visible changes. An idle desktop can be still.
export function chartOutcome(result,delivered){
  if(!result.valid)return 'clock';
  const a=result.summary.all;
  if(a.total!==48||a.confirmed!==48)return 'source';
  if(delivered<=1)return 'initial-only';
  if(a.shown!==a.total||result.quality.backwards||result.quality.finalId!==60)return 'incomplete';
  return 'complete';
}
export function report(rows){
  function summarize(a){
    const good=a.filter(r=>r.source&&r.ms!==null);
    const times=good.map(r=>r.ms).sort((x,y)=>x-y);
    return {total:a.length,confirmed:a.filter(r=>r.source).length,shown:good.length,
      timely:times.filter(t=>t<850).length,
      p50:times.length?round((times[(times.length-1)>>1]+times[times.length>>1])/2):null,
      p95:times.length?times[Math.ceil(.95*times.length)-1]:null,max:times.at(-1)??null};
  }
  return Object.fromEntries(['all','start','still','onset','sustained','transition'].map(k=>
    [k,summarize(k==='all'?rows:rows.filter(r=>phase(r.id)===k))]));
}

// A visible marker can originate in any update since the previous output.
// Preserve the span of the batch. Do not attribute its last header to the
// first change, or treat host/transport/backlog time as network latency.
// The first update in the visible batch can be far earlier than its last.
// Negative or unavailable queue ages carry no evidence of zero waiting.
export function batchQueue(timeline,serial){
  const batch=batchWindow(timeline,serial);
  if(!batch)return null;
  const first=serial-batch.count+1;
  let known=0,maximum=null;
  for(let n=first;n<=serial;n++){
    const age=timeline[n].queued;
    if(!Number.isFinite(age)||age<0)continue;
    known++;maximum=Math.max(maximum??0,age);
  }
  const age=timeline[first].queued;
  const previous=timeline[first-1];
  return {known,maximum,firstLowerMs:Number.isFinite(age)&&age>=0?age:null,
    priorDecodeOverlapMs:Number.isFinite(previous?.done)?Math.max(0,previous.done-timeline[first].begin):null};
}
// Clip earlier receiver work to [chart submission, first update in the batch).
// Decode is serial in this worker. These intervals include waits inside submit,
// so coverage is neither CPU usage nor proof of why a packet arrived late.
export function priorActivity(timeline,serial,issued){
  const batch=batchWindow(timeline,serial);
  if(!batch||!Number.isFinite(issued))return null;
  const first=serial-batch.count+1,end=timeline[first].begin;
  if(end<issued)return null;
  let busy=0,count=0,boundary=Infinity;
  for(let i=first-1;i>0;i--){
    const part=timeline[i];
    if(!Number.isFinite(part?.start)||!Number.isFinite(part.done)||
       part.start>part.done||part.done>boundary)return null;
    if(part.done<=issued)break;
    const overlap=Math.min(part.done,end)-Math.max(part.start,issued);
    if(overlap>0){busy+=overlap;count++;}
    boundary=part.start;
    if(boundary<=issued)break;
  }
  return {intervalMs:round(end-issued),priorSubmitMs:round(busy),count};
}
export function batchWindow(timeline,serial){
  const last=timeline[serial];
  if(!Number.isSafeInteger(serial)||serial<1||serial>0xffffffff||
    !Number.isSafeInteger(last?.prior)||last.prior<0||last.prior>=serial)return null;
  let work=0;
  for(let i=last.prior+1;i<=serial;i++){
    const part=timeline[i];
    if(!part||!['begin','received','input','start','done'].every(k=>Number.isFinite(part[k])))return null;
    if(part.done<part.start||part.received<part.begin||i>last.prior+1&&
        (part.start<timeline[i-1].done||part.begin<timeline[i-1].begin))return null;
    work+=part.done-part.start;
  }
  const first=timeline[last.prior+1];
  return {count:serial-last.prior,beginSpan:last.begin-first.begin,
    decodeSpan:last.done-first.start,decodeWork:work};
}

// Each submit is serial. Only intersect its own phases with the requested
// interval. MVS can be interleaved with raw rectangles, so its duration is
// bounded when a boundary cuts through the work. Do not guess the order.
export function priorSplit(timeline,serial,issued,byShape=false){
  const batch=batchWindow(timeline,serial);
  if(!batch||!Number.isFinite(issued))return null;
  const first=serial-batch.count+1,lo=Math.round(issued*1000),hi=timeline[first].begin*1000;
  if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||hi<lo)return null;
  const clip=(a,b)=>Math.max(0,Math.min(hi,b)-Math.max(lo,a));
  // Only assign a duration when the submit has a single known MVS shape.
  // Other/mixed submits retain their own bounds. No pro-rata estimates.
  const shapes=byShape?{large:[0,0],small:[0,0],partial:[0,0],other:[0,0]}:null;
  let lock=0,gate=0,work=0,mvsMin=0,mvsMax=0,limit=timeline[first].enterUs;
  if(!Number.isSafeInteger(limit))return null;
  for(let n=first-1;n>0;n--){
    const row=timeline[n];
    if(!validSubmit(row)||row.doneUs>limit)return null;
    const {enterUs:a,lockedUs:b,admittedUs:c,doneUs:d,mvsUs:m}=row;
    if(d<=lo)break;
    const w=clip(c,d);
    lock+=clip(a,b);gate+=clip(b,c);work+=w;
    const lower=Math.max(0,m-(d-c-w)),upper=Math.min(w,m);
    mvsMin+=lower;mvsMax+=upper;
    if(shapes&&upper){
      const {fullRects:f,smallRects:s,partialRects:p,quantRects:q,rawRects:r}=row;
      let kind='other';
      if(q===0&&r===0){
        if(f===1&&p===0&&(s===1||s===0))kind=s?'small':'large';
        if(f===0&&s===0&&p===1)kind='partial';
      }
      shapes[kind][0]+=lower;shapes[kind][1]+=upper;
    }
    limit=a;
    if(a<=lo)break;
  }
  return {intervalUs:hi-lo,lockUs:lock,gateUs:gate,workUs:work,mvsMinUs:mvsMin,mvsMaxUs:mvsMax,
    outsideSubmitUs:hi-lo-lock-gate-work,...(shapes?{shapes}:{})};
}
function validSubmit(row){
  if(!row)return false;
  const {enterUs:a,lockedUs:b,admittedUs:c,doneUs:d,mvsUs:m,rawUs:r}=row;
  return [a,b,c,d,m,r].every(Number.isSafeInteger)&&a<=b&&b<=c&&c<=d&&m>=0&&r>=0&&m+r<=d-c;
}
export function stageBreakdown(timeline,serial){
  const batch=batchWindow(timeline,serial);
  if(!batch)return null;
  const last=timeline[serial];
  const {snapshotUs:a,copyUs:b,copiedUs:c,scaleUs:d,scaledUs:e,packedUs:f,flushedUs:g}=last;
  if(![a,b,c,d,e,f,g].every(Number.isSafeInteger)||a>b||b>c||c>d||d>e||e>f||f>g)return null;
  const submit={lockUs:0,gateUs:0,mvsUs:0,rawUs:0,otherUs:0};
  for(let i=last.prior+1;i<=serial;i++){
    const r=timeline[i];
    if(!validSubmit(r)||i>last.prior+1&&r.enterUs<timeline[i-1].doneUs)return null;
    submit.lockUs+=r.lockedUs-r.enterUs;submit.gateUs+=r.admittedUs-r.lockedUs;
    submit.mvsUs+=r.mvsUs;submit.rawUs+=r.rawUs;
    submit.otherUs+=r.doneUs-r.admittedUs-r.mvsUs-r.rawUs;
  }
  return {submit,display:{scanUs:b-a,copyUs:c-b,releaseUs:d-c,scaleUs:e-d,encodeUs:f-e,writeUs:g-f}};
}

const sshPath=()=>join(process.env.SystemRoot,'System32/OpenSSH/ssh.exe');
const sshArgs=['-T','-o','BatchMode=yes','-o','ConnectionAttempts=1','-o','ConnectTimeout=6',
  '-o','StrictHostKeyChecking=yes','-o','UpdateHostKeys=no','-o','ForwardAgent=no','-o','ClearAllForwardings=yes','mac-mini-m4'];

export function checkTarget(config,ip,user){
  const lines=config.split(/\r?\n/);
  if(!ip||!user||!lines.includes('hostname '+ip)||!lines.includes('user '+user))
    throw Error('Chart host differs from the verified display target');
}

export async function chartSource(cycles=1,openingCheck=false){
  assert([1,15,120].includes(cycles));
  assert(!openingCheck||cycles===1);
  const {stdout}=await promisify(execFile)(sshPath(),['-G',...sshArgs],{windowsHide:true,timeout:6000});
  checkTarget(stdout,process.env.PASSPORT_LAB_IP,process.env.PASSPORT_LAB_USER);
  const lab='Passport-Desktop-Lab-20261221/live-43';
  const inside=resolve('../../../',lab);
  const dir=existsSync(inside)?inside:resolve('../../../../',lab);
  const read=name=>readFile(join(dir,name),'utf8');
  const mask=process.env.PASSPORT_LAB_MASK;
  assert(mask&&Buffer.from(mask,'base64').length===7680);
  const text=(await read('text-chart.py')).replace('MASK64',mask);
  const py=(await read('stimulus.py')).replaceAll('\r\n','\n').replace('compare = False','compare = True')
    .replace('chart_cycles = 1\n','chart_cycles = '+cycles+'\n')
    .replace('paired = False','paired = True')
    .replace('# INSERT_OWN_WINDOW_SAMPLER',await read('window-sample.py'))
    .replace('    mark(0)',text+'\n    mark(0)');
  assert(py.includes('paired = True')&&py.includes('compare = True')&&py.includes('add_text_target()'));
  if(cycles!==1||openingCheck){
    assert(py.includes('chart_cycles = '+cycles+'\n'));
    const tag='print("ready",os.getpid(),flush=True)';
    assert(py.includes(tag));
    const timed=openingCheck?py.replace('alarm(54 if','alarm(65 if'):py;
    return timed.replace(tag,'print("ready",os.getpid(),sample_strip()[0],flush=True)');
  }
  return py;
}

// Executed inside a freshly created, isolated Passport test page only.
// Sample only the synthetic marker and aligned text strip while the chart runs.
export function observe(mask){
  const capture=typeof mask==='object'&&mask!==null;
  const segmented=capture&&mask.segmented===true;
  const fixture=segmented&&mask.fixture===true;
  const settle=segmented&&mask.settle===true&&!fixture;
  const boundary=settle&&mask.boundary===true;
  const inspect=capture&&mask.inspectReset===true;
  if(capture)mask=mask.mask;
  let paints=[],omitted=0,sequence=0,marked=0;
  // Swap the buffer in the renderer in one task. Keep overflow sticky so
  // an incomplete interval cannot be hidden by a later successful read.
  function takePaints(){
    const part={sequence:++sequence,paints,omitted};
    if(settle){
      part.marked=marks.slice(marked).map(m=>m.serial);
      marked=marks.length;
    }
    paints=[];
    return part;
  }
  const canvas=document.querySelector('canvas[data-lab-canvas]');
  if(!canvas||canvas.width!==(fixture?512:2560)||canvas.height!==(fixture?256:1440))throw Error('unexpected canvas geometry');
  const ctx=canvas.getContext('2d');
  function strip(){
    const pixels=ctx.getImageData(768,715,1024,11).data;
    try{
      let code=0;
      for(let j=0;j<32;j++){
        let white=0,black=0;
        for(let d=-5;d<=5;d+=5){
          const p=((5+d)*1024+16+32*j+d)*4;
          const sum=pixels[p]+pixels[p+1]+pixels[p+2];
          if(sum>=630)white++;
          if(sum<=120)black++;
        }
        if(white!==3&&black!==3)return -1;
        code=(code<<1)|(white===3?1:0);
      }
      const id=code>>>16&255;
      if(code>>>24!==165||(code&255)!==90||(code>>>8&255)!==255-id)return -1;
      return id===0||id<=60&&id%16>=1&&id%16<=12?id:-1;
    }finally{pixels.fill(0);}
  }
  const active=()=>canvas.isConnected&&!canvas.closest('[hidden]')&&document.visibilityState!=='hidden';
  if(inspect){
    const visible=active();
    return {id:visible?strip():-1,serial:Number(canvas.dataset.frame),visible};
  }
  const marks=[],restored=[],pending=[];
  const expected=atob(mask);
  if(expected.length!==7680)throw Error('wrong test pattern');
  // Compare only the generated text chart after recognizing its marker.
  // Discard pixels in this isolated renderer and export numeric counts only.
  function glyph(){
    const p=ctx.getImageData(768,768,320,24).data;
    try{
      const luma=i=>(p[i*4]+2*p[i*4+1]+p[i*4+2])>>2;
      if(luma(963)<180||luma(6403)>75||luma(6716)<180||luma(1276)>75)return null;
      let diff=0,inkLost=0,error=0;
      for(let y=0;y<24;y++)for(let x=8;x<312;x++){
        const i=320*y+x,v=luma(i),ref=expected.charCodeAt(i);
        error+=Math.abs(v-ref);
        if((v>=128)!==(ref>=128)){diff++;if(ref)inkLost++;}
      }
      return {diff,inkLost,error};
    }finally{p.fill(0);}
  }
  let last=0,checks=0,unreadable=0,backwards=0,repeats=0,current=0;
  const observer=new MutationObserver(()=>{
    const when=performance.timeOrigin+performance.now();
    const drawn=Date.now(); // Match the two Date.now() samples made by main and preload.
    if(capture){
      const posted=Number(canvas.dataset.posted),serial=Number(canvas.dataset.frame);
      if(paints.length<8192&&Number.isSafeInteger(serial)&&serial>0&&
         Number.isSafeInteger(posted)&&posted>0&&drawn>=posted)paints.push([serial,drawn-posted]);
      else omitted++;
    }
    if(fixture)return;
    current=strip();
    if(last){checks++;unreadable++;}
    const id=current;
    if(id<=0)return;
    if(last)unreadable--;
    if(id===last){repeats++;return;}
    if(id<last){backwards++;return;}
    // A new interval may start while the last strip is still being replaced.
    if(settle&&!last&&id!==1&&(!boundary||id===60))return;
    last=id;
    if(settle&&[17,33,49,60].includes(id)){
      const probe=(finish)=>{
        if(current!==id||!canvas.isConnected)return;
        const g=glyph();
        if(g)restored.push([id,Math.round(performance.timeOrigin+performance.now()-when),g.diff,g.inkLost,g.error,finish]);
      };
      for(const t of [100,300,550])pending.push(setTimeout(()=>probe(t),t));
    }
    marks.push({id,when,drawn,serial:Number(canvas.dataset.frame),posted:Number(canvas.dataset.posted),
      received:Number(canvas.dataset.received),glyph:glyph()});
  });
  observer.observe(canvas,{attributes:true,attributeFilter:['data-frame']});
  if(segmented)window.takePassportPaints=takePaints;
  window.passportLabProgress=()=>{
    const reset=boundary&&last===0&&active()&&[0,60].includes(strip());
    return {last,serial:Number(canvas.dataset.frame),...(boundary?{reset}:{}),
      visible:reset||last>0&&current===last&&canvas.isConnected&&!canvas.closest('[hidden]')};
  };
  window.finishPassportChart=()=>{
    delete window.passportLabProgress;
    observer.disconnect();delete window.finishPassportChart;
    if(segmented)delete window.takePassportPaints;
    for(const t of pending)clearTimeout(t);
    const timing=segmented?takePaints():capture?{paints,omitted}:{};
    return {marks,...timing,...(settle?{restored}:{}),quality:{checks,unreadable,backwards,repeats,finalId:current,finalGlyph:current===60?glyph():null}};
  };
}

// The intermediate Electron clock can run behind the native clocks on
// Windows. Prefer durations that cancel it. Keep the raw splits for audit.
export function joinedTiming(t){
  return {toDecoder:t.toMain+t.toWorker,toCanvas:round(t.toApp+t.paint),
    splitReversed:[t.toMain,t.toWorker,t.toApp,t.paint].some(v=>v<0)};
}

// Both votes are already sent by the synthetic chart. Keep only its numeric
// codes and relative microseconds so one bad vote can be traced to an ID.
export function chartSightings(id,ts,done,seen){
  assert(seen.length===8&&seen[0]==='seen'&&seen[1]===id);
  const [,,a,first,firstEnd,b,second,secondEnd]=seen;
  assert([a,b].every(n=>/^-?\d{1,2}$/.test(n)&&+n>=-5&&+n<=82));
  const times=[ts,done,first,firstEnd,second,secondEnd];
  assert(times.every(n=>/^\d{1,20}$/.test(n)));
  const ticks=times.map(n=>BigInt(n));
  assert(ticks.every((t,i)=>!i||t>=ticks[i-1]));
  const us=(i,j)=>Number((ticks[i]-ticks[j])/1000n);
  const values=[us(1,0),+a,us(2,0),us(3,2),+b,us(4,0),us(5,4)];
  assert(values.every(Number.isSafeInteger));
  return values;
}

// Executed in Electron. Restrict the copy to the chart frames in this batch.
// Use the same clock alignment as the short trace, without copying the ring.
export async function readMarkerStages(_electron,ids){
  await new Promise(resolve=>setTimeout(resolve,0));
  const h=globalThis.desktopLabTrace;
  if(h?.offsetUs==null)return {};
  const rows=h.aligned(ids),out={};
  for(const id of ids){
    const r=rows[id];
    if(!r)continue;
    const fields=[r.begin,r.received,r.input,r.start,r.done,r.packed,r.output];
    if(fields.every(Number.isSafeInteger)&&[r.beginTick,r.endTick,r.inputTick,r.outputTick].every(Number.isSafeInteger)){
      // Both writers use the Windows performance counter. Input may be
      // observed before the writer returns, so preserve the signed tail.
      const timed=[r.queued,r.buffered,r.writingTick,r.flushedTick].every(Number.isSafeInteger);
      const pipe=timed?[r.queued,r.buffered,r.writingTick-r.endTick,r.flushedTick-r.writingTick,
        r.inputTick-r.flushedTick]:null;
      // The displayed serial ends a merged batch. Its header is not
      // necessarily the header of the first update carrying the marker.
      // Save durations only. An evicted or unfinished span stays unknown.
      let batch=null;
      if(Number.isSafeInteger(r.prior)&&r.prior>=0&&r.prior<id&&id-r.prior<=4096){
        let first,prev=0,known=0,max=-1,firstAge=-1;
        for(let n=r.prior+1;n<=id;n++){
          const v=h.rows.get(n);
          if(!Number.isSafeInteger(v?.beginTick)||v.beginTick<=0||v.beginTick<prev)break;
          if(n===r.prior+1)first=v.beginTick;
          prev=v.beginTick;
          if(Number.isSafeInteger(v.queued)&&v.queued>=0){
            if(n===r.prior+1)firstAge=v.queued;
            known++;max=Math.max(max,v.queued);
          }
          if(n===id){
            const firstMs=Math.floor((first+h.offsetUs)/1000);
            batch=[id-r.prior,r.begin-firstMs,r.beginTick-first,firstAge,known,max];
          }
        }
      }
      out[id]={times:fields,pipe,batch};
    }
  }
  return out;
}

export function markerSplit(stages,hit,origin){
  const times=hit&&stages[hit.serial]?.times;
  if(!times||!Number.isFinite(origin)||!Number.isFinite(hit.when))return null;
  if(![hit.posted,hit.received,hit.drawn].every(Number.isSafeInteger)||
    hit.posted<=0||hit.received<hit.posted||hit.drawn<hit.received)return null;
  // Signed differences retain clock quantization. The last two measurements
  // are details of the display path, not extra components of the total.
  const edges=[origin,...times,hit.when];
  return [...edges.slice(1).map((v,i)=>round(v-edges[i])),hit.received-hit.posted,hit.drawn-hit.received];
}

export function markerCollector(app,paint){
  const stages=Object.create(null);
  let lastMarked=0,total=0;
  async function collect(batch,final=false){
    paint(batch,final);
    total+=batch.marked.length;
    assert(total<=48);
    if(!batch.marked.length)return;
    for(const n of batch.marked){
      assert(Number.isSafeInteger(n)&&n>lastMarked&&batch.paints.some(([id])=>id===n));
      lastMarked=n;
    }
    Object.assign(stages,await app.evaluate(readMarkerStages,batch.marked));
  }
  return {stages,collect};
}

export async function measure(page,source,app,trace,onTimeline,recover=false,soak=null,onOpening=null){
  assert(!onOpening||!soak&&!trace&&!recover&&typeof onOpening==='function');
  if(soak){
    assert(recover&&!trace&&[15,120].includes(soak.cycles));
    soak.signal.throwIfAborted();
  }
  const cmd='/usr/bin/python3 -IBu -c \'import sys; data=sys.stdin.buffer.read('+Buffer.byteLength(source)+'); exec(compile(data,"<passport-chart>","exec"))\'';
  // Wait for the chart and verify its PID is gone in the
  // same remote shell. No remote path, background job or settings change.
  const remote='echo shell=$$; exec 3<&0; '+cmd+' <&3 3<&- & chart=$!; echo chart=$chart; exec 3<&-; wait $chart; rc=$?; if kill -0 "$chart" 2>/dev/null; then exit 19; fi; echo cleaned=$chart; exit $rc';
  const p=spawn(sshPath(),[...sshArgs,remote],{windowsHide:true,stdio:'pipe'});
  console.log('sshPid='+p.pid);
  p.stderr.resume();
  p.stdin.on('error',()=>{});
  const abort=()=>p.stdin.end();
  soak?.signal.addEventListener('abort',abort,{once:true});
  const finished=once(p,'close');
  const lines=createInterface({input:p.stdout})[Symbol.asyncIterator]();
  async function read(ms=3300){
    let timer;
    try{
      const row=await Promise.race([lines.next(),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('chart timeout')),ms);
      })]);
      assert(!row.done&&row.value.length<260,'chart stopped');
      return row.value.trim().split(/\s+/);
    }finally{clearTimeout(timer);}
  }
  async function sync(){
    let best={rtt:Infinity};
    for(let k=0;k<14;k++){
      const a=now();p.stdin.write('ping\n');const [tag,ts]=await read();const b=now();
      assert(tag==='pong'&&Number(ts)>0);
      if(b-a<best.rtt)best={rtt:b-a,time:Number(ts)/1e6,offset:(a+b)/2-Number(ts)/1e6};
    }
    return best;
  }
  let attached=false,watch;
  try{
    p.stdin.write(source);
    const [shell]=await read(10000),[child]=await read();
    assert(/^shell=\d+$/.test(shell)&&/^chart=\d+$/.test(child));
    console.log(shell+' '+child);
    const [ready,pid,opening]=await read(10000);
    assert(ready==='ready'&&child==='chart='+pid);
    const origin=performance.now();
    if(onOpening){
      assert.equal(opening,'0','unconfirmed synthetic source');
      await onOpening();
    }
    if(soak){
      const {checkOpening}=await import('./recovery-88-18.mjs');
      const proof=await checkOpening(app,opening==='0'?0:null,
        ()=>page.evaluate(observe,{inspectReset:true}),
        ms=>delay(ms,null,{signal:soak.signal}));
      console.log('openingCheck='+JSON.stringify(proof));
      soak.opening(proof);
      assert.equal(proof[0],0,'opening marker not delivered');
    }
    let result;
    for(let i=0;i<(soak?.cycles??1);i++){
      let reset=null;
      if(i){
        p.stdin.write('next\n');
        const [tag,index,neutral]=await read();
        assert(tag==='reset'&&+index===i);
        if(neutral==='0'&&result.quality.finalId===60&&result.rows.at(-1)?.source){
          const {checkReset}=await import('./recovery-88-18.mjs');
          reset=await checkReset(app,()=>page.evaluate(observe,{inspectReset:true}),
            ms=>delay(ms,null,{signal:soak.signal}));
        }
        console.log('resetCheck='+JSON.stringify([i,neutral==='0',reset]));
        const wait=origin+i*60000-performance.now();
        assert(wait>0,'chart exceeded minute budget');
        await delay(wait,null,{signal:soak.signal});
      }
      result=await roundTrip(reset);
      if(soak)await soak.round(result);
    }
    p.stdin.end('close\n');
    assert.equal((await read(5500))[0],'cleaned='+pid);
    const [status]=await finished;assert.equal(status,0);
    console.log('chartClosed='+pid);
    return result;
  }finally{
    soak?.signal.removeEventListener('abort',abort);
    p.stdin.end();
    try{
      if(watch)await watch.finish(false);
      if(attached)await page.evaluate(()=>window.finishPassportChart?.()).catch(()=>{});
    }finally{
      if(p.exitCode===null){
        await Promise.race([finished,delay(4500,null,{ref:false})]);
        if(p.exitCode===null){p.kill();await finished;}
      }
    }
  }
  async function roundTrip(reset){
    const {stages,collect}=soak?markerCollector(app,soak.paint):{};
    const mask=process.env.PASSPORT_LAB_MASK;
    await page.evaluate(observe,soak?{mask,segmented:true,settle:true,boundary:!!reset}:recover?{mask}:mask);attached=true;
    if(recover)watch=(await import('./recovery-88-18.mjs')).watchChart(page,app);
    const first=await sync();
    const rows=[];
    p.stdin.write('start\n');
    for(let k=0;k<48;k++){
      const [tag,id,ts,done]=await read();
      assert(tag==='stamp'&&Number(id)===number(k)&&Number(done)>=Number(ts));
      const seen=await read();
      const [sample,which,a,,,b]=seen;
      assert(sample==='seen'&&which===id);
      rows.push({id:+id,t:Number(ts)/1e6,source:+a===+id&&+b===+id,
        sightings:soak?chartSightings(id,ts,done,seen):null});
      if(watch&&rows.at(-1).source)watch.confirm(+id);
      if(rows.length%12===0){
        if(soak)await collect(await page.evaluate(()=>window.takePassportPaints()));
        else console.log('sentMarkers='+rows.length);
      }
    }
    assert.equal((await read())[0],'end');
    let requested=[];
    if(watch){
      requested=await watch.finish(true);
      if(!soak||requested.length)console.log('renewRequests='+JSON.stringify(requested));
      watch=undefined;
    }
    const last=await sync();
    const end=await page.evaluate(()=>window.finishPassportChart());
    const {marks,quality,paints,omitted}=end;
    attached=false;
    if(soak)await collect(end,true);
    else if(recover)console.log('canvasRows='+JSON.stringify({paints,omitted}));
    const timeline=trace?await app.evaluate(()=>globalThis.desktopLabTrace.offsetUs!=null?
      globalThis.desktopLabTrace.aligned():Object.fromEntries(globalThis.desktopLabTimes)):{};
    const meter=trace&&Object.values(timeline).some(v=>v.beginTick)?await import('./flow.mjs'):null;
    const requests=meter&&Object.values(timeline).some(v=>v.grantTick)?await import('./credit-stats.mjs'):null;
    const result=rows.map(({id,t,source,sightings})=>{
      const offset=first.offset+(last.offset-first.offset)*(t-first.time)/(last.time-first.time);
      const hit=marks.find(m=>m.id===id);
      const line={id,source,ms:hit?round(hit.when-t-offset):null,glyph:hit?.glyph??null};
      if(soak){
        line.split=markerSplit(stages,hit,t+offset);
        line.sightings=sightings;
        line.pipe=stages[hit?.serial]?.pipe??null;
        line.batchSpan=stages[hit?.serial]?.batch??null;
      }
      const stage=hit&&timeline[hit.serial];
      if(stage&&['begin','received','input','start','done','packed','output','prior','queued'].every(k=>Number.isFinite(stage[k]))){
        line.timing={toHeader:round(stage.begin-t-offset),assembly:stage.received-stage.begin,
          toMain:stage.input-stage.received,toWorker:stage.start-stage.input,decode:stage.done-stage.start,
          ready:stage.packed-stage.done,toApp:stage.output-stage.packed,paint:round(hit.when-stage.output),
          merged:hit.serial-stage.prior-1,queueLowerMs:stage.queued};
        line.batch=batchWindow(timeline,hit.serial);
        if(meter)line.pressure=meter.batchPressure(timeline,hit.serial);
        if(requests)line.credit=requests.creditRow(timeline,hit.serial);
        line.queue=batchQueue(timeline,hit.serial);
        line.activity=priorActivity(timeline,hit.serial,t+offset);
        line.priorSplit=priorSplit(timeline,hit.serial,t+offset,recover);
        line.stages=stageBreakdown(timeline,hit.serial);
        line.delivery=hit.posted>0&&hit.received>=hit.posted&&hit.drawn>=hit.received?
          {ipcMs:hit.received-hit.posted,drawMs:hit.drawn-hit.received}:null;
        line.joined=joinedTiming(line.timing);
      }
      return line;
    });
    const skew=round(last.offset-first.offset);
    const clock={startRtt:round(first.rtt),endRtt:round(last.rtt),skew};
    const valid=Math.abs(skew)<15&&Math.max(clock.startRtt,clock.endRtt)<25&&result.every(x=>x.ms===null||x.ms>=0);
    // A retained snapshot can start after the first marker on a busy host.
    // Count stage coverage separately from display success and clock validity.
    const coverage=trace?{
      shown:result.filter(r=>r.ms!==null).length,
      timed:result.filter(r=>r.timing).length,
      stages:result.filter(r=>r.stages).length,
      prior:result.filter(r=>r.priorSplit).length,
      delivery:result.filter(r=>r.delivery).length
    }:null;
    onTimeline?.(timeline);
    return {clock,valid,rows:result,summary:report(result),quality,coverage,...(soak?{restored:end.restored,reset,requested}:{})};
  }
}
