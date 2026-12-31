// Opt-in, writes one bounded synthetic 4 GiB file in each isolated home.
// Validate offsets beyond 2^31 and the exact upper bound in both directions.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {lstat,statfs,readFile} from 'node:fs/promises';
import {scenario,root,MiB,makeFile,inspectFile} from './test-fixture-93.mjs';

const volume=await statfs(root,{bigint:true});
const length=4*1024*MiB;
assert(volume.bavail*volume.bsize>=BigInt(5*length),'Allow 20 GiB of free space for the isolated edge test');
const split=256*1024;
await scenario('fourGiB',async a=>{
  const start=performance.now(),leaf='한글 4GiB.bin';
  const file=join(a.source,leaf);
  console.log('largeGenerating='+length);
  const original=await makeFile(file,length);
  const prepared=performance.now();
  const readings=[],steps={sent:0,received:0};
  let phase='sent';
  const sample=()=>{
    const {rss,heapUsed,external,arrayBuffers}=process.memoryUsage();
    readings.push([rss,heapUsed,external,arrayBuffers]);
  };
  sample();
  const timer=setInterval(sample,1000);
  try{
    a.local={kind:'files',paths:[file]};
    a.onSend=async(value,h,c,cut)=>{
      if(!h.block)return;
      const n=c.put+c.offset;
      if(n>=steps.sent+512*MiB){
        steps.sent=n;console.log('largeSent='+n);sample();
      }
      if(c.index===1&&n===2304*MiB+split)return cut(value.subarray(0,1341));
      if(c.index===2&&n===3584*MiB+split)return cut(value.subarray(0,116384));
    };
    await a.go('paste','filesPasted');
    const sent=performance.now();
    const saved=join(a.dest,leaf);
    assert.equal((await lstat(saved)).size,length);
    assert.equal(await inspectFile(saved),original);
    phase='received';
    a.mock.paths=JSON.parse(await readFile(join(a.dir,'copied'),'ascii'));
    a.onRead=async(b,c,cut)=>{
      const n=c.request.offset+c.get;
      if(n>=steps.received+512*MiB){
        steps.received=n;console.log('largeReceived='+n);sample();
      }
      if(c.index===4&&n===2048*MiB+split)return cut();
      if(c.index===5&&n===3840*MiB+split)return cut();
    };
    const ready=performance.now();
    await a.go('copy','filesCopied');
    const received=performance.now();
    const returned=join(a.out,leaf);
    assert.equal((await lstat(returned)).size,length);
    assert.equal(await inspectFile(returned),original);
    assert.equal(a.picks.length,1);assert.equal(a.confirms,1);
    assert.equal(a.keys.length,5);
    assert.equal(a.writes,1);
    assert.equal(a.channels.length,6);
    const offsets=a.channels.map(c=>c.offset??c.request.offset);
    assert.deepEqual(offsets,[0,2304*MiB,3584*MiB,0,2048*MiB,3840*MiB]);
    assert.deepEqual(steps,{sent:length,received:length});
    const retries=a.reports.filter(r=>r.status==='resuming').map(r=>r.amount);
    assert.deepEqual(retries,[1,2,1,2]);
    const peak=readings[0].map((_,i)=>Math.max(...readings.map(r=>r[i])));
    assert(peak[3]<512*MiB,'unbounded array buffer usage');
    console.log('largeReport='+JSON.stringify({length,offsets,retries,keys:a.keys.length,picks:a.picks.length,
      peers:a.channels.length,hashes:3,ms:[prepared-start,sent-prepared,received-ready].map(Math.round),
      peak,samples:readings.length}));
  }finally{
    clearInterval(timer);
    console.log('largeEnded='+phase);
  }
})
