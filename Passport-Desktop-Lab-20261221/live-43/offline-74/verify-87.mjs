// Read-only replay of synthetic timings. No network or executable required.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {quant} from './app/bursts-stats.mjs';
const d=JSON.parse(await readFile(new URL('./synthetic-87.json',import.meta.url),'utf8'));
function check(d){
  assert.deepEqual(d.prefix,[131072,8466]);
  assert.deepEqual(d.detector,[10,262194,131072]);
  assert.deepEqual(d.draw,[72,71,2]);
  assert.deepEqual(d.pixels,[65,958464000]);
  for(const [stage,s] of d.sweeps.entries()){
    assert.deepEqual(Object.keys(s),['motion','region-band','reference']);
    for(const [name,group] of Object.entries(s)){
      const n=[13,6,5][stage],frames=name==='region-band'?75:[18,30,42][stage];
      assert.equal(group.length,2*n);
      const keys=new Set();
      for(let i=0;i<n;i++){
        const a=group[i],b=group.at(-1-i);
        assert.equal(a[0],0);assert.equal(b[0],1);
        assert.deepEqual(a.slice(1,4),b.slice(1,4));
        assert(a[1]>=1&&a[1]<=6&&[64,128,256,512].includes(a[2]));
        assert([0,1,2,3].includes(a[3]));
        keys.add(a.slice(1,4).join('/'));
        for(const r of [a,b]){
          assert.equal(r.length,frames+4);
          assert(r.slice(4).every(v=>Number.isSafeInteger(v)&&v>0));
        }
      }
      assert.equal(keys.size,n);
      assert(keys.has('4/512/0'));
      if(stage===2)assert(keys.has('3/512/3'));
    }
  }
  assert.equal(d.sweeps.length,3);
  assert.equal(d.tabs.length,12);
  for(const [i,row] of d.tabs.entries()){
    const {due,sent,commits,merged,totals:t}=row;
    assert.equal(row.hz,i<4?10:30);
    assert.equal(row.tuned,[false,true,true,false][i%4]!== (i>=8));
    assert.equal(row.updates,90);assert.equal(commits+merged,90);
    assert.equal(due.length,commits);assert.equal(sent.length,commits);
    assert.equal(row.pixelChecks,commits+1);assert.equal(row.extraCommits,0);
    assert(row.stages&&t.mvsUs>0&&t.rawUs>0);
    assert.equal(t.submitted,91);assert.equal(t.serials,91);assert.equal(t.presented,commits+1);
    assert.equal(t.missing+t.incomplete+t.incompletePresent,0);
    for(const [series,stats] of [[due,row.fromScheduled],[sent,row.fromSocketWrite]]){
      assert(series.every(v=>Number.isFinite(v)&&v>=0));
      const s=series.toSorted((a,b)=>a-b);
      const at=p=>Number(s[Math.ceil(p*s.length)-1].toFixed(1));
      assert.deepEqual(stats,{p50Ms:at(.5),p95Ms:at(.95),maxMs:at(1)});
    }
    assert.equal(row.lastMs,Number(due.at(-1).toFixed(1)));
  }
}
check(d);
for(const f of [a=>a.sweeps[0].motion[0].pop(),a=>a.sweeps[1].reference[0][1]++,
  a=>a.tabs[1].tuned=false,a=>a.tabs[3].totals.missing++,a=>a.tabs[5].due.pop()]){
  let c=structuredClone(d);f(c);assert.throws(()=>check(c));
}
for(const [kind,rows] of Object.entries(d.sweeps.at(-1))){
  for(const [threads,layout] of [[4,0],[4,2],[4,3],[3,3],[2,3]]){
    const us=rows.filter(r=>r[1]===threads&&r[3]===layout).flatMap(r=>r.slice(4));
    const s=us.toSorted((a,b)=>a-b);
    console.log(kind,threads,layout,'samples',us.length,'median/P95 ms',
      (s[s.length/2-1]+s[s.length/2])/2000,s[Math.ceil(.95*s.length)-1]/1000);
  }
}
for(const hz of [10,30])for(const tuned of [false,true]){
  const runs=d.tabs.filter(r=>r.hz===hz&&r.tuned===tuned);
  const due=runs.flatMap(r=>r.due),sent=runs.flatMap(r=>r.sent);
  console.log('summary='+JSON.stringify({hz,tuned,planned:90*runs.length,shown:due.length,
    within150:due.filter(v=>v<=150).length,due:quant(due),sent:quant(sent),
    last:quant(runs.map(r=>r.lastMs)),sender:quant(due.map((v,i)=>v-sent[i])),
    mvsMs:quant(runs.map(r=>r.totals.mvsUs/90000))}));
}
