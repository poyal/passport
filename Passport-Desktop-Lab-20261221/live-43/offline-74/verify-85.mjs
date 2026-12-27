// Replay only numeric records. No SSH, GUI, network, screenshots or machine identifiers.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {report,joinedTiming} from './app/observe.mjs';
import {steps,idAt,phase,median,sum,pct95} from '../offline-61/replay.mjs';
const data=JSON.parse(await readFile(new URL('live-85.json',import.meta.url),'utf8'));
const round=v=>Math.round(v*10)/10;
const measure=a=>[a.length,a.filter(ms=>ms<=150).length,round(median(a)),round(pct95(a)),Math.max(...a)];
const checkClock=(start,end,skew)=>assert(start>0&&end>0&&Math.max(start,end)<25&&Math.abs(skew)<15);
function verify(d){
  const {rows}=d;
  assert.equal(rows.length,48);
  rows.forEach((r,i)=>assert.equal(r.id,idAt(i)));
  if(d.viewer==='native'){
    const s=d.session,q=d.rounds[0];
    assert.equal(d.rounds.length,1);
    assert.equal(q.mode,'nativePush1');
    checkClock(q.syncStartMs,q.syncEndMs,q.offsetChangeMs);
    for(const k of ['active','native','buffered'])assert.equal(q[k],1);
    for(const k of ['fallback','pullRequests','regionRequests','fullRequests'])assert.equal(q[k],0);
    for(const k of ['sourceOK','shown'])assert.equal(q[k],48);
    assert.equal(q.mvsFull+q.mvsPartial,q.pushUpdates);
    assert.equal(s.inputs+s.mismatchRaw+s.mismatchBitmap,0);
    assert(s.nativeBulk===1&&s.bitmapIDs===48&&s.rawIDs===48&&s.deltaWireBytes>=q.mvsBytes);
    for(const r of rows){
      assert.equal(r.stageStatus,'ok');
      assert(r.stageRound===1&&r.stageArm==='B'&&r.a===r.id&&r.b===r.id&&r.withinSlot===1);
      assert(r.glyph===1&&r.lumaError===4512&&r.lostInk+r.asciiDiff+r.koreanDiff===0);
      for(const p of ['pre','body']){
        const times=steps.map(k=>r[p+k+'Us']);
        assert(times.every(v=>Number.isInteger(v)&&v>=0));
        assert.equal(sum(times),r[p+'Us']);
      }
      assert(Math.abs(r.preUs-r.header*1000)<=501);
      assert(Math.abs(r.preUs+r.bodyUs-r.decoded*1000)<=501);
      assert(Math.abs(r.preUs+r.bodyUs+r.uiUs-r.drawn*1000)<=501);
      assert(r.uiUs>=0&&r.queuedOverlapUs<=r.preUs);
    }
  }else{
    assert.equal(d.viewer,'tab');
    const {clock,preview:p,transfer:t,quality:q,traffic}=d;
    checkClock(clock.startRtt,clock.endRtt,clock.skew);
    assert(d.valid&&p.live&&p.ended===1&&!p.alive&&!p.helpers);
    assert.deepEqual(report(rows),d.summary);
    assert.equal(p.delivered,t.full+t.sparse+t.empty);
    assert(t.pipeBytes<=t.rawBytes&&t.deltas===t.regionDeltas&&traffic.wire>=traffic.body);
    assert.equal(t.regionRaw+t.regionDeltas+t.regionSkip,t.sparse);
    assert(q.finalId===60&&q.backwards===0&&q.checks===q.unreadable+q.repeats+47);
    assert.deepEqual(q.finalGlyph,rows.at(-1).glyph);
    for(const {ms,source,timing:t,batch:b,joined:j,queue:a,glyph:g} of rows){
      assert(source&&Number.isFinite(ms)&&ms>=0&&g.diff===0&&g.inkLost===0&&g.error===4512);
      assert.equal(t.merged+1,b.count);
      assert.equal(a.known,b.count);
      assert(a.firstLowerMs>=0&&a.firstLowerMs<=a.maximum&&t.queueLowerMs<=a.maximum);
      assert(a.priorDecodeOverlapMs>=0&&b.decodeSpan>=b.decodeWork-1);
      assert.deepEqual(j,joinedTiming(t));
      assert(Math.abs(ms-t.toHeader-t.assembly-j.toDecoder-t.decode-t.ready-j.toCanvas)<.11);
    }
  }
}
assert.deepEqual(data.map(d=>d.viewer),['tab','native','native','tab']);
data.forEach(verify);
for(const [i,mutate] of [[0,d=>d.rows.pop()],[1,d=>d.rows[2].preMvsUs++],[2,d=>d.session.inputs++],
  [3,d=>d.rows[9].queue.known++],[3,d=>d.transfer.regionRaw++],[1,d=>d.rounds[0].pullRequests++]]){
  const copy=structuredClone(data[i]);mutate(copy);assert.throws(()=>verify(copy));
}
const motion=r=>phase(r.id)==='sustained';
const getMs=r=>r.ms??r.drawn;
const stats=rows=>Object.fromEntries(['still','onset','sustained','transition'].map(name=>
  [name,measure(rows.filter(r=>phase(r.id)===name).map(getMs))]));
for(const d of data)console.log(d.viewer,JSON.stringify(stats(d.rows)));
for(const name of ['tab','native']){
  const runs=data.filter(r=>r.viewer===name),rows=runs.flatMap(d=>d.rows),m=rows.filter(motion);
  const med=fn=>round(median(m.map(fn))),total=fn=>sum(m.map(fn));
  const result=stats(rows);
  if(name==='native'){
    Object.assign(result,{prior:med(r=>r.preUs/1000),priorMvs:med(r=>r.preMvsUs/1000),
      priorMvsPct:round(100*total(r=>r.preMvsUs)/total(r=>r.preUs)),
      priorMvsOfTotalPct:round(100*total(r=>r.preMvsUs)/total(r=>r.preUs+r.bodyUs+r.uiUs)),
      ui:med(r=>r.uiUs/1000)});
  }else{
    const bytes=key=>sum(runs.map(r=>r.transfer[key]));
    const first=r=>r.timing.toHeader-r.batch.beginSpan;
    Object.assign(result,{first:med(first),lateBeforeBatch:m.filter(r=>first(r)>150).length,
      lower:med(r=>r.queue.firstLowerMs),overlap:med(r=>r.queue.priorDecodeOverlapMs),decode:med(r=>r.batch.decodeWork),
      canvas:med(r=>r.joined.toCanvas),reversed:rows.filter(r=>r.joined.splitReversed).length,
      savedPct:round(100*(1-bytes('pipeBytes')/bytes('rawBytes'))),
      raw:bytes('rawBytes'),pipe:bytes('pipeBytes'),deltas:bytes('regionDeltas'),sparse:bytes('sparse')});
  }
  console.log(name+'-pooled='+JSON.stringify(result));
}
