// Only numeric counter differences from the Windows helper, main and worker.
// A write callback can arrive after the other process has already started.
import assert from 'node:assert/strict';
import {checkpoints} from './checkpoint-89.mjs';
export function collectHandoff(depth=1){
  assert(depth===1||depth===2);
  const sample=checkpoints(),counts={},us={};
  let last=0,samples=0,finished=0,sent=0,before=0,previous=0;
  const capture=(snapshot,final=false)=>{
    const {summary:s,rows}=snapshot;
    assert(s.evicted<=last,'unfinished handoff evicted');
    assert(rows.length<=s.last-last);
    for(const [id,end,writing,flushed,assembled,input,accepted,enter] of rows){
      assert.equal(id,last+1);
      assert([end,writing,flushed,assembled,input,accepted,enter].every(n=>Number.isSafeInteger(n)&&n>0));
      assert(end>=finished&&writing>=end&&flushed>=writing&&assembled>=writing);
      assert(input>=assembled&&input>=previous&&input>=(depth===1?sent:before));
      assert(accepted>=sent&&accepted>=input&&enter>=input);
      const values={report:writing-end,read:assembled-writing,wait:input-assembled,
        toWorker:enter-input,whole:enter-end,helperWrite:flushed-writing,mainWrite:accepted-input};
      assert.equal(values.whole,values.report+values.read+values.wait+values.toWorker);
      for(const [k,v] of Object.entries(values))us[k]=(us[k]??0)+v;
      last=id;finished=flushed;before=sent;sent=accepted;previous=input;
    }
    const delta=sample(s,final);
    for(const [k,v] of Object.entries(delta))counts[k]=(counts[k]??0)+v;
    samples++;
    if(final){
      assert.equal(last,s.last);
      for(const k of Object.keys(counts))assert.equal(counts[k],s.all[k]);
      return {samples,last,counts,us};
    }
  };
  // Read only the consecutive completed prefix. Cross-process diagnostics
  // may be delivered after the data for the next entry.
  return {capture,after:()=>last};
}

// This function runs in the isolated Electron main process via app.evaluate.
export function handoffSnapshot(_,cursors){
  const sessions=[...globalThis.desktopLabWorkers.values()];
  return sessions.map(({child,history},i)=>{
    const summary=history.summary(),rows=[];
    if(cursors[i]?.pid!==child.pid||cursors[i].last<summary.evicted)throw Error('lost trial session or history');
    for(let id=cursors[i].last+1;id<=summary.last;id++){
      const r=history.rows.get(id);
      if(!r||!Number.isSafeInteger(history.offsetUs))break;
      const a=[id,r.endTick,r.writingTick,r.flushedTick,r.assembledTick,r.inputTick,r.sentTick,r.enterUs-history.offsetUs];
      if(!a.every(Number.isSafeInteger))break;
      rows.push(a);
    }
    return {summary,rows};
  });
}
