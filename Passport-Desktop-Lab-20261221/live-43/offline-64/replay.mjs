import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'));
const round=v=>+v.toFixed(4);
function stats(x){
    assert(x.length>0&&x.every(n=>Number.isFinite(n)&&n>0));
    const a=x.toSorted((a,b)=>a-b);
    return {p50:round((a[(a.length-1)>>1]+a[a.length>>1])/2),p95:a[Math.ceil(a.length*.95)-1]};
}
function timing(group,pick){
    const report={};
    for(const name of ['js','full','half']){
        const arm=group[name],slice=a=>a.filter((_,i)=>pick(i));
        for(const key of ['ms','core','pixels'])assert.equal(arm[key].length,group.runs);
        for(let i=0;i<group.runs;i++)assert(arm.core[i]+arm.pixels[i]<=arm.ms[i]+.002);
        report[name]={...stats(slice(arm.ms)),coreMs:stats(slice(arm.core)).p50,pixelMs:stats(slice(arm.pixels)).p50};
    }
    report.savedPct=+(100*(1-report.half.p50/report.js.p50)).toFixed(1);
    report.wins=group.js.ms.filter((ms,i)=>pick(i)&&group.half.ms[i]<ms).length;
    return report;
}
function analyze(d){
    assert.deepEqual(d.check,{frames:751,states:60,cacheWrites:70656,invalid:12});
    assert.deepEqual(d.check,d.scalar);
    assert(d.bench.avx2&&d.bench.groups.length===3);
    let verified=0;
    const groups=d.bench.groups.map((group,i)=>{
        const {kind,w,h,runs}=group;
        assert.equal(w,i===2?5120:1280);
        assert.equal(h,w*9/16);
        assert.equal(kind,i===1?'partials':'mixed');
        assert.equal(runs,i===2?18:24);
        assert.equal(group.verified,3*(runs+6));verified+=group.verified;
        const result={kind,w,h,runs,...timing(group,()=>true)};
        if(i===1){
            result.base=timing(group,i=>i%2===0);
            result.partial=timing(group,i=>i%2===1);
        }
        return result;
    });
    const {soak:s}=d;
    if(s||d.seconds){
        assert(Number.isInteger(d.seconds)&&d.seconds>0&&s.elapsedMs>=d.seconds*1000);
        assert(Number.isInteger(s.frames)&&s.frames>=256&&s.cacheChecks===Math.floor(s.frames/4));
        assert(s.isolatedFailures===3&&s.growthBytes<33554432&&s.handleDelta<=2&&s.peakBytes>0);
    }
    return {vectors:d.check,verified,groups,soak:s??null};
}
if(process.argv[2]==='--stdin'){
    const raw=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''));
    console.log(JSON.stringify({raw,summary:analyze(raw)}));
}else{
    const data=read('measurements.json'),result=analyze(data);
    if(process.argv[2]==='--result')console.log(JSON.stringify(result,null,2));
    else{
        assert.equal(process.argv[2],'--check');
        assert.equal(data.seconds,300);
        assert.deepEqual(result,read('results.json'));
        for(const fn of [d=>d.check.frames--,d=>d.scalar.cacheWrites--,d=>d.bench.groups.pop(),
            d=>d.bench.groups[0].verified--,d=>d.bench.groups[2].half.ms[4]=0,d=>d.soak.isolatedFailures--,
            d=>d.soak.elapsedMs=4,d=>d.soak.handleDelta=5,d=>d.soak.growthBytes=50000000]){
            const copy=structuredClone(data);fn(copy);assert.throws(()=>analyze(copy));
        }
        console.log('checks=751x2 reference=60x2 pipeline=252 negativeReplay=9 soakMs='+result.soak.elapsedMs);
    }
}
