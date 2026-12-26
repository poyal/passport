// Counterfactual replay and virtual link, not a network benchmark.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const slot=850,MiB=1048576;
function load(name){
    const d=JSON.parse(readFileSync(new URL('../'+name+'.json',import.meta.url),'utf8')).cases[0];
    const arm=k=>d.rows.filter(r=>r.arm===k);
    const z=arm('A'),m=arm('B');
    assert.equal(z.length,96);assert.equal(m.length,96);
    return z.map((r,i)=>{
        assert.equal(m[i].id,r.id);assert.equal(m[i].round,r.round+2);
        assert.equal(r.a,r.id);assert.equal(m[i].a,m[i].id);
        return {Z:r,M:m[i]};
    });
}
const traces={original:load('mvs'),matched:load('matched')};
function quant(v,p){
    const a=v.slice().sort((a,b)=>a-b);
    return a.length?+a[Math.ceil(a.length*p)-1].toFixed(2):null;
}
// Only history is available when choosing the next interval. No label,
// marker, future damage or parallel stream may be used for that choice.
class Selector {
    mode='M'; age=2;
    decide(totals,link){
        const previous=this.mode;
        if(this.age>=2){
            if(this.mode==='M'&&link>=350&&totals.payload>=600*1024&&totals.responses>=12)this.mode='Z';
            else if(this.mode==='Z'&&(link<300||totals.payload<4*MiB||totals.responses<8))this.mode='M';
        }
        this.age=previous===this.mode?this.age+1:1;
        return previous!==this.mode;
    }
}
function replay(pairs,mode,penaltyMs){
    const sel=new Selector();
    let switches=0,onTime=0,unseen=0,traffic=0,motion=0,zlib=0;
    let cost=0;const drawn=[];
    for(let i=0;i<pairs.length;i++){
        const current=mode==='adaptive'?sel.mode:mode;
        const row=pairs[i][current];
        if(current==='Z')zlib++;
        traffic+=row.payload;
        if(row.drawn<0)unseen++;
        else {
            const time=row.drawn+cost;
            drawn.push(time);
            if(row.withinSlot&&time<slot){onTime++;if(row.stage==='motion')motion++;}
        }
        const changed=mode==='adaptive'&&sel.decide(row,1000)&&i+1<pairs.length;
        cost=changed?penaltyMs:0;
        if(changed)switches++;
    }
    return {mode,penaltyMs,onTime,motion,static:onTime-motion,unseen,switches,zlib,traffic,p95:quant(drawn,.95)};
}
const replayed={};
for(const [name,set] of Object.entries(traces)){
    replayed[name]=[replay(set,'Z',0),replay(set,'M',0),...[0,150,500,900].map(delay=>replay(set,'adaptive',delay))];
    for(let i=0;i<2;i++){
        const a=replayed[name][i];
        assert.equal(a.onTime,set.filter(p=>p[a.mode].withinSlot).length);
        assert.equal(a.traffic,set.reduce((s,p)=>s+p[a.mode].payload,0));
    }
}
const scenarios=[
    {id:'lan',rate:1000,rtt:2,jitter:0,loss:0,pause:0},
    {id:'wan',rate:100,rtt:40,jitter:10,loss:0,pause:0},
    {id:'delay',rate:100,rtt:180,jitter:40,loss:0,pause:0},
    {id:'loss',rate:100,rtt:40,jitter:10,loss:0.01,pause:0},
    {id:'pause',rate:100,rtt:40,jitter:10,loss:0,pause:1200},
    {id:'slow',rate:20,rtt:100,jitter:25,loss:0.01,pause:1200},
    {id:'outage',rate:100,rtt:40,jitter:10,loss:0,pause:6000}
];
// Aggregate bytes from each 850 ms slot arrive as one virtual burst.
// A loss stalls in-order delivery by an RTT for that 32 KiB transfer unit.
// The virtual sender only stores a timestamp, never payload. A backlog
// beyond 4 seconds invalidates the stream and requires a new full refresh.
function link(pairs,mode,scenario,count){
    const {rate,rtt,jitter,loss,pause}=scenario;
    let seed=58;
    function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
    const sel=new Selector();
    let free=0,lastArrival=0,good=0,resets=0,aborted=0,bytes=0,lost=0;
    let sync=true,waiting=[],maxQueued=0,switches=0,pauseCount=0;
    let last=-1,recovered=0,needRecovery=false,resumeAt=0,held=0;
    const delivered=[];
    function drain(now){
        while(waiting.length&&waiting[0].end<=now){
            let q=waiting.shift();
            assert.ok(q.id>last);last=q.id;
            if(needRecovery){recovered++;needRecovery=false;}
            delivered.push(q.delay);
            if(q.delay<slot)good++;
        }
    }
    for(let i=0;i<count;i++){
        const t=i*slot;
        drain(t);
        // Do not repeatedly reset or pretend the blackout ended early.
        if(t<resumeAt){aborted++;held++;continue;}
        const current=mode==='adaptive'?sel.mode:mode;
        const row=pairs[i%pairs.length][current];
        // Seed and each switch are charged one assumed 2 MiB sync image.
        const n=row.payload+(sync?2*MiB:0);
        bytes+=n;
        free=Math.max(t,free);
        if(pause&&i%36===18){free+=pause;pauseCount++;}
        let retries=0;
        if(loss)for(let k=0;k<Math.ceil(n/32768);k++)if(random()<loss)retries++;
        lost+=retries;
        const service=(n+retries*32768)*8/(rate*1000)+retries*rtt;
        free+=service;
        const end=Math.max(lastArrival,free+Math.max(0,rtt/2+(2*random()-1)*jitter));
        if(end-t>=4000){
            // Conservative failure model. Discard the whole outstanding
            // sequence and schedule fresh state; never skip a dependent delta.
            aborted+=waiting.length+1;waiting=[];resets++;sync=true;
            resumeAt=t+Math.max(pause&&i%36===18?pause:0,2*rtt);
            free=lastArrival=resumeAt;
            needRecovery=true;
            sel.mode='M';sel.age=2;
        }else{
            lastArrival=end;
            waiting.push({id:i,end,delay:end-t});
            maxQueued=Math.max(maxQueued,waiting.length);
            assert.ok(waiting.length<=5);
            sync=mode==='adaptive'&&sel.decide(row,rate);
            if(sync)switches++;
        }
    }
    drain(Infinity);
    assert.equal(delivered.length+aborted,count);
    return {id:scenario.id,mode,count,good,delivered:delivered.length,aborted,bytes,
        lost,resets,recovered,held,switches,maxQueued,pauseCount,p50:quant(delivered,.50),p95:quant(delivered,.95)};
}
const links=[];
for(const s of scenarios)for(const mode of ['Z','M','adaptive'])links.push(link(traces.matched,mode,s,96));
const virtual=scenarios.map(s=>link(traces.matched,'adaptive',s,Math.ceil(8*3600000/slot)));
assert.ok(virtual.every(v=>v.maxQueued<=5&&v.delivered+v.aborted===v.count));
assert.ok(virtual.find(v=>v.id==='outage').recovered>0);
console.log(JSON.stringify({slot,scenarios,replayed,links,virtual}));
