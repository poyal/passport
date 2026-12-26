import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {analyze} from '../offline-62/compare.mjs';
import {median,pct95,sum,phase} from '../offline-61/replay.mjs';

const read=name=>JSON.parse(readFileSync(new URL(name+'.json',import.meta.url),'utf8'));
const data=read('platforms');
const copies=read('copy');
function validatePlatforms(d){
    const {macArm64:mac,tabs,mixed}=d;
    assert.deepEqual(mixed,{sessions:2,raw:64,zlib:64,mvsFull:132,mvsPartial:4,invalid:2});
    for(const m of [mac.neon,mac.scalar]){
        assert.deepEqual(m.vectors,{frames:751,states:60,cacheWrites:70656,invalid:12});
        for(const w of [1280,5120]){
            const group=m[w];
            assert.equal(group.reduced,w===5120);
            assert.equal(group.verified,w===5120?12:24);
            assert(group.roundTripUs>group.coreUs&&group.coreUs>0&&group.publishUs>0);
        }
    }
    assert.equal(tabs.macLocked.electron,tabs.windows.electron);
    assert.equal(tabs.macLocked.packages,533);
    for(const tab of [tabs.macExisting,tabs.windows,tabs.macLocked]){
        assert.deepEqual(tab.hidden,{mode:'hidden',created:2,shown:0,focused:0});
        assert(tab.started===7&&tab.ended===tab.started&&tab.alive===0&&tab.delivered>=12);
        assert(tab.sshSessions===1&&tab.sftpListings===14&&tab.switches===36&&tab.fileRevisits===12);
        assert(tab.rejected===2&&tab.crossWindowRejected===1&&tab.crash===1&&tab.reload===1&&tab.peak===5);
    }
}
function validateCopies(list){
    assert.equal(list.length,4);
    return list.map(({w,h,half,n,timings,extra},i)=>{
        assert.equal(w,i<2?1280:5120);assert.equal(h,w*9/16);
        assert.equal(n,i<2?24:20);assert.equal(half,!!(i%2));
        for(const group of [timings,extra]){
            assert.equal(group.length,2);
            for(const times of group)assert(times.length===n&&times.every(t=>Number.isFinite(t)&&t>0));
        }
        const [a,b]=timings;
        return {w,half,n,ms:timings.map(median),ms95:timings.map(pct95),overheadMs:extra.map(median),
            wins:a.filter((t,j)=>b[j]<t).length};
    });
}
function validateSoak(s){
    assert(s.elapsedMs>=7200000&&s.frames>=216000&&s.frames<=216100);
    assert(s.syncs===Math.floor(s.frames/120)&&s.cacheChecks===Math.floor(s.frames/4));
    assert(s.peakBytes>0&&s.growthBytes<32*1024*1024&&s.handleDelta<=2&&s.isolatedFailures===3);
}
function samples(rows){
    const painted=rows.filter(r=>r.drawn>=0);
    const times=painted.map(r=>r.drawn);
    return {total:rows.length,shown:times.length,inTime:sum(rows.map(r=>r.withinSlot)),median:median(times),p95:pct95(times)};
}
function examine(prefix,mode){
    const input=read(prefix+'observations');
    const r=analyze(input,mode);
    assert.deepEqual(r,read(prefix+'results'));
    assert.equal(input.session.mismatchRaw+input.session.mismatchBitmap,0);
    return [0,2].map(start=>{
        const rows=input.rows.slice(48*start,48*(start+2));
        const trials=input.rounds.slice(start,start+2);
        return {name:trials[0].mode,all:samples(rows),
            ...Object.fromEntries(['still','onset','sustained','transition'].map(p=>[p,samples(rows.filter(row=>phase(row.id)===p))])),
            source:sum(trials.map(t=>t.sourceOK)),payload:sum(trials.map(t=>t.mvsBytes)),
            glyphs:sum(rows.map(r=>r.glyph)),glyphChanges:rows.filter(r=>r.glyph&&(r.koreanDiff||r.asciiDiff||r.lostInk)).length};
    });
}
validatePlatforms(data);
const result={copies:validateCopies(copies),conditions:examine('',true)};
if(process.argv.includes('--paced'))result.conditions.push(...examine('paced-','paced'));
if(process.argv.includes('--soak')){
    const s=read('soak');
    validateSoak(s);
    for(const field of ['elapsedMs','frames','syncs','cacheChecks','isolatedFailures']){
        assert.throws(()=>validateSoak({...s,[field]:0}));
    }
    result.soak=s;
    const t=read('long-tabs');
    assert(t.hidden.mode==='hidden'&&t.hidden.shown===0&&t.hidden.focused===0);
    assert(t.minuteChecks===75&&t.holdMs>=4500000&&t.switches===261);
    assert(t.fileRevisits===87&&t.sftpListings===89&&t.sshSessions===1);
    assert(t.crossWindowRejected===1&&t.reload===1&&t.crash===1&&t.rejected===2);
    assert(t.started===7&&t.ended===7&&t.alive===0&&t.peak===5&&t.delivered>750);
    result.longTabs=t;
}
for(const mutate of [s=>s.tabs.windows.started++,s=>s.tabs.macLocked.alive++,s=>s.tabs.macExisting.hidden.shown++,
    s=>s.macArm64.neon.vectors.frames--,s=>s.mixed.zlib--]){
    const clone=structuredClone(data);mutate(clone);assert.throws(()=>validatePlatforms(clone));
}
assert.throws(()=>validateCopies(copies.slice(1)));
console.log(JSON.stringify(result,null,2));
