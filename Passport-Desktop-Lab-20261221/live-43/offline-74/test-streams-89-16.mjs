// Exercise the actual TypeScript framing functions, without an app or device.
import {reader,send} from './app/streams-89-16.ts';
import assert from 'node:assert/strict';
import {Readable,Writable} from 'node:stream';

const size=113;
const head=Buffer.from([size,0,0,0]),credit=Buffer.from([1,0,0,128]);
const packet=Buffer.from(Array.from({length:size},(_,i)=>i));
const record=Buffer.concat([head,packet,head,packet]);
let checks=0,peak=0,split=0;
async function test(chunks){
  const read=reader(Readable.from(chunks));
  const output=[];
  const dest=new Writable({
    highWaterMark:1,
    write(b,encoding,done){output.push(b);done();},
    writev(parts,done){output.push(...parts.map(p=>p.chunk));queueMicrotask(done);}
  });
  for(let i=0;i<2;++i){
    const length=(await read(4)).readUInt32LE();
    assert.equal(length,size);
    const tail=[],first=await read(length,undefined,tail);
    assert(first.length>=4&&tail.length<=15);
    peak=Math.max(peak,tail.length+1);
    if(tail.length)split++;
    assert.deepEqual(Buffer.concat([first,...tail]),packet);
    // Even an immediate credit must follow the complete message.
    await Promise.all([send(dest,first,tail),send(dest,credit)]);
    checks++;
  }
  dest.end();
  assert.deepEqual(Buffer.concat(output),Buffer.concat([packet,credit,packet,credit]));
}
for(let i=1;i<record.length;i++)await test([record.subarray(0,i),record.subarray(i)]);
for(let step=1;step<=32;step++){
  const chunks=[];
  for(let i=0;i<record.length;i+=step)chunks.push(record.subarray(i,i+step));
  await test(chunks);
}
assert.equal(peak,16);
assert(split>0);
for(let i=0;i<size;i++){
  const read=reader(Readable.from([Buffer.concat([head,packet.subarray(0,i)])]));
  await read(4);
  await assert.rejects(read(size,undefined,[]),/Unexpected desktop stream/);
}
const broken=new Writable({writev(chunks,cb){cb(Error("closed"));}});
broken.on("error",()=>{});
await assert.rejects(send(broken,packet,[packet]),/closed/);
assert.equal(broken.writableCorked,0);
console.log({checks,peak,split,truncated:size,writeFailures:1});
