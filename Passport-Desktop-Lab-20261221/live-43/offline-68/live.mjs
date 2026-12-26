import {collect,analyze} from '../offline-62/compare.mjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const native=process.argv[3]==='--paced'?'paced':true;
const read=name=>JSON.parse(readFileSync(new URL((native==='paced'?'paced-':'')+name,import.meta.url),'utf8'));
const mode=process.argv[2];
assert(['--check','--collect','--result'].includes(mode));
const input=mode==='--collect'?collect(readFileSync(0,'utf8'),native):read('observations.json');
const report=analyze(input,native);
assert.equal(input.session.mismatchRaw,0);
assert.equal(input.session.mismatchBitmap,0);
assert.equal(input.session.inputs,0);
if(mode==='--collect'){
    const {session,rounds,rows}=input;
    console.log('{"session":'+JSON.stringify(session)+',\n"rounds":[\n'+rounds.map(r=>JSON.stringify(r)).join(',\n')+
        '\n],\n"rows":[\n'+rows.map(r=>JSON.stringify(r)).join(',\n')+'\n]}');
}else if(mode==='--result'){
    console.log(JSON.stringify(report,null,2));
}else{
    assert.deepEqual(report,read('results.json'));
    for(const mutate of [d=>d.rows.pop(),d=>d.rounds[0].native=0,d=>d.rounds[1].fastTiles=1,d=>d.session.inputs++,
        d=>d.rounds[2].buffered=0,d=>d.rows[4].id++,d=>d.rounds[3].shown--]){
        const copy=structuredClone(input);
        mutate(copy);
        assert.throws(()=>analyze(copy,native));
    }
    console.log(JSON.stringify({displayed:report.all.drawn,timely:report.all.onTime,median:report.sustained.p50Ms,
        p95:report.sustained.p95Ms,negatives:7}));
}
