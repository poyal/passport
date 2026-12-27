import assert from 'node:assert/strict';
import {batchWindow} from './observe.mjs';
export const speeds=[10,15,30,50];
export const units=48;
export const extra=j=>j===9||j===28?38:4;
export const total=1+speeds.length*Array.from({length:units},(_,j)=>1+extra(j)).reduce((a,b)=>a+b);
const round=v=>Math.round(v*10)/10;
export function quant(xs){
  assert(xs.length&&xs.every(Number.isFinite));
  const a=xs.toSorted((x,y)=>x-y);
  return [round((a[(a.length-1)>>1]+a[a.length>>1])/2),round(a[Math.ceil(a.length*.95)-1]),round(a.at(-1))];
}
export function analyze({timeline:t,samples},rates=speeds,collect=null){
  const limit=1+rates.length*(total-1)/speeds.length;
  assert.equal(Object.keys(t).length,limit);
  assert.equal(samples[0][0],1);assert.equal(samples.at(-1)[0],limit);
  let prev=0;
  for(const [id,at,match,posted,received] of samples){
    assert(match&&id>prev&&at>=received-2&&received>=posted-2,'pixel, order or renderer time '+id);
    assert.equal(t[id].prior,prev);
    assert(batchWindow(t,id));
    prev=id;
  }
  for(let n=1;n<=limit;n++)for(const k of ['due','begin','received','input','start','done'])
    assert(Number.isFinite(t[n][k]),'missing '+n+' '+k);
  let next=2;
  return rates.map(hz=>{
    const groups=[],start=next;
    for(let j=0;j<units;j++){
      const first=next,last=next+extra(j);
      next=last+1;
      const changes=samples.filter(([id])=>id>=first&&id<=last);
      const a=t[first];
      for(let k=first;k<=last;k++)assert.equal(t[k].due,a.due);
      assert.equal(a.due-t[start].due,Math.round(j*1000/hz));
      const row={j,first,last,shows:changes.length,late:a.begin-a.due,
        read:a.received-a.begin,inbound:a.input-a.received,worker:a.start-a.input,
        decode:a.done-a.start,through:a.done-a.due};
      if(changes.length){
        const [id,at,,posted,received]=changes[0],b=t[id],batch=batchWindow(t,id);
        Object.assign(row,{id,elapsed:at-a.due,after:b.packed-a.done,packed:b.output-b.packed,
          paint:at-b.output,ipc:received-posted,draw:at-received,merged:batch.count-1,
          span:batch.beginSpan,work:batch.decodeWork,head:at-t[id-batch.count+1].due,
          tail:at-t[id].begin,firstDelay:t[id].begin-a.begin});
      }
      groups.push(row);
    }
    const ok=groups.filter(g=>g.shows),end=groups.at(-1);
    assert(end.shows,'missing stop');
    const last=samples.find(([id])=>id===end.last);assert(last,'missing final serial');
    if(collect)collect(hz,groups,last[1]-t[end.last].due);
    const all=['late','read','inbound','worker','decode','through'];
    const shown=['elapsed','after','packed','paint','ipc','draw','merged','span','work','head','tail','firstDelay'];
    const stats=Object.fromEntries([...all,...shown].map(k=>[k,quant((all.includes(k)?groups:ok).map(g=>g[k]))]));
    return {hz,visible:ok.length,within:ok.filter(g=>g.elapsed<=150).length,
      commits:groups.reduce((a,g)=>a+g.shows,0),last:last[1]-t[end.last].due,...stats};
  });
}
