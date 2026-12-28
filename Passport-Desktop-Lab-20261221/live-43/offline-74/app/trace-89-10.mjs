import assert from 'node:assert/strict';
import {sizedFull} from './sized-89-3.mjs';

// Recreate only size, class and completion spacing. No live frame data.
// Each 40-input tail is followed by silence and one changed display pixel.
export function traces(d,burst=false){
  const runs=[],events=[[0,0]],sizes=[268460];
  for(const r of d.rows.filter(r=>r.id%16>=10)){
    const stop=r.credit[0],first=stop-40,begin=events.length;
    assert(first>0&&stop<=d.history.last);
    const due=1000000+runs.length*1750000,start=d.progressRows[first][1];
    let removed=0;
    for(let i=first;i<stop;i++){
      const [full,small,part,quant,raw]=d.shapeRows[i];
      const bytes=d.inputSizes[i]-28;
      assert(full+part===1&&!quant&&!raw&&small<=full);
      assert(Number.isInteger(bytes)&&bytes>=80&&bytes<=300000);
      // The helper's completion timestamps already include waits for
      // preceding writes. Also exercise a stress case without those gaps.
      // This does not reconstruct the unavailable Mac transmission clock.
      if(burst&&i>first){
        const [report,flush]=d.handoffRows[i-1];
        const row=d.progressRows[i-1];
        assert(row[1]+report+flush===row[2]&&row[2]<=d.progressRows[i][1]);
        removed+=flush;
      }
      const offset=d.progressRows[i][1]-start-removed;
      assert(Number.isInteger(offset)&&offset>=0&&offset<800000);
      events.push([part?5:small?1:0,due+offset]);
      sizes.push(bytes);
    }
    const end=events.length;
    events.push([14,due+1250000]);sizes.push(0);
    runs.push({id:r.id,begin,end,idle:events.length,tiny:false});
  }
  assert.equal(runs.length,12);
  assert.equal(events.length,493);
  assert(sizes.reduce((a,b)=>a+b,0)<=38000000);
  return {runs,events,sizes};
}

// Synthetic dimensions are multiples of a tile. Choose enough tiles for
// the target byte count, including the final 24-bit marker for refinements.
export function materialize(patterns,plan){
  const sizes=[],dimensions=[];
  for(const [i,[k]] of plan.events.entries()){
    const n=plan.sizes[i];
    if(k===14){sizes.push(Buffer.alloc(0));dimensions.push([0,0]);continue;}
    const full=k<5;
    const cols=k===1?16:n<3000?64:640;
    const rows=Math.min(360,Math.max(1,Math.floor((full?4*n:2.77*(n-6))/cols)));
    const w=cols*8,h=rows*8;
    assert((k!==1||w*h<512*512)&&(!i?w===5120&&h===2880:true));
    dimensions.push([w,h]);
    if(full)sizes.push(sizedFull(patterns,w,h,n,89531+i));
    else{
      // One refinement consumes exactly eight bits more than a skip.
      const tiles=cols*rows,take=n-6-tiles/4;
      assert(Number.isInteger(take)&&take>0&&take<=tiles);
      const bits=[];
      let count=0;
      for(let j=0;j<tiles;j++){
        if(j*take<count*tiles)bits.push('00');
        else{bits.push('0100000000');count++;}
      }
      assert.equal(count,take);
      sizes.push(Buffer.concat([Buffer.from([1,0,0]),patterns.pack(bits.join('')+'011011010111011001110011')]));
    }
    assert.equal(sizes[i].length,n);
  }
  return {images:sizes,dimensions};
}
