// Supply only the class, body length, and comparison points to the offline decoder.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {isAbsolute,basename} from 'node:path';
import {pressure} from './pressure-89-10.mjs';
import {sum} from '../offline-61/replay.mjs';

const read=async name=>JSON.parse(await readFile(new URL('./'+name+'.json',import.meta.url)));
export const runs=[];
for(let run=1;run<=4;run++){
  const d=await read('live-89-9-'+run);
  const measured=pressure(d).markers;
  const ids=new Set(measured.map(r=>r.current.id));
  const first=measured[0].current.id-75,stop=measured.at(-1).current.id;
  assert(first>=0&&ids.size===12&&measured.every(m=>m.current.id-m.depth>=first));
  let spent=0;
  const rows=d.shapeRows.slice(first,stop).map(([full,small,partial,q,raw,,us],i)=>{
    const j=i+first,n=d.inputSizes[j]-28;
    assert(full+partial===1&&small<=full&&!q&&!raw&&Number.isInteger(n)&&n>=25&&n<=300000);
    if(i)spent+=d.handoffRows[j-1][1];
    const at=d.progressRows[j][1]-d.progressRows[first][1];
    assert(at>=spent);
    return {kind:partial?2:small?1:0,n,mark:Number(ids.has(j+1)),at,burst:at-spent,us};
  });
  runs.push({run,rows,measured});
}
assert.equal(sum(runs.map(g=>g.rows.length)),8728);
export function execute(exe,check){
  assert(isAbsolute(exe)&&basename(exe)==='continuous-89-11.exe');
  const input=runs.flatMap(g=>[g.rows.length,...g.rows.map(r=>[r.kind,r.n,r.mark].join(' '))]).join('\n')+'\n';
  const r=spawnSync(exe,check?['--check']:[],{input,encoding:'utf8',windowsHide:true,timeout:300000});
  if(r.error)throw r.error;
  assert.equal(r.status,0,r.stderr);
  const lines=r.stdout.trim().split(/\r?\n/),ends=r.stderr.trim().split(/\r?\n/);
  let i=0;
  const records=runs.map(({run,rows})=>{
    assert.equal(ends[run-1],'completed '+run+' '+rows.length+' 12');
    return rows.map(({kind,n},j)=>{
      const fields=lines[i++].split(' ').map(Number);
      assert.equal(fields.length,5);
      const [id,k,size,area,ns]=fields;
      assert.deepEqual([id,k,size],[run,j+1,n]);
      assert(Number.isInteger(area)&&area>0&&area<=5120*2880&&area%64===0);
      if(kind!==2)assert.equal(area<512*512,kind===1);
      assert(Number.isSafeInteger(ns)&&(check?ns===0:ns>0));
      return check?area:ns;
    });
  });
  assert.equal(lines.length,i);assert.equal(ends.length,4);
  return records;
}
if(import.meta.main){
  const [exe,mode]=process.argv.slice(2);
  assert.equal(process.argv.length,4);assert(['--check','--time'].includes(mode));
  console.log(JSON.stringify(execute(exe,mode==='--check')));
}
