import {Base,Fast,Next,make,kinds,canvas,same,state,stats,rng,pack} from './fixtures.mjs';
import assert from 'node:assert/strict';
const types=[Base,Fast,Next];
const names=['stock','prior','sparse'];
function validate(){
    const rand=rng(6300),views=types.map(T=>canvas(T,301,225));
    let checks=0,referenceChecks=0;
    function compare(body,...rect){
        const results=views.map(v=>v.draw(body,...rect));
        same(results[0],results[1]);same(results[0],results[2]);checks++;
    }
    function compareState(){
        for(const v of views.slice(1))state(views[0].decoder,v.decoder);
        referenceChecks++;
    }
    for(let i=0;i<192;i++){
        const w=1+rand(),h=1+rand()%217,x=i%3?rand()%(302-w):301-w,y=i%2?rand()%(226-h):225-h;
        const kind=kinds[i%kinds.length];
        // The sign bit for chroma deltas depends on the full-update baseline.
        // These packets are for neutral chroma, including unaligned rectangles.
        if(kind==='partial')compare(make('repeat',w,h),w,h,x,y);
        compare(make(kind,w,h,100+i),w,h,x,y);
        if(i%12===0)compareState();
    }
    for(let i=0;i<8;i++){
        compare(make('repeat',16,8),16,8);
        compare(Buffer.from('010e1340a9436bb398','hex'),16,8);
        compare(Buffer.from('010e13405286d76730','hex'),16,8);
        const index=views[0].decoder._cacheWriteIdx-1;
        const load=Buffer.concat([Buffer.from([1,14,19]),pack('00110'+index.toString(2).padStart(16,'0')+'011011010111011001110011')]);
        compare(load,16,8);
        compare(load,16,8);
        compare(Buffer.from([2,...Array.from({length:128},()=>1+rand()%255)]),16,8);
        compare(load,16,8);
        compareState();
    }
    compareState();
    return {checks,referenceChecks};
}
function benchmark(kind,w,h,runs){
    const views=types.map(T=>canvas(T,w,h));
    if(kind==='partial')for(const v of views)v.draw(make('repeat',w,h));
    const frames=[0,1,2,3].map(offset=>make(kind,w,h,500+offset));
    const samples=types.map(()=>[]);
    // All permutations, alternating the first and last decoder in each block.
    const order=[[0,1,2],[2,1,0],[1,2,0],[0,2,1],[2,0,1],[1,0,2]];
    for(let r=0;r<runs+6;r++){
        const outputs=[];
        for(const i of order[r%6]){
            const start=performance.now();
            outputs[i]=views[i].draw(frames[r%4]);
            const ms=performance.now()-start;
            if(r>=6)samples[i].push(+ms.toFixed(3));
        }
        same(outputs[0],outputs[1]);same(outputs[0],outputs[2]);
    }
    for(const v of views.slice(1))state(views[0].decoder,v.decoder);
    return {kind,w,h,runs,arms:Object.fromEntries(names.map((name,i)=>[name,stats(samples[i])]))};
}
if(process.argv[3]==='profile'){
    // This separate CPU sampling run uses a local in-process V8 session only.
    const {Session,url}=await import('node:inspector/promises');
    assert.equal(url(),undefined);
    const session=new Session();
    session.connect();
    try{
        await session.post('Profiler.enable');
        await session.post('Profiler.setSamplingInterval',{interval:200});
        const out={};
        for(const [name,T] of [['prior',Fast],['sparse',Next]]){
            const w=1280,h=720,v=canvas(T,w,h);
            const frames=['mixed','texture','dc','repeat','partial','mono'].map(k=>make(k,w,h));
            const batch=()=>{for(const b of frames)v.draw(b)};
            for(let i=0;i<5;i++)batch();
            await session.post('Profiler.start');
            for(let i=0;i<35;i++)batch();
            const {profile}=await session.post('Profiler.stop');
            const counts={idct:0,planes:0,pixels:0,tiles:0,partial:0,entropy:0,reference:0,other:0};
            for(const part of profile.nodes){
                const f=part.callFrame.functionName;
                const key=/idct8x8|idctFlat|rangeLimit/.test(f)?'idct':
                    /_transformPlane|^solid$/.test(f)?'planes':/_dequantAndRender|renderChroma63|^clip$/.test(f)?'pixels':
                    /_putTile|_blitRegion|_copyTile$|row8|blitImage/.test(f)?'tiles':
                    /_copyTileDesc|_loadCacheAndRender/.test(f)?'reference':
                    /Partial/.test(f)?'partial':/readBit|decode|Rice|Huffman/.test(f)?'entropy':'other';
                counts[key]+=part.hitCount||0;
            }
            out[name]=counts;
        }
        console.log(JSON.stringify(out));
    }finally{session.disconnect();}
}else if(process.argv[3]==='verify'){
    console.log(JSON.stringify(validate()));
}else{
    const checks=validate(),groups=[];
    for(const kind of kinds)groups.push(benchmark(kind,1280,720,21));
    groups.push(benchmark('mixed',5120,2880,13));
    console.log(JSON.stringify({checks,groups}));
}
