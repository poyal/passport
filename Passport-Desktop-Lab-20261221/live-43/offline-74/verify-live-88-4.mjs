// Purely numeric replay. Real runs never require credentials to recheck.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {report,joinedTiming,chartOutcome} from './app/observe.mjs';
import {idAt,phase,median,sum,pct95} from '../offline-61/replay.mjs';

const round=v=>Math.round(v*10)/10;
const counts=o=>assert(Object.values(o).every(n=>Number.isSafeInteger(n)&&n>=0));
const numeric=o=>{
  if(o===null||typeof o==='boolean'||Number.isFinite(o))return;
  assert(typeof o==='object');
  Object.values(o).forEach(numeric);
};
function verify(d,detail,allowEarlierBatch=false){
  numeric(d);
  const {clock,rows,quality:q,history:h,preview:p,coverage:c,transfer:t,traffic}=d;
  assert(d.valid&&clock.startRtt>0&&clock.endRtt>0&&Math.max(clock.startRtt,clock.endRtt)<25&&Math.abs(clock.skew)<15);
  assert(p.live&&p.ended===1&&!p.helpers&&!p.alive);
  assert.equal(rows.length,48);
  assert.deepEqual(report(rows),d.summary);
  assert.equal(p.delivered,t.full+t.sparse+t.empty);
  assert.equal(t.regionRaw+t.regionDeltas+t.regionSkip,t.sparse);
  assert(t.pipeBytes<=t.rawBytes&&t.deltas===t.regionDeltas&&traffic.wire>=traffic.body);
  assert.equal(q.finalId,60);assert.equal(q.backwards,0);
  assert.equal(q.checks,q.unreadable+q.repeats+47);
  assert.deepEqual(q.finalGlyph,rows.at(-1).glyph);
  assert.equal(h.evicted+h.late+h.invalid+h.all.missing+h.all.incomplete+h.all.incompletePresent,0);
  assert.equal(h.first,1);assert.equal(h.last,h.retained);
  assert.equal(h.last,h.all.submitted);assert.equal(h.all.serials,h.all.submitted);
  assert.equal(h.all.presented,p.delivered);
  counts(h.all);
  let next=1;
  for(const part of h.windows){
    counts(part);
    assert.equal(part.first,next);assert.equal(part.last-part.first+1,part.serials);
    assert(part.serials>0&&part.serials<=512);next=part.last+1;
  }
  for(const k of Object.keys(h.all))assert.equal(sum(h.windows.map(a=>a[k])),h.all[k]);
  assert.equal(next,h.last+1);
  for(const [i,r] of rows.entries()){
    const {ms,source,glyph:g,timing:t,batch:b,queue:a,joined:j,priorSplit:w,stages:s,delivery}=r;
    assert.equal(r.id,idAt(i));
    assert(source&&Number.isFinite(ms)&&ms>=0&&g.diff===0&&g.inkLost===0&&g.error===4512);
    assert.equal(t.merged+1,b.count);
    assert.equal(a.known,b.count);
    assert(a.firstLowerMs>=0&&a.firstLowerMs<=a.maximum&&t.queueLowerMs<=a.maximum);
    assert(a.priorDecodeOverlapMs>=0&&b.decodeSpan>=b.decodeWork-1);
    assert.deepEqual(j,joinedTiming(t));
    assert(Math.abs(ms-t.toHeader-t.assembly-j.toDecoder-t.decode-t.ready-j.toCanvas)<.11);
    counts(s.submit);counts(s.display);
    if(allowEarlierBatch&&w===null){
      // If a merged batch started before the marker was issued there
      // is no pre-batch interval. Keep the display time and never impute 0.
      assert(b.count>1&&t.toHeader<b.beginSpan);
    }else{
      counts(w);
      assert.equal(w.intervalUs,w.lockUs+w.gateUs+w.workUs+w.outsideSubmitUs);
      assert(w.mvsMinUs<=w.mvsMaxUs&&w.mvsMaxUs<=w.workUs);
      assert(Math.abs(t.toHeader-b.beginSpan-w.intervalUs/1000)<.051);
    }
    assert(Math.abs(b.decodeWork-sum(Object.values(s.submit))/1000)<=b.count);
    if(!detail)assert.equal(delivery,null);
    else counts(delivery);
  }
  const prior=allowEarlierBatch?rows.filter(r=>r.priorSplit!==null).length:48;
  assert.deepEqual(c,{shown:48,timed:48,stages:48,prior,delivery:detail?48:0});
}
const stats=arr=>[arr.length,arr.filter(v=>v<=150).length,round(median(arr)),round(pct95(arr)),round(Math.max(...arr))];
const split=rows=>{
  const m=rows.filter(r=>phase(r.id)==='sustained');
  const med=f=>round(median(m.map(f))),total=f=>sum(m.map(f));
  const prior=k=>total(r=>r.priorSplit[k]);
  const a=prior('intervalUs'),b=total(r=>r.ms)*1000;
  const pct=(key,den=a)=>Math.round(prior(key)/den*10000)/100;
  const share=Object.fromEntries(['lockUs','gateUs','workUs','mvsMinUs','mvsMaxUs','outsideSubmitUs'].map(k=>[k,pct(k)]));
  const detail=m.filter(r=>r.delivery);
  return {still:stats(rows.filter(r=>phase(r.id)==='still').map(r=>r.ms)),
    onset:stats(rows.filter(r=>phase(r.id)==='onset').map(r=>r.ms)),
    sustained:stats(m.map(r=>r.ms)),after:stats(rows.filter(r=>phase(r.id)==='transition').map(r=>r.ms)),
    before:stats(m.map(r=>r.priorSplit.intervalUs/1000)),beforePct:round(a*100/b),
    share,mvsPct:[pct('mvsMinUs',b),pct('mvsMaxUs',b)],
    batchMvs:med(r=>r.stages.submit.mvsUs/1000),batchWait:med(r=>(r.stages.submit.lockUs+r.stages.submit.gateUs)/1000),
    toCanvas:med(r=>r.joined.toCanvas),split:detail.length?[detail.length,median(detail.map(r=>r.delivery.ipcMs)),median(detail.map(r=>r.delivery.drawMs))]:null,
    residual:stats(m.map(r=>r.ms-r.priorSplit.mvsMinUs/1000))};
};


function validate(d,enhanced,{allowEarlierBatch=false}={}){
  verify(d,true,allowEarlierBatch);
  assert.equal(chartOutcome(d,d.preview.delivered),'complete');
  const {reader:r,watch:w,traffic:t,history:h,pressure:p,aligned:a}=d;
  counts(p);
  assert.equal(r.bytes,t.wire);assert.equal(r.buffered,0);
  assert.equal(r.peak,128*1024);assert(r.pauses>0);
  assert.equal(r.retryMs,-1);assert.equal(r.retryBytes,-1);
  assert.equal(w.enables,1);assert.equal(w.tickles,0);
  assert(w.firstMs>=0&&w.firstMs<2350&&w.longestMs>=w.tailMs&&w.longestMs<=t.ms);
  assert.equal(w.deltas,h.all.submitted-1);assert(w.reads>=w.deltas&&w.deltas>0);
  assert.equal(t.mvs,w.deltas);assert.equal(t.raw+t.zlib,0);
  assert.equal(a.inputs,h.last);assert.equal(a.outputs,d.preview.delivered);
  assert.equal(a.missing+a.alignedBack,0);assert.equal(a.minAlignedMs,0);
  assert(a.skewMs<50&&a.rawBack<=a.inputs&&a.minRawMs<=0);
  assert.equal(p.pauses,r.pauses);assert.equal(p.mvsBytes,t.body);
  assert(p.longestUs<=p.blockedUs&&p.blockedUs+p.resumeUs<=t.ms*1000);
  assert(p.savedBytes<=p.mvsBytes&&p.savedBytes>=0);
  if(!enhanced)assert.equal(p.savedBytes,0);
  for(const row of d.rows){
    const v=row.pressure;
    counts(v);
    assert(v.pauses<=p.pauses&&v.blockedUs<=p.blockedUs&&v.resumeUs<=p.resumeUs);
    assert(v.savedBytes<=v.mvsBytes&&v.savedBytes<=p.savedBytes&&v.mvsBytes<=p.mvsBytes);
    assert(row.timing.toMain>=0&&row.timing.toApp>=0&&row.timing.toWorker>=0);
  }
}
function digest(runs){
  const rows=runs.flatMap(d=>d.rows);
  const m=rows.filter(r=>phase(r.id)==='sustained');
  const sequence=[10,11,12].map(n=>stats(m.filter(r=>r.id%16===n).map(r=>r.ms)));
  const all=f=>sum(runs.map(f)),med=f=>round(median(m.map(f)));
  return {...split(rows),sequence,all:stats(rows.map(r=>r.ms)),count:all(d=>d.history.last),
    reversals:[all(d=>d.aligned.rawBack),all(d=>d.aligned.alignedBack)],
    traffic:all(d=>d.traffic.body),saved:all(d=>d.pressure.savedBytes),
    pressure:[all(d=>d.pressure.pauses),all(d=>d.pressure.blockedUs),all(d=>d.pressure.resumeUs)],
    previous:med(r=>r.priorSplit.mvsMinUs/1000),queued:med(r=>r.joined.toDecoder),
    batchBlock:med(r=>r.pressure.blockedUs/1000),batchInterval:med(r=>r.pressure.intervalUs/1000)};
}

// Include all displayed groups, even those between the 48 chart markers.
function deliveries(d){
  const {creditRows:rows,creditSummary:s}=d;
  assert.equal(s.outputs,rows.length);assert.equal(rows.length,d.preview.delivered);
  assert.equal(s.maxRequestUs,Math.max(...rows.map(r=>r[3])));
  assert.equal(s.maxReadyWaitUs,Math.max(...rows.map(r=>r[6])));
  let prior=0;
  const out=rows.map(a=>{
    assert.equal(a.length,14);
    assert(a.every((v,i)=>Number.isSafeInteger(v)&&(v>=0||i===5||i===11)));
    const [id,n,ui,read,lock,relative,worker,scan,pack,mvs,peak,age,hits,lead]=a;
    assert(id>prior&&n>=prior&&n<=id&&id<=d.history.last);
    assert(peak<=mvs&&mvs<=peak*(id-prior));
    if(n>prior)assert(age>=0);
    if(!hits)assert.equal(lead,0);
    else assert(n>=prior+3&&hits<=n-prior-2&&lead+24000<=Math.min(ui,age));
    const grant=Math.max(-relative,0);
    const pipe=Math.max(read-Math.max(relative,0),0);
    const accept=Math.max(read+lock-Math.max(read,relative),0);
    const ready=grant+pipe+accept+worker;
    assert.equal(ready,Math.max(read+lock,relative)+worker-relative);
    const row={id,count:id-prior,before:n-prior,after:id-n,ui,read,lock,grant,pipe,accept,worker,
      ready,scan,pack,mvs,peak,age,hits,lead};
    prior=id;
    return row;
  });
  if(prior===d.history.last)assert.equal(sum(out.map(r=>r.mvs)),d.history.all.mvsUs);
  const marked=d.rows.filter(r=>r.credit).map(r=>{
    const i=out.findIndex(v=>v.id===r.credit[0]);
    assert(i>=0);assert.deepEqual(r.credit,rows[i].slice(0,9));
    const c=out[i];
    assert.equal(c.count,r.batch.count);assert.equal(c.mvs,r.stages.submit.mvsUs);
    assert(Math.abs(c.scan-r.stages.display.scanUs)<=1);
    return {...c,marker:r.id,ms:r.ms};
  });
  return {out,marked};
}
function summaryCredit(rows){
  const values=f=>rows.map(f);
  const quant=xs=>[median(xs),pct95(xs),Math.max(...xs)].map(round);
  const times=k=>quant(values(r=>r[k]/1000));
  if(!rows.length)return {n:0};
  return {n:rows.length,groups:quant(values(r=>r.count)),atRequest:quant(values(r=>r.before)),
    afterRequest:quant(values(r=>r.after)),beforeGrant:times('grant'),rawPipe:times('read'),pipe:times('pipe'),
    accept:times('accept'),worker:times('worker'),ready:times('ready'),scan:times('scan'),toMain:times('pack'),
    mvs:times('mvs'),slowestInput:times('peak'),eligible:rows.filter(r=>r.hits).length,
    over24ms:rows.filter(r=>r.grant>=24000).length,lead:times('lead')};
}
function showCredits(d){
  const {out,marked}=deliveries(d);
  const motion=marked.filter(r=>phase(r.marker)==='sustained');
  const still=marked.filter(r=>phase(r.marker)==='still');
  const large=out.filter(r=>r.count>=27);
  console.log('all='+JSON.stringify(summaryCredit(out)));
  console.log('large='+JSON.stringify(summaryCredit(large)));
  console.log('motion='+JSON.stringify(summaryCredit(motion)));
  console.log('still='+JSON.stringify(summaryCredit(still)));
  console.log('largest='+JSON.stringify(out.reduce((a,b)=>a.count>=b.count?a:b)));
  if(motion.length)console.log('worst='+JSON.stringify(motion.reduce((a,b)=>a.ms>=b.ms?a:b)));
}
function extra(d){
  const {out,marked}=deliveries(d);
  const m=marked.filter(r=>phase(r.marker)==='sustained');
  const groups=out.filter(r=>r.count>=27);
  const max=(rows,k)=>rows.reduce((a,b)=>a[k]>=b[k]?a:b);
  const slow=out.filter(r=>r.worker>=24000);
  console.log('tail='+JSON.stringify({delays:slow.length,delays80:out.filter(r=>r.worker>=80000).length,
    repeated:slow.filter(r=>r.after>1).length,opportunitiesAfterStart:out.filter(r=>r.hits&&r.id>=d.rows[0].credit[0]).length,
    atLeast10:out.filter(r=>r.count>=10).length,finalInput:d.history.last,
    largeReady:groups.filter(r=>r.after>=1).length,overdue:out.filter(r=>r.after>1&&r.worker>=24000).length,
    windows:out.filter(r=>r.hits).map(r=>[r.id,r.hits,r.lead]),maxWait:max(out,'worker')}));
  console.log('sequence='+JSON.stringify(m.map(c=>[c.marker,c.ms,c.count,c.before,c.after,c.grant,c.pipe,c.worker,c.mvs,c.hits])));
  console.log('quality='+JSON.stringify({quality:d.quality,coverage:d.coverage,clock:d.clock,first:d.watch.firstMs}));
}

// Reconstruct disjoint intervals relative to the first request using only
// local counter differences. No wall times, screen data or absolute IDs.
function overlap(d){
  let end=0;
  const windows=d.creditRows.map(([id,,ui,read,lock,relative,worker,scan,pack])=>{
    const grant=end+ui,start=grant+Math.max(read+lock,relative),finish=start+worker;
    end=finish+scan+pack;
    return {id,start,finish,end,worker};
  });
  const motion=d.rows.filter(r=>phase(r.id)==='sustained').map(r=>{
    const last=windows.find(w=>w.id===r.credit[0]);
    const mark=last.end-Math.round((r.ms-r.timing.paint)*1000);
    const shared=(delta,threshold)=>sum(windows.filter(w=>w.worker>=threshold&&w.id<=last.id)
      .map(w=>Math.max(0,w.finish-Math.max(w.start,mark+delta))));
    return [r.id,r.ms,shared(0,0),shared(0,24000),shared(2000,24000),shared(-2000,24000)];
  });
  const amount=i=>sum(motion.map(r=>r[i]));
  assert(motion.every(([,ms,total,x,low,high])=>total<=ms*1000&&low<=x&&x<=high&&x<=total));
  return {motion,slow:motion.filter(r=>r[3]>0).length,
    pct:[2,3,4,5].map(k=>round(amount(k)/10/amount(1))),
    inChart:windows.filter(w=>w.id>=d.rows[0].credit[0]&&w.id<=d.rows.at(-1).credit[0]&&w.worker>=24000).length,
    afterFirstMax:Math.max(...deliveries(d).out.filter(x=>x.id>=d.rows[0].credit[0]).map(x=>x.count))};
}
export {validate,deliveries,overlap,digest};
if(import.meta.main){
  const runs=JSON.parse(await readFile(new URL('live-88-4.json',import.meta.url),'utf8'));
  assert.equal(runs.length,2);
  for(const [i,d] of runs.entries()){
    console.log('trial',i+1);
    validate(d,true);
    assert.equal(d.creditSummary.grants,0);
    assert.equal(d.rows.filter(r=>r.credit).length,48);
    showCredits(d);extra(d);
    console.log('overlap='+JSON.stringify(overlap(d)));
    console.log('summary='+JSON.stringify(digest([d])));
    for(const bad of [q=>q.creditRows[0][9]++,q=>q.creditRows.pop(),q=>q.creditRows[1][1]=-1,
      q=>q.creditRows[1][12]=5000,q=>q.creditRows[2][4]=-1,q=>q.rows[7].credit[3]++]){
      const copy=structuredClone(d);bad(copy);assert.throws(()=>deliveries(copy));
    }
  }
}
