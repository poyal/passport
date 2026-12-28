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
