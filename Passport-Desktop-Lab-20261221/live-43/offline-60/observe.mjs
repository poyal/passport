// Offline replay of already collected counters only. Never open a screen or a socket.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'));
function analyze(d){
    const groups=new Map(),ordered=new Map();
    const add=(key,r)=>{if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r)};
    for(const row of d.rows){
        const prev=ordered.get(row.round), continued=row.stage==='motion'&&prev?.stage==='motion';
        const segment=row.stage==='motion'?(continued?'sustained':'onset'):row.stage;
        const r={...row,prevBytes:prev?.payload};
        if(!(r.header>=0&&r.unpacked>=r.header&&r.decoded>=r.unpacked&&r.drawn>=r.decoded))throw Error('timing order');
        add(segment,r);
        if(row.stage==='motion'){
            add('motion',r);add(row.arm+'-'+segment,r);
            if(continued)add('round-'+row.round,r);
        }
        ordered.set(row.round,row);
    }
    function median(values){
        const a=values.sort((a,b)=>a-b),n=a.length;
        return n?(a[(n-1)>>1]+a[n>>1])/2:null;
    }
    const stats={};
    for(const [name,ar] of groups){
        const med=f=>median(ar.map(f).filter(Number.isFinite));
        const total=f=>ar.reduce((n,r)=>n+f(r),0);
        const pct=v=>Math.round(v*1000)/10;
        stats[name]={n:ar.length,onTime:total(r=>r.withinSlot),under100:total(r=>Number(r.drawn<=100)),lateHeader:total(r=>Number(r.header>=850)),
            previousBytes:med(r=>r.prevBytes),bytes:med(r=>r.payload),header:med(r=>r.header),unpack:med(r=>r.unpacked-r.header),
            scale:med(r=>r.decoded-r.unpacked),ui:med(r=>r.drawn-r.decoded),drawn:med(r=>r.drawn),p95:ar.map(r=>r.drawn).sort((a,b)=>a-b)[Math.ceil(ar.length*.95)-1],
            shareBeforeHeader:pct(total(r=>r.header)/total(r=>r.drawn)),shareUi:pct(total(r=>r.drawn-r.decoded)/total(r=>r.drawn))};
    }
    return stats;
}
// Look back one complete observation window. No chart numbers, marker times,
// label, round, measured latencies or knowledge of the next frame on input.
class LoadHint {
    constructor(limit){this.limit=limit;this.pending=false}
    finish(bytes){
        if(!Number.isSafeInteger(bytes)||bytes<0)throw Error('invalid payload counter');
        this.pending=bytes>=this.limit;
    }
}
function replay(rows,limit){
    const r={limit,sustained:0,hits:0,onset:0,onsetHits:0,still:0,falseStill:0,stops:0,heldOnStop:0,entries:0,exits:0};
    let prev,gate;
    for(const row of rows){
        if(prev?.round!==row.round){prev=undefined;gate=new LoadHint(limit)}
        const busy=gate.pending;
        if(row.stage==='motion'){
            if(prev?.stage==='motion'){r.sustained++;if(busy)r.hits++}
            else {r.onset++;if(busy)r.onsetHits++}
        }else if(row.stage==='still'){
            r.still++;if(busy)r.falseStill++;
        }else if(row.stage==='transition'){
            r.stops++;if(busy)r.heldOnStop++;
        }
        gate.finish(row.payload);
        if(!busy&&gate.pending)r.entries++;
        if(busy&&!gate.pending)r.exits++;
        prev=row;
    }
    return r;
}
const hints={};
assert.throws(()=>new LoadHint(1024).finish(-1));
const boundary=new LoadHint(1024);
for(const [n,b] of [[1023,false],[1024,true],[0,false]]){boundary.finish(n);assert.equal(boundary.pending,b)}
const runs={}, summaries={};
for(const key of ['push','mvs','matched','paced','pipeline']){
    const doc=read('../'+key+'.json');
    assert.equal(doc.cases.length,1);
    assert.equal(doc.deadlineMs,850);
    const d=doc.cases[0];
    assert.equal(d.rows.length,192);
    assert.equal(d.rounds.length,4);
    assert.equal(d.metrics.inputs,0);
    assert(d.sessionOK);
    if(key==='pipeline'){
        const result=analyze(d);
        assert.equal(result.onset.n,16);
        assert.equal(result.sustained.n,48);
        runs.sequence=result;
    }
    for(const arm of ['A','B']){
        const set=d.rows.filter(x=>x.arm===arm);
        if(key==='pipeline'||key==='paced'||(key!=='push'&&arm==='B')){
            hints[key+'-'+arm]=[512,1024,1536].map(k=>replay(set,k*1024));
        }
        const ongoing=set.filter((x,i)=>x.stage==='motion'&&set[i-1]?.stage==='motion'&&set[i-1].round===x.round);
        assert.equal(ongoing.length,24);
        const seen=ongoing.filter(x=>x.drawn>=0);
        const med=f=>{
            let ar=seen.map(f).filter(Number.isFinite).sort((a,b)=>a-b);
            return ar.length?(ar[(ar.length-1)>>1]+ar[ar.length>>1])/2:null;
        };
        summaries[key+'-'+arm]={sent:ongoing.length,seen:seen.length,onTime:ongoing.filter(x=>x.withinSlot).length,under100:seen.filter(x=>x.drawn<=100).length,median:med(x=>x.drawn),header:med(x=>x.header>=0?x.header:null),payload:med(x=>x.payload)};
    }
}
const result={...runs,summaries,hints};
if(process.argv.includes('--check')){
    const saved=read('results.json');
    assert.deepEqual(saved.observed,result);
    for(const group of saved.bench.groups){
        assert.equal(group.tested,group.arms.reduce((total,a)=>total+a.rectangles+group.count,0));
        for(const arm of group.arms){
            assert.equal(arm.batches.length,arm.runs);
            assert.equal(arm.rectangles,group.count*arm.runs);
            assert(arm.peak<=arm.capKiB*1024&&arm.peak>=0);
            const b=[...arm.batches].sort((a,b)=>a-b);
            assert(Math.abs(arm.batchMs-(b[(b.length-1)>>1]+b[b.length>>1])/2)<0.0011);
            assert.equal(arm.batchP95,b[Math.ceil(b.length*.95)-1]);
        }
    }
    assert.equal(saved.bench.groups.length,7);
    for(const test of saved.paint)assert(test.verified>=1&&test.peak<=64&&test.deferMs<=16&&test.mergedPixels<=test.eagerPixels);
    assert.equal(saved.paint.length,6);
    console.log('timing=960 replay=ok batches=ok paint=ok');
}else console.log(JSON.stringify(result));
