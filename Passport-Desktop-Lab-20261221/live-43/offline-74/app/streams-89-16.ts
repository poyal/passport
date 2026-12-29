import type {Readable,Writable} from "node:stream";

const tick=()=>Number(process.hrtime.bigint()/1000n);
function check(value:unknown):asserts value {
  if(!value)throw Error("Unexpected desktop stream");
}

// One reader with at most one pending read. The stream pauses when downstream
// writes block. No concatenation of an ever-growing sequence of chunks.
type ReadStats={first:number,wait:number,copy:number,chunks:number};
export function reader(source:Readable){
  const it=source[Symbol.asyncIterator]();
  let chunk=Buffer.alloc(0) as Buffer;
  return async function read(size:number,stats?:ReadStats,tail?:Buffer[]):Promise<Buffer>{
    check(Number.isInteger(size)&&size>=0&&size<=62*1024**2);
    if(stats&&chunk.length&&!stats.first)stats.first=tick();
    // Optional scatter/gather experiment. Keep a contiguous count word and
    // at most 16 views. Fall back for a split header or a fragmented tail.
    if(tail&&chunk.length>=4&&chunk.length<size){
      const first=chunk;
      let left=size-first.length;
      chunk=Buffer.alloc(0);
      while(left){
        if(tail.length===14){
          tail.push(await read(left));break;
        }
        const next=await it.next();
        check(!next.done&&Buffer.isBuffer(next.value)&&next.value.length>0);
        const used=Math.min(left,next.value.length);
        tail.push(next.value.subarray(0,used));
        chunk=next.value.subarray(used);
        left-=used;
      }
      return first;
    }
    if(chunk.length>=size){
      const part=chunk.subarray(0,size);
      chunk=chunk.subarray(size);
      return part;
    }
    let clock=stats?tick():0;
    const b=Buffer.allocUnsafeSlow(size);
    let n=chunk.copy(b);
    if(stats)stats.copy+=tick()-clock;
    while(n<size){
      if(stats)clock=tick();
      const next=await it.next();
      if(stats){
        const end=tick();
        if(!stats.first)stats.first=end;
        stats.wait+=end-clock;stats.chunks++;clock=end;
      }
      check(!next.done&&Buffer.isBuffer(next.value));
      chunk=next.value;
      const used=chunk.copy(b,n);
      n+=used;
      chunk=chunk.subarray(used);
      if(stats)stats.copy+=tick()-clock;
    }
    return b;
  };
}
export function send(dest:Writable,b:Buffer,tail?:Buffer[]){
  return new Promise<void>((resolve,reject)=>{
    if(!tail?.length){dest.write(b,e=>e?reject(e):resolve());return;}
    // All views are queued in the same turn, before a credit can be sent.
    // Never modify or recycle their backing storage during the write.
    const checkPart=(e?:Error|null)=>{if(e)reject(e);};
    dest.cork();
    try{
      dest.write(b,checkPart);
      for(let i=0;i<tail.length-1;++i)dest.write(tail[i],checkPart);
      dest.write(tail[tail.length-1],e=>e?reject(e):resolve());
    }finally{dest.uncork();}
  });
}
