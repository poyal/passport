// Replay from numeric measurements only. No profiles, native workers or network.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {quant,speeds,units,extra} from './app/bursts-stats.mjs';
import {joinedTiming} from './app/observe.mjs';
const source=JSON.parse(await readFile(new URL('./bursts-results.json',import.meta.url),'utf8'));
const runs=source.runs;
assert.equal(runs.length,20);
const final=runs.filter(r=>r.test==='83-final');
assert.deepEqual(final.map(r=>r.mode),['normal','compact','compact','normal']);
assert.deepEqual(final.map(r=>r.fast),[false,true,true,false]);
const compressed=final.filter(r=>r.fast);
const ratio=compressed.reduce((s,r)=>s+r.bytes,0)/compressed.reduce((s,r)=>s+r.plain,0);
assert.equal(Math.round((1-ratio)*1000),486);
const reversed=[];
const metrics=['elapsed','late','through','decode','inbound','worker','after','packed','ipc','draw','merged','span','work','head','tail','firstDelay','paint','read','shows'];
assert.deepEqual(source.metrics,metrics);
const all=['late','through','decode','inbound','worker','read','shows'];
const grouped=new Map();
for(const run of runs){
  const {test,mode,report,series,bytes,plain,deltas}=run;
  assert.deepEqual(report.map(r=>r.hz),test==='81'?speeds.slice(0,3):speeds);
  assert(['normal','ahead','compact','compact-ahead'].includes(mode));
  if(mode.includes('compact'))assert(plain>bytes&&bytes>0&&deltas>0);
  for(const r of report){
    const group=series[r.hz],count=r.visible;
    assert.equal(group.length,metrics.length);
    const visible=group.at(-1).map(v=>v>0);
    assert(visible.at(-1));
    assert.equal(visible.filter(Boolean).length,count);
    assert.equal(group.at(-1).reduce((s,n)=>s+n,0),r.commits);
    assert.equal(group[0].filter(t=>t!==null&&t<=150).length,r.within);
    assert(r.last>=group[0].at(-1));
    const key=[test,mode,r.hz].join('/');
    if(!grouped.has(key))grouped.set(key,{n:0,times:[],last:[],decode:[],late:[],ipc:[],span:[],work:[],merged:[],within:0});
    const out=grouped.get(key);
    out.n+=units;out.within+=r.within;out.last.push(r.last);
    for(const [k,field] of metrics.entries()){
      const a=group[k];
      assert.equal(a.length,units);
      a.forEach((v,j)=>{
        if(all.includes(field)||visible[j])assert(Number.isFinite(v));
        else assert.equal(v,null);
        if(field==='shows')assert(Number.isSafeInteger(v)&&v>=0&&v<=1+extra(j));
        if(field==='elapsed'&&v!==null)assert(v>=0);
      });
      const good=a.filter(x=>x!==null);
      if(field!=='shows')assert.deepEqual(quant(good),r[field]);
      if(field==='elapsed')out.times.push(...good);
      else if(Object.hasOwn(out,field))out[field].push(...good);
    }
    for(let j=0;j<units;j++)if(visible[j]){
      assert.equal(group[0][j],group[2][j]+group[6][j]+group[7][j]+group[16][j]);
      assert.equal(group[2][j],group[1][j]+group[17][j]+group[4][j]+group[5][j]+group[3][j]);
      assert(group[13][j]>=group[0][j]);
      const joined=joinedTiming({toMain:group[4][j],toWorker:group[5][j],toApp:group[7][j],paint:group[16][j]});
      if(joined.splitReversed)reversed.push(Math.min(group[4][j],group[7][j]));
      assert.equal(group[0][j],group[1][j]+group[17][j]+joined.toDecoder+group[3][j]+group[6][j]+joined.toCanvas);
    }
  }
}
for(const [key,r] of grouped){
  console.log([key,r.n,r.times.length,r.within,...quant(r.times),quant(r.decode)[0],quant(r.late)[0],
    quant(r.ipc)[0],quant(r.merged)[0],quant(r.span)[0],quant(r.work)[0],Math.max(...r.last)].join(' '));
}
assert.equal(Math.min(...reversed),-12);
console.log('runs='+runs.length+' minSplit='+Math.min(...reversed));
