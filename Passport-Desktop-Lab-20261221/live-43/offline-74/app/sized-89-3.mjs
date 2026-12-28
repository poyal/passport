import assert from 'node:assert/strict';

// These are synthetic full-screen patterns. Match the two final group totals
// and the helper's count of bytes in payloads > 256 KiB. The split for marker
// 10 is not known. Reusing 271797 lets both sequences share a five-item cycle.
export function targetBytes(d){
  const get=id=>d.rows.find(r=>r.id===id);
  const ten=get(10),fortyFour=get(44);
  assert([ten,fortyFour].every(r=>r.batch.count===2&&r.stages.submit.rawUs===0));
  const a=ten.pressure.mvsBytes,b=fortyFour.pressure.mvsBytes,c=fortyFour.pressure.savedBytes;
  assert.equal(a,ten.pressure.savedBytes);
  const result=[c,b-c,Math.floor(a/2),Math.ceil(a/2),a-c];
  assert(result.every(x=>x>0&&x<1048576));
  assert(c>262144&&a-c>262144&&b-c<=262144);
  return result;
}
export function sizedFull({make,pack,rng},w,h,n,seed){
  const tiles=w*h/64;
  assert(Number.isSafeInteger(tiles)&&tiles>0);
  const repeat=make('repeat',w,h);
  const head=repeat.subarray(0,repeat.readUIntBE(3,3));
  // Each tile uses one repeat bit. A fresh tile needs another 15 bits
  // plus three bits for every nonzero AC value.
  const symbols=Math.floor(((n-head.length)*8-8-tiles)/3);
  const fresh=Math.floor(symbols/6);
  assert(fresh>5&&fresh<tiles);
  let ac=symbols-5*fresh;
  const units=['010','011'],rnd=rng(seed),parts=[];
  let emitted=0;
  for(let k=0;k<tiles;k++){
    if(k*fresh<emitted*tiles){parts.push('1');continue;}
    const sign=emitted%2;
    let block='000'+units[sign]+units[sign]+units[sign];
    const count=Math.min(ac,emitted+1===fresh?ac:2*sign);
    assert(count<15);
    for(let i=0;i<count;i++)block+=units[rnd()&1];
    ac-=count;
    parts.push(block+'0010');emitted++;
  }
  assert.equal(emitted,fresh);assert.equal(ac,0);
  const result=Buffer.concat([head,pack(parts.join('')+'01101101')]);
  assert.equal(result.length,n);
  return result;
}
