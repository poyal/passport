// Loopback only. RFB framebuffer updates, not pre-drawn canvas images.
import {createServer} from 'node:net';
import {once} from 'node:events';
import {createDeflate,constants} from 'node:zlib';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

const hex=s=>Buffer.from(s,'hex');
const version=Buffer.from('RFB 003.008\n');
const format=hex('2018000100ff00ff00ff100800000000');
const id=Buffer.from('PassportLab');
const base=hex('000f1900000958368001ca56d0');
const refine=hex('010e1340a9436bb398');
const restore=hex('010e13405286d76730');
function u32(n){
  const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;
}
function rect(x,y,w,h,encoding,body){
  const header=Buffer.alloc(12);
  [x,y,w,h].forEach((n,i)=>header.writeUInt16BE(n,2*i));
  header.writeUInt32BE(encoding,8);
  return Buffer.concat(encoding?[header,u32(body.length),body]:[header,body]);
}
export async function startFixture({wide=false,load=null,step=null}={}){
  assert(!step||wide&&!load);
  const w=wide?5120:321,h=wide?2880:181,edge=wide?2:1;
  const sockets=new Set();
  const stats={started:0,ended:0,raw:0,zlib:0,mvs:0,fragmented:0,errors:0};
  const server=createServer(socket=>{
    stats.started++;
    const channel=stats.started;
    sockets.add(socket);
    socket.setNoDelay(true);
    const deflate=createDeflate();
    socket.on('close',()=>{
      sockets.delete(socket);
      stats.ended++;
      deflate.destroy();
    });
    socket.on('error',()=>socket.destroy());
    let blocks=[];
    deflate.on('data',chunk=>blocks.push(chunk));
    deflate.on('error',()=>socket.destroy());
    function pack(body){
      return new Promise(ok=>{
        deflate.write(body);
        deflate.flush(constants.Z_SYNC_FLUSH,()=>{
          ok(Buffer.concat(blocks));blocks=[];
        });
      });
    }
    async function run(){
      const it=socket[Symbol.asyncIterator]();
      let buf=Buffer.alloc(0);
      async function expect(bytes){
        while(buf.length<bytes.length){
          const n=await it.next();
          if(n.done)throw Error('closed');
          buf=Buffer.concat([buf,n.value]);
        }
        assert(buf.subarray(0,bytes.length).equals(bytes),'client RFB contract');
        buf=buf.subarray(bytes.length);
      }
      socket.write(version);
      await expect(version);
      socket.write(hex('0101'));
      await expect(hex('01'));
      socket.write(u32(0));
      await expect(hex('01'));
      const wh=Buffer.alloc(4);wh.writeUInt16BE(w,0);wh.writeUInt16BE(h,2);
      socket.write(Buffer.concat([wh,format,u32(id.length),id]));
      await expect(Buffer.concat([u32(0),format]));
      await expect(hex('02000003000003f30000000600000000'));
      const req=Buffer.concat([hex('030000000000'),wh]);
      for(let i=1;!socket.destroyed;i++){
        await expect(req);req[1]=1;
        if(step){
          const parts=await step(channel,i,rect);
          if(socket.destroyed||!parts)return;
          assert(parts.length>0&&parts.length<=16);
          socket.write(Buffer.concat([Buffer.from([0,0,0,parts.length]),...parts]));
          continue;
        }
        if(load&&i>load.count+1){
          // The last subscription should stay idle, without another request.
          await once(socket,'close');
          return;
        }
        const frames=[];
        if(i===1){
          const screen=Buffer.alloc(w*h*4,Buffer.from([30,57,83,0]));
          frames.push(rect(0,0,w,h,6,await pack(screen)));
          stats.zlib++;
        }
        const marker=Buffer.alloc(edge*edge*4,Buffer.from([91+(load?.restore?channel:0),i>>>8&255,i&255,0]));
        if(load?.restore&&i>1&&(i-1)%50===0){
          frames.push(rect(0,0,960,640,0,load.restore));stats.raw++;
        }else{
          if(load?.restore&&i>1){
            const shift=(i-2)%50>=25?96:0;
            frames.push(rect(shift,0,864,640,1011,load.packets[(i+channel)%3]));
          }else if(load&&i>1)frames.push(rect(0,0,w,h,1011,load.packets[(i-2)%3]));
          else frames.push(rect(0,0,16,8,1011,i===1?base:i%2?restore:refine));
          stats.mvs++;
        }
        if(i%2){frames.push(rect(w-edge,h-edge,edge,edge,0,marker));stats.raw++;}
        else {frames.push(rect(w-edge,h-edge,edge,edge,6,await pack(marker)));stats.zlib++;}
        const packet=Buffer.concat([Buffer.from([0,0,0,frames.length]),...frames]);
        if(load&&i>1){
          if(i===2&&!load.restore)load.start=Date.now()+300;
          const due=load.start+(i-2)*1000/load.hz;
          if(due>Date.now())await delay(Math.ceil(due-Date.now()));
          load.due[i]=due;
          if(load.restore)load.sent[channel][i]=Date.now();
          else load.sent[i]=Date.now();
          socket.write(packet);
          if(load.restore&&(i-1)%50===0&&i<=load.count)await load.pause(channel,i);
          continue;
        }
        if(i===1||i%7===0){
          stats.fragmented++;
          socket.write(packet.subarray(0,3));
          await delay(2);
          socket.write(packet.subarray(3,17));
          await delay(2);
          socket.write(packet.subarray(17));
        }else socket.write(packet);
        await delay(26);
      }
    }
    run().catch(error=>{
      if(error.code==='ERR_ASSERTION')stats.errors++;
      socket.destroy();
    });
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {stats,port:server.address().port,async close(){
    for(const sock of sockets)sock.destroy();
    await new Promise(done=>server.close(done));
  }};
}
