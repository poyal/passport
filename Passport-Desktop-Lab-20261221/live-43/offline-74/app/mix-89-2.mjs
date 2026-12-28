import assert from 'node:assert/strict';
// Reproduce only order and complete-update spacings. No original screen data.
export function mixedCases(d,reverse=false){
  const runs=[];
  let due=1000000;
  const events=[[0,0]];
  for(const [id,paced] of [[10,true],[44,true],[44,false],[10,false],
    [10,false],[44,false],[44,true],[10,true]].map(([id,p])=>[reverse?54-id:id,p])){
    const last=d.rows.find(r=>r.id===id).credit[0];
    const index=d.creditRows.findIndex(a=>a[0]===last);
    let start=d.creditRows[index-6][0];
    while(start&&!d.shapeRows[start][0])start--;
    const begin=events.length,base=d.progressRows[start][1];
    let full=0,part=0;
    for(let i=start;i<last;i++){
      const [f,s,p,q,r]=d.shapeRows[i];
      assert(f+p===1&&!s&&!q&&!r);
      const kind=f?full++%5:5+(part++%9);
      events.push([kind,due+(paced?d.progressRows[i][1]-base:0)]);
    }
    assert(events[begin][0]===0&&events.length-begin===(id===10?21:37));
    runs.push({id,paced,begin,end:events.length});
    due+=1250000;
  }
  return {events,runs};
}

// Same 37 inputs and deadlines in each block. Only the penultimate
// display changes. Interleave both variants and reverse the order in pairs.
export function fixedCases(d,first){
  assert(first===30||first===36);
  const source=mixedCases(d,true),g=source.runs[0];
  assert(g.id===44&&g.paced&&g.end-g.begin===37);
  const block=source.events.slice(g.begin,g.end);
  const events=[[0,0]],runs=[],points=[1];
  for(const previous of [first,66-first,66-first,first,66-first,first,first,66-first]){
    const begin=events.length;
    const due=1000000+runs.length*1250000;
    for(const [k,t] of block)events.push([k,due+t-block[0][1]]);
    const display=[1,2,7,18,previous,37].map(n=>begin+n);
    points.push(...display);
    runs.push({id:44,paced:true,begin,end:events.length,previous,display});
  }
  return {events,runs,points};
}
