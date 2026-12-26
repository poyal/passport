import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=f=>JSON.parse(readFileSync(new URL(f,import.meta.url),'utf8'));
const round=x=>+x.toFixed(4);
const pct=(a,b)=>+(100*(1-b/a)).toFixed(1);
function distribution(v,n){
    assert.equal(v.length,n);
    assert(v.every(x=>Number.isFinite(x)&&x>0));
    const a=v.toSorted((a,b)=>a-b);
    return {p50:round((a[(n-1)>>1]+a[n>>1])/2),p95:a[Math.ceil(n*.95)-1]};
}
const checkClose=(a,b)=>assert(Math.abs(a-b)<0.0011,'inconsistent timing');
function verifyArm(arm,n){
    const d=distribution(arm.samples,n);
    checkClose(d.p50,arm.p50);checkClose(d.p95,arm.p95);
    return d;
}
function pair(g,n,pipe=false){
    const prior=verifyArm(g.prior,n),sparse=verifyArm(g.sparse,n);
    if(pipe){
        for(const [key,info] of [['prior',prior],['sparse',sparse]]){
            const a=g[key];
            info.core=distribution(a.core,n).p50;
            info.overhead=distribution(a.overhead,n).p50;
            checkClose(info.core,a.coreMs);checkClose(info.overhead,a.overheadMs);
            for(let i=0;i<n;i++)checkClose(a.core[i]+a.overhead[i],a.samples[i]);
        }
    }
    return {prior,sparse,savedPct:pct(prior.p50,sparse.p50),
        wins:g.sparse.samples.filter((v,i)=>v<g.prior.samples[i]).length};
}
function analyze(d){
    const {bench,tiles,pipe,native,samples}=d;
    assert.deepEqual(bench.checks,{checks:275,referenceChecks:25});
    assert.equal(bench.groups.length,8);assert.equal(tiles.stress,8192);
    assert.equal(pipe.groups.length,3);assert.equal(pipe.avx2,true);
    assert.equal(tiles.groups.length,5);assert.equal(native.length,5);
    const cases=bench.groups.map((g,i)=>{
        assert.equal(g.kind,['dc','ac','texture','repeat','partial','mono','mixed','mixed'][i]);
        assert.equal(g.runs,i===7?13:21);
        assert.equal(g.w,i===7?5120:1280);assert.equal(g.h,g.w*9/16);
        return {kind:g.kind,w:g.w,runs:g.runs,stock:verifyArm(g.arms.stock,g.runs),...pair(g.arms,g.runs)};
    });
    const paths=pipe.groups.map((g,i)=>{
        assert.equal(g.kind,i===1?'base+partial':'mixed');assert.equal(g.w,i===2?5120:1280);
        assert.equal(g.h,g.w*9/16);assert.equal(g.runs,[21,24,13][i]);
        assert.equal(g.checkedFrames,(g.runs+4)*2);
        const output={kind:g.kind,w:g.w,runs:g.runs,...pair(g,g.runs,true)};
        if(i===1){
            for(const [j,part] of ['reference','partial'].entries()){
                const a=distribution(g.prior.samples.filter((_,i)=>i%2===j),12);
                const b=distribution(g.sparse.samples.filter((_,i)=>i%2===j),12);
                output[part]={prior:a,sparse:b,savedPct:pct(a.p50,b.p50)};
            }
        }
        return output;
    });
    const pixels=tiles.groups.map((g,i)=>{
        assert.equal(g.kind,['flat','edge','detail','chroma','mixed'][i]);
        assert.equal(g.kind,native[i].kind);assert.equal(g.count,8192);assert.equal(native[i].count,8192);
        const arms=pair(g,21),cpp=distribution(native[i].samples,21);
        return {kind:g.kind,...arms,cpp,sparseToCpp:round(arms.sparse.p50/cpp.p50)};
    });
    if(samples)for(const arm of [samples.prior,samples.sparse]){
        for(const key of ['idct','planes','pixels','tiles','partial','entropy','reference','other'])
            assert(Number.isInteger(arm[key])&&arm[key]>=0);
        assert(Object.values(arm).reduce((a,b)=>a+b)>100);
    }
    return {cases,paths,pixels,samples,checkedFrames:pipe.groups.reduce((n,g)=>n+g.checkedFrames,0),
        checkedTiles:native.reduce((n,g)=>n+g.count,0)};
}
if(process.argv[2]==='--stdin'){
    const data=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''));
    console.log(JSON.stringify(analyze(data)));
}else{
    assert(['--result','--check'].includes(process.argv[2]));
    const raw=read('measurements.json');
    const computed=analyze(raw);
    if(process.argv[2]==='--result')console.log(JSON.stringify(computed,null,2));
    else{
        assert.deepEqual(computed,read('results.json'));
        for(const fn of [d=>d.native.pop(),d=>d.pipe.groups[1].checkedFrames--,d=>d.tiles.stress--,
            d=>d.bench.groups[2].arms.sparse.p50++,d=>d.pipe.groups[0].prior.samples[3]+=1,
            d=>d.bench.checks.referenceChecks--,d=>d.native[3].samples[0]=-1]){
            const damaged=structuredClone(raw);fn(damaged);assert.throws(()=>analyze(damaged));
        }
        console.log('verified updates=275 state=25 pipeFrames=140 nativeTiles=40960 stress=8192 invalid=7');
    }
}
