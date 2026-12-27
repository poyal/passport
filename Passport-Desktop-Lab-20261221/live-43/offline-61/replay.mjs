// Reads only numeric counters. Neither the original log lines nor identifiers are emitted.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8').replace(/^\uFEFF/,''));
const steps=['Gap','Work','Await','Tag','Read','Mvs','Lock','Image'];
const prefixes=['pre','body'];
const fields=new Set(['id','header','decoded','drawn','stageRound','stageArm','stageStatus','uiUs','queuedOverlapUs',
    ...prefixes.flatMap(p=>['',...steps].map(s=>p+s+'Us'))]);
const sum=a=>a.reduce((x,y)=>x+y,0);
const median=a=>{
    if(!a.length)return null;
    const b=a.toSorted((x,y)=>x-y);
    return (b[(b.length-1)>>1]+b[b.length>>1])/2;
};
const pct95=a=>a.length?a.toSorted((x,y)=>x-y)[Math.ceil(a.length*.95)-1]:null;
const idAt=i=>16*Math.floor(i/12)+i%12+1;
const phase=id=>id%16>=10?'sustained':id%16===9?'onset':id===1?'start':id%16===1?'transition':'still';
function parse(line,armOrder='AABB'){
    const row=Object.create(null);
    for(const part of line.trim().split(/\s+/)){
        const split=part.indexOf('=');
        if(split<1)continue;
        const field=part.slice(0,split);
        if(!fields.has(field))continue;
        assert(!Object.hasOwn(row,field),'duplicate counter');
        const v=part.slice(split+1);
        if(field==='stageStatus'||field==='stageArm')row[field]=v;
        else if(v==='NA')row[field]=null;
        else{
            assert(/^-?\d{1,9}$/.test(v),'invalid counter');
            row[field]=Number(v);
        }
    }
    const order=armOrder==='singlePush'?'B':'AABB';
    assert(row.stageRound>=1&&row.stageRound<=order.length&&row.stageArm===order[row.stageRound-1],'round');
    assert(row.id>=1&&row.id<=60&&row.id%16>=1&&row.id%16<=12,'chart position');
    assert(['order','history','missing','ok'].includes(row.stageStatus),'status');
    if(row.stageStatus!=='ok')return row;
    const us=k=>{assert(Number.isInteger(row[k])&&row[k]>=0,'invalid duration');return row[k]};
    for(const p of prefixes)assert.equal(sum(steps.map(s=>us(p+s+'Us'))),us(p+'Us'),'split');
    // Old fields are independently rounded to the nearest millisecond.
    const agrees=(t,k)=>assert(Math.abs(t-us(k)*1000)<=501,'time mismatch');
    agrees(row.preUs,'header');
    agrees(row.preUs+row.bodyUs,'decoded');
    if(row.uiUs!==null)agrees(row.preUs+row.bodyUs+us('uiUs'),'drawn');
    if(row.queuedOverlapUs!==null)assert(us('queuedOverlapUs')<=row.preUs,'queue outside interval');
    return row;
}
function summarize(rows){
    const valid=rows.filter(x=>x.stageStatus==='ok');
    const shown=valid.filter(x=>x.uiUs!==null);
    const q=valid.filter(x=>x.queuedOverlapUs!==null);
    const totals=Object.fromEntries(prefixes.map(p=>[p,Object.fromEntries(steps.map(s=>[s,sum(valid.map(x=>x[p+s+'Us']))]))]));
    const duration=shown.map(r=>r.preUs+r.bodyUs+r.uiUs);
    return {count:rows.length,valid:valid.length,shown:shown.length,queuedKnown:q.length,
        status:Object.fromEntries(['order','missing','history'].map(k=>[k,rows.filter(r=>r.stageStatus===k).length])),
        p50Us:median(duration),p95Us:pct95(duration),queueOverlapMedianUs:median(q.map(r=>r.queuedOverlapUs)),
        totalsUs:totals,uiTotalUs:sum(shown.map(r=>r.uiUs))};
}
function report(lines){
    assert(!lines.some(s=>/\bstageVariant=/.test(s)),'use offline-62 for a four-way comparison');
    const rows=lines.filter(s=>/(?:^|\s)stage(?:Round|Status)=/.test(s)).map(parse);
    // A complete AABB run is required. Never pool incomplete rounds or skip lost markers.
    assert.equal(rows.length,192,'expected one complete 4 x 48 run');
    rows.forEach((r,i)=>assert(r.stageRound===1+Math.floor(i/48)&&r.id===idAt(i%48),'row missing or out of order'));
    const result={all:summarize(rows)};
    for(const arm of ['A','B']){
        const group=rows.filter(x=>x.stageArm===arm);
        result[arm]=Object.fromEntries(['start','still','transition','onset','sustained'].map(k=>[k,summarize(group.filter(x=>phase(x.id)===k))]));
    }
    return result;
}
function history(){
    const doc=read('../pipeline.json');
    assert(doc.cases.length===1&&doc.cases[0].sessionOK&&doc.deadlineMs===850&&doc.sequence==='AABB');
    const rows=doc.cases[0].rows;
    assert.equal(rows.length,192);
    rows.forEach((r,i)=>{
        assert(r.id===idAt(i%48)&&r.round===1+Math.floor(i/48)&&r.arm===doc.sequence[r.round-1]);
        assert(r.header>=0&&r.unpacked>=r.header&&r.decoded>=r.unpacked&&r.drawn>=r.decoded);
        assert.equal(r.withinSlot,Number(r.drawn<doc.deadlineMs));
    });
    const sustained=rows.filter(r=>phase(r.id)==='sustained');
    assert.equal(sustained.length,48);
    const stats=a=>{
        const known=a.filter(r=>r.bufferedAt>0);
        const crossing={header:0,unpacked:0,decoded:0,drawn:0,onTime:0};
        for(const r of a){
            const k=['header','unpacked','decoded','drawn'].find(k=>r[k]>=850);
            crossing[k??'onTime']++;
        }
        const p50=k=>median(a.map(r=>r[k]));
        return {count:a.length,headerMedianMs:p50('header'),drawnMedianMs:p50('drawn'),drawnP95Ms:pct95(a.map(r=>r.drawn)),
            shareBeforeHeaderPct:Math.round(1000*sum(a.map(r=>r.header))/sum(a.map(r=>r.drawn)))/10,
            firstAtOrAfter850ms:crossing,queueObservations:known.length,bufferedMedianUs:median(known.map(r=>r.bufferedUs)),
            tagMedianUs:p50('tagUs'),stageCoverage:a.filter(r=>r.stageStatus==='ok').length};
    };
    return {source:'59 / pipeline.json',sustained:stats(sustained),A:stats(sustained.filter(x=>x.arm==='A')),B:stats(sustained.filter(x=>x.arm==='B'))};
}
function verify(f){
    assert.equal(f.intervals,10000);
    assert.equal(f.stressEdges,157601);
    assert.equal(f.sent,0);
    assert.equal(f.frames,2);
    for(const k of ['locked','gap','queued','read','awaited'])assert(f.injectedUs[k]>=10000);
    const synthetic=f.scenarios.map(parse).map(r=>{
        const dominant=steps.reduce((a,b)=>r['pre'+a+'Us']>=r['pre'+b+'Us']?a:b);
        return {dominant,dominantUs:r['pre'+dominant+'Us'],preUs:r.preUs,bodyUs:r.bodyUs,uiUs:r.uiUs,
            totalUs:r.preUs+r.bodyUs+r.uiUs,queuedOverlapUs:r.queuedOverlapUs};
    });
    assert.deepEqual(synthetic.map(r=>r.dominant),['Mvs','Await','Read','Lock']);
    assert.deepEqual(synthetic.map(r=>r.queuedOverlapUs),[695000,null,null,null]);
    assert(synthetic.every(r=>r.totalUs===855000));
    const line=f.scenarios[0];
    for(const bad of ['preUs=0','bodyImageUs=0','uiUs=0','queuedOverlapUs=800000','preWorkUs=-1','stageStatus=other']){
        assert.throws(()=>parse(line.replace(new RegExp(bad.split('=')[0]+'=\\S+'),bad)));
    }
    assert.throws(()=>parse(line+' uiUs=0'));
    assert.throws(()=>parse(line.replace('uiUs=13000','')));
    const mock=Array.from({length:192},(_,i)=>f.scenarios[i%4].replace(/^id=\d+/,'id='+idAt(i%48))
        .replace('stageRound=1 stageArm=A','stageRound='+(1+Math.floor(i/48))+' stageArm='+(i<96?'A':'B')));
    const summary=report(mock);
    assert.equal(summary.all.shown,192);
    assert.equal(summary.B.sustained.p50Us,855000);
    assert.equal(summary.A.sustained.count,24);
    assert.equal(summary.all.queuedKnown,48);
    assert.throws(()=>report(mock.slice(1)));
    assert.throws(()=>report([mock[1],...mock.slice(1)]));
    const mixed=[...mock];
    for(const [i,status] of ['history','missing','order'].entries())mixed[i]=mixed[i].replace(/stageStatus=.*/,'stageStatus='+status);
    mixed[3]=mixed[3].replace('uiUs=13000','uiUs=NA');
    mixed[4]=mixed[4].replace('queuedOverlapUs=695000','queuedOverlapUs=0');
    const tally=report(mixed).all;
    assert(tally.valid===189&&tally.shown===188&&tally.queuedKnown===47);
    const liveFormat=report(f.reported);
    assert.deepEqual(liveFormat.all.status,{order:1,missing:1,history:0});
    assert.equal(liveFormat.all.valid,190);
    assert.equal(liveFormat.all.shown,189);
    assert.equal(liveFormat.all.queueOverlapMedianUs,30000);
    assert.equal(liveFormat.B.sustained.p95Us,80000);
    assert.equal(liveFormat.A.sustained.totalsUs.pre.Read,24*39000);
    return {historical:history(),synthetic,checks:{intervals:f.intervals,stressEdges:f.stressEdges,frames:f.frames,sent:f.sent,trialRows:f.reported.length}};
}
export {parse,summarize,median,pct95,phase,idAt,steps,sum};
if(import.meta.main){
    const input=readFileSync(0,'utf8').replace(/^\uFEFF/,'');
    if(process.argv[2]==='--stdin'){
        console.log(JSON.stringify(report(input.split(/\r?\n/)),null,2));
    }else{
        assert(['--check','--result'].includes(process.argv[2]));
        const f=JSON.parse(input),results=verify(f);
        if(process.argv[2]==='--check'){
            assert.deepEqual(results,read('results.json'));
            console.log(JSON.stringify({ok:true,...results.checks,injectedUs:f.injectedUs}));
        }else console.log(JSON.stringify(results,null,2));
    }
}
