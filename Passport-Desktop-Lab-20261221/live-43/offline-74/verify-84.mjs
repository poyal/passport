// Offline replay of the two numeric records plus a synthetic marker fixture.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {report,joinedTiming,observe} from './app/observe.mjs';
const median=values=>{
  const a=values.toSorted((x,y)=>x-y);
  assert(a.length&&a.every(Number.isFinite));
  return Math.round((a[(a.length-1)>>1]+a[a.length>>1])*5)/10;
};
const sameKeys=(object,keys)=>assert.deepEqual(Object.keys(object).sort(),keys.split(' ').sort());
const near=(a,b)=>assert(Math.abs(a-b)<.11);
function check(data){
  sameKeys(data,'variant clock valid rows summary quality traffic transfer timedFrames preview');
  const {rows,clock,quality:q,traffic:t,transfer:f,preview:p}=data;
  assert(data.valid&&Math.abs(clock.skew)<15&&Math.max(clock.startRtt,clock.endRtt)<25);
  assert.equal(rows.length,48);
  assert.deepEqual(report(rows),data.summary);
  assert.equal(data.summary.all.timely,48);
  for(const [i,r] of rows.entries()){
    sameKeys(r,'id source ms glyph timing batch joined');
    assert.equal(r.id,16*Math.floor(i/12)+i%12+1);
    assert(r.source&&Number.isFinite(r.ms)&&r.ms>=0);
    const x=r.timing,b=r.batch;
    sameKeys(x,'toHeader assembly toMain toWorker decode ready toApp paint merged queueLowerMs');
    sameKeys(b,'count beginSpan decodeSpan decodeWork');
    sameKeys(r.glyph,'diff inkLost error');
    assert.equal(b.count,1+x.merged);
    assert(b.count>=1&&b.decodeSpan>=b.decodeWork-1);
    assert.deepEqual(r.joined,joinedTiming(x));
    near(x.toHeader+x.assembly+r.joined.toDecoder+x.decode+x.ready+r.joined.toCanvas,r.ms);
    assert.equal(r.glyph.diff,0);assert.equal(r.glyph.inkLost,0);
    assert(r.glyph.error>=0&&r.glyph.error<=255*7296);
  }
  assert.equal(q.finalId,60);assert.deepEqual(q.finalGlyph,rows.at(-1).glyph);
  assert.equal(q.checks,q.unreadable+q.repeats+q.backwards+rows.length-1);
  assert.equal(q.backwards,0);
  assert(t.wire>=t.body&&t.body>0&&t.ms>59000&&t.ms<62000&&t.mvs>0);
  assert.equal(f.full+f.sparse+f.empty,p.delivered);
  assert.equal(f.deltas,0);assert.equal(f.rawBytes,f.pipeBytes);
  assert.equal(data.timedFrames,p.delivered);
  assert(p.live&&p.ended===1&&!p.helpers&&!p.alive);
  const motion=rows.filter(r=>r.id%16>=10);
  const med=fn=>median(motion.map(fn));
  return [med(r=>r.ms),data.summary.sustained.p95,
    med(r=>r.timing.toHeader-r.batch.beginSpan),med(r=>r.batch.decodeWork),
    med(r=>r.joined.toCanvas),motion.filter(r=>r.ms<=150).length,
    Math.round(t.wire*8/t.ms/100)/10,Math.round(f.pipeBytes*10/1048576)/10];
}
for(const [name,expected] of [
  ['baseline',[506.1,578.7,382.1,60,16.7,0,14.8,820.2]],
  ['optimized',[444.5,521.9,321.5,49,17.1,0,17.3,1031.8]]]){
  const d=JSON.parse(await readFile(new URL('live-84-'+name+'.json',import.meta.url),'utf8'));
  assert.equal(d.variant,name);
  const stats=check(d);assert.deepEqual(stats,expected);
  console.log(name,...stats);
  const corrupt=structuredClone(d);
  corrupt.rows[9].batch.count++;
  assert.throws(()=>check(corrupt));
}
// No desktop API is used. Check repeated and unreadable codes, text loss,
// final restoration, the exact two sampling bounds and the reverse counter.
let mutate,frame,code,loss=false;
const pattern=Buffer.alloc(7680);
pattern[963]=pattern[6716]=pattern[332]=255;
const ctx={getImageData(x,y,w,h){
  const data=new Uint8ClampedArray(w*h*4);
  if(w===320){
    assert.deepEqual([x,y,w,h],[768,768,320,24]);
    for(let i=0;i<pattern.length;i++)data.fill(i===332&&loss?0:pattern[i],i*4,i*4+3);
  }else{
    assert.deepEqual([x,y,w,h],[768,715,1024,11]);
    for(let i=0;i<32;i++)if(code>>>(31-i)&1)
      for(let j=0;j<11;j++)data.fill(255,(j*1024+i*32)*4,(j*1024+i*32+32)*4);
  }
  return {data};
}};
globalThis.window={};
const canvas={width:2560,height:1440,dataset:{},getContext:()=>ctx};
globalThis.document={querySelector:()=>canvas};
globalThis.MutationObserver=class{constructor(fn){mutate=fn;}observe(){}disconnect(){mutate=null;}};
observe(pattern.toString('base64'));
frame=0;
for(const i of [1,1,null,2,1,60]){
  loss=i===2;
  code=i===null?0:0xa500005a|(i<<16)|((255-i)<<8);
  canvas.dataset.frame=String(++frame);mutate();
}
const {marks,quality}=window.finishPassportChart();
assert.deepEqual(marks.map(r=>r.id),[1,2,60]);
assert.deepEqual(marks.map(r=>r.glyph.diff),[0,1,0]);
assert.deepEqual(quality,{checks:5,unreadable:1,backwards:1,repeats:1,finalId:60,finalGlyph:{diff:0,inkLost:0,error:0}});
assert.equal(mutate,null);
console.log('chart=ok');
