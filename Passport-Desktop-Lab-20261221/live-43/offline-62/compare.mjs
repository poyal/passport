// Recompute the 62nd test from counters only. A row corresponds to a chart
// change, not every rectangle processed by the receiver.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parse,summarize,median,pct95,phase,idAt,steps,sum} from '../offline-61/replay.mjs';
const variants=native=>native==='paced'?['nativePull1','nativePull2','nativePush3','nativePush4']:
    native?['native1','native2','nativeReader3','nativeReader4']:['base','fast','both','reader'];
function extra(line,keys){
    const entries=line.split(/\s+/).map(x=>x.split('='));
    const result={};
    for(const key of keys.split(' ')){
        const hits=entries.filter(([name])=>name===key);
        assert.equal(hits.length,1,'missing or duplicate '+key);
        assert(hits[0].length===2&&/^-?\d{1,12}(\.\d{1,6})?$/.test(hits[0][1]),key);
        result[key]=Number(hits[0][1]);
    }
    return result;
}
export function collect(input,native=false){
    const modes=native==='singlePush'?['nativePush1']:variants(native);
    const lines=input.replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean);
    for(const prefix of ['pin=match ','login=accepted','fullStream=1103','mvsPixels=confirmed','viewer=closed','result=ok']){
        assert(lines.some(x=>x.startsWith(prefix)),'incomplete session '+prefix);
    }
    const only=(pattern,keys)=>{
        const found=lines.filter(s=>s.startsWith(pattern));
        assert.equal(found.length,1,'session counter '+pattern);
        return extra(found[0],keys);
    };
    const session={...only('deltaWireBytes=','deltaWireBytes zlibRects rawRects'),
        ...only('liveMs=','liveMs frames'),...only('readAheadPeak=','readAheadPeak pauses'),
        ...only('viewer=closed','presented'),...only('sentRecords=','sentRecords verifiedRecords inputs'),
        ...only('rawIDs=','rawIDs bitmapIDs mismatchRaw mismatchBitmap')};
    assert(lines.some(l=>l.startsWith('readAheadPeak=')&&l.includes('cleared=True')));
    const clocks=lines.filter(l=>l.startsWith('syncStartMs='));
    assert.equal(clocks.length,modes.length);
    if(native){
        const start=only('nativePid=','nativePid'),end=only('nativeClosed=','nativeClosed status');
        assert(start.nativePid>0&&end.nativeClosed===start.nativePid&&end.status===0);
        if(native==='paced'||native==='singlePush')Object.assign(session,only('nativeBulk=','nativeBulk'));
    }
    const rounds=modes.map((mode,i)=>{
        const n=i+1;
        return {mode,...extra(clocks[i],'syncStartMs syncEndMs offsetChangeMs maxCommitMs'),
            ...only('pushRound='+n+' ','pushRound active fallback pushUpdates outgoing keepalives pullRequests'),
            ...only('pipelineRound='+n+' ','pipelineRound fastTiles buffered'+(native?' native':'')),
            ...only('codecRound='+n+' ','codecRound mvsFull mvsPartial mvsBytes zlib raw decodeUs pipeAndDecodeMs'),
            ...only('roundEnd='+n+' ','roundEnd sourceOK shown fullRequests regionRequests')};
    });
    const rows=lines.filter(s=>s.startsWith('id=')).map((line,i)=>{
        const stage=parse(line,native);
        assert.equal(line.split(' ').filter(x=>x.startsWith('stageVariant=')).length,1);
        const label=modes[Math.floor(i/48)];
        assert(line.endsWith(' stageVariant='+(native?label.slice(0,-1):label)),'wrong variant');
        const basic=extra(line,'a b payload withinSlot glyph responses');
        const ink=basic.glyph?extra(line,'koreanDiff asciiDiff lostInk lumaError'):{};
        const timing=stage.header===null?{}:extra(line,'unpacked bufferedAt bufferedUs tagUs');
        return {...stage,...basic,...ink,...timing};
    });
    return {session,rounds,rows};
}
function stats(rows){
    const valid=rows.filter(r=>r.stageStatus==='ok'),shown=rows.filter(r=>r.drawn>=0);
    const s=summarize(rows);
    const totals=s.totalsUs.pre;
    const pct=(v,t)=>t?Math.round(1000*v/t)/10:null;
    const pre=sum(valid.map(x=>x.preUs));
    const painted=valid.filter(r=>r.uiUs!==null);
    const duration=sum(painted.map(r=>r.preUs+r.bodyUs+r.uiUs));
    const med=k=>median(valid.map(x=>x[k]).filter(Number.isFinite));
    return {n:rows.length,valid:valid.length,paired:painted.length,drawn:shown.length,onTime:sum(rows.map(r=>r.withinSlot)),
        p50Ms:median(shown.map(r=>r.drawn)),p95Ms:pct95(shown.map(r=>r.drawn)),
        headerPct:pct(sum(painted.map(r=>r.preUs)),duration),
        priorMvsOfDisplayPct:pct(sum(painted.map(r=>r.preMvsUs)),duration),
        allMvsOfDisplayPct:pct(sum(painted.map(r=>r.preMvsUs+r.bodyMvsUs)),duration),
        preMvsPct:pct(totals.Mvs,pre),preReadPct:pct(totals.Read,pre),
        preAwaitPct:pct(totals.Await,pre),preImagePct:pct(totals.Image,pre),
        preLockPct:pct(totals.Lock,pre),preTagPct:pct(totals.Tag,pre),
        preMedianUs:med('preUs'),previousMvsMedianUs:med('preMvsUs'),bodyMvsMedianUs:med('bodyMvsUs'),
        uiMedianUs:med('uiUs'),queueKnown:s.queuedKnown,queueMedianUs:s.queueOverlapMedianUs,
        previousMvsMaxCases:valid.filter(r=>steps.every(k=>r.preMvsUs>=r['pre'+k+'Us'])&&r.preMvsUs>0).length,
        preTotalsUs:totals,bodyTotalsUs:s.totalsUs.body};
}
export function analyze({session,rounds,rows},native=false){
    const modes=variants(native);
    assert.equal(rows.length,192);
    assert.equal(rounds.length,4);
    assert(session.frames>0&&session.presented>0&&session.readAheadPeak>0&&session.readAheadPeak<=131072);
    if(!native)assert.equal(session.zlibRects+session.rawRects,0);
    assert.equal(session.inputs,0);
    if(native==='paced')assert.equal(session.nativeBulk,1);
    assert(session.verifiedRecords>0);
    const output={};
    const select=(ar,p)=>ar.filter(r=>phase(r.id)===p);
    for(const [i,round] of rounds.entries()){
        assert.equal(round.mode,modes[i]);
        for(const k of ['pushRound','pipelineRound','codecRound','roundEnd'])assert.equal(round[k],i+1);
        const pull=native==='paced'&&i<2;
        assert(round.active===Number(!pull)&&round.fallback===0);
        assert(pull?round.pullRequests>0:round.pullRequests===0);
        if(native)assert.equal(round.native,1);
        assert.equal(round.fastTiles,Number(!native&&(i===1||i===2)));
        assert.equal(round.buffered,Number(native==='paced'||i>=2));
        assert.equal((native?0:round.zlib+round.raw)+round.fullRequests+round.regionRequests,0);
        assert(round.mvsFull>0&&round.mvsBytes>0&&round.pipeAndDecodeMs>0);
        assert(Math.max(round.syncStartMs,round.syncEndMs)<40&&Math.abs(round.offsetChangeMs)<20);
        const set=rows.slice(48*i,48*(i+1));
        set.forEach((r,j)=>{
            assert.equal(r.stageRound,i+1);
            assert.equal(r.id,idAt(j));
            parse(Object.entries(r).map(([k,v])=>k+'='+(v??'NA')).join(' '));
            assert([0,1].includes(r.withinSlot)&&[0,1].includes(r.glyph));
            if(r.withinSlot)assert(r.drawn>=0&&r.drawn<=850);
            if(r.stageStatus==='ok')assert(r.header<=r.unpacked&&r.unpacked<=r.decoded);
            if(!round.buffered)assert(r.bufferedAt!==3);
        });
        assert.equal(round.shown,sum(set.map(r=>r.withinSlot)));
        assert.equal(round.sourceOK,set.filter(r=>r.id===r.a&&r.id===r.b).length);
        output[round.mode]={all:stats(set),onset:stats(select(set,'onset')),sustained:stats(select(set,'sustained')),
            stopped:stats(select(set,'transition')),still:stats(select(set,'still')),lastShown:set.at(-1).drawn>=0,
            sourceOK:round.sourceOK,glyphs:sum(set.map(r=>r.glyph)),
            changedGlyphs:set.filter(r=>r.glyph&&(r.koreanDiff||r.asciiDiff||r.lostInk)).length,
            mvsBytes:round.mvsBytes,decodeMs:round.decodeUs/1000,pipeAndDecodeMs:round.pipeAndDecodeMs};
    }
    const pipeMs=sum(rounds.map(x=>x.pipeAndDecodeMs)),coreUs=sum(rounds.map(x=>x.decodeUs));
    const pipeline={pipeMs,coreUs,corePct:Math.round(coreUs/pipeMs)/10};
    const late=rows.filter(x=>!x.withinSlot).map(r=>({round:r.stageRound,id:r.id,phase:phase(r.id),drawn:r.drawn}));
    return {all:stats(rows),sustained:stats(select(rows,'sustained')),onset:stats(select(rows,'onset')),pipeline,late,modes:output};
}
function summary(result){
    for(const [label,r] of Object.entries(result.modes)){
        const s=r.sustained;
        console.log(label,JSON.stringify({shown:r.all.drawn,timely:r.all.onTime,source:r.sourceOK,glyphs:r.glyphs,
            changed:r.changedGlyphs,allP50:r.all.p50Ms,allP95:r.all.p95Ms,start:r.onset.p50Ms,stop:r.stopped.p50Ms,
            sustained:[s.onTime,s.p50Ms,s.p95Ms],preMvsPct:s.preMvsPct,preMvsUs:s.previousMvsMedianUs,
            bodyMvsUs:s.bodyMvsMedianUs,uiUs:s.uiMedianUs}));
    }
    console.log('sustained',JSON.stringify(result.sustained));
}
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'));
if(import.meta.main){
    const mode=process.argv[2];
    if(mode==='--collect'){
        const source=collect(readFileSync(0,'utf8'));
        analyze(source);
        console.log('{"session":'+JSON.stringify(source.session)+',\n"rounds":[\n'+source.rounds.map(r=>JSON.stringify(r)).join(',\n')+
            '\n],\n"rows":[\n'+source.rows.map(r=>JSON.stringify(r)).join(',\n')+'\n]}');
    }else{
        assert(['--check','--result'].includes(mode));
        const source=read('observations.json');
        const result=analyze(source);
        if(mode==='--result')console.log(JSON.stringify(result,null,2));
        else{
            assert.deepEqual(result,read('results.json'));
            assert.throws(()=>collect('result=ok'));
            for(const mutate of [s=>s.rows.pop(),s=>s.rows[1].id=1,s=>s.rounds[1].fastTiles=0,s=>s.rows[4].preMvsUs++,
                s=>s.rounds[3].buffered=0,s=>s.rounds[0].raw++,s=>s.rounds[2].shown--,s=>s.session.inputs++]){
                const copy=structuredClone(source);
                mutate(copy);assert.throws(()=>analyze(copy));
            }
            summary(result);
        }
    }
}
