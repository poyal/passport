// Isolated, memory-only wrapper for peetinc/noVNC-ARD's MVS decoder.
// The host supplies the pinned decoder tree, no credentials or network handles.
import {readSync, writeSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const W=5120,H=2880,limit=32*1024*1024;
function need(check){if(!check)throw Error('invalid decoder state');}
function input(buf,header=false){
    let pos=0;
    while(pos<buf.length){
        const got=readSync(0,buf,pos,buf.length-pos,null);
        if(header && !got && !pos)return false;
        need(got>0);
        pos+=got;
    }
    return true;
}
function output(buf){
    let offset=0;
    while(offset<buf.length){
        const n=writeSync(1,buf,offset,Math.min(262144,buf.length-offset));
        need(n>0);
        offset+=n;
    }
}
async function run(){
    need(process.permission && ['net','fs.write','child','worker','addons','ffi'].every(p=>!process.permission.has(p)));
    const {default:Decoder}=await import(pathToFileURL(process.argv[2]).href);
    const switching=process.argv[3]==='switch-tiles';
    const Core=(switching||process.argv[3]==='fast-tiles')?(await import('./offline-58/mvs-fast.mjs')).optimized(Decoder):Decoder;
    let decoder=switching?new Decoder():new Core();
    let warning=false,region=null;
    console.warn=()=>{warning=true;};
    const screen={width:W,height:H,blitImage(x,y,w,h,bytes,offset){
        need(region===null&&x>=0&&y>=0&&w>0&&h>0&&x+w<=W&&y+h<=H);
        region={x,y,w,h,data:Buffer.from(bytes.buffer,bytes.byteOffset+offset,w*h*4)};
    }};
    const header=Buffer.alloc(12),reply=Buffer.alloc(16);
    output(Buffer.from('MVS1'));
    while(input(header,true)){
        // Private pipe sentinel; a wire rectangle always has a positive length.
        if(switching&&header[0]<=1&&header.subarray(1).every(v=>v===0)){
            const fast=header[0]===0;
            const next=fast?new Core():new Decoder();
            // Only transfer the original decoder state. Drop optimization-only
            // scratch and tile reuse hints when returning to the base decoder.
            for(const key of Object.keys(decoder)){
                if(!['lastDct','lastSeq','repeat'].includes(key))next[key]=decoder[key];
            }
            decoder=next;
            output(Buffer.from(fast?'MVS2':'MVS0'));
            continue;
        }
        const x=header.readUInt16BE(),y=header.readUInt16BE(2);
        const w=header.readUInt16BE(4),h=header.readUInt16BE(6);
        const n=header.readUInt32BE(8);
        if(process.argv[3]==='sparse63' && n>=0x80000000){
            need(w>0&&h>0&&x+w<=W&&y+h<=H&&n-0x80000000===4*w*h);
            decoder._ensureScreenState(screen);
            const row=Buffer.alloc(4*w);
            for(let j=y;j<y+h;j++){
                input(row);
                for(let i=0;i<row.length;i+=4){
                    const blue=row[i];
                    row[i]=row[i+2];row[i+2]=blue;row[i+3]=255;
                }
                decoder._fb.set(row,4*(j*W+x));
            }
            row.fill(0);
            output(Buffer.from('RGBA'));
            continue;
        }
        need(n>0&&n<=limit&&x+w<=W&&y+h<=H);
        const body=Buffer.allocUnsafe(n);
        input(body);
        const kind=body[0];
        need(kind===2?n===129:(w>0&&h>0&&(kind===0?n>=8:kind===1&&n>=6)));
        const sock={rQwait:()=>false,rQshift32:()=>n,rQshiftBytes:()=>body};
        warning=false;region=null;
        const start=performance.now();
        need(decoder.decodeRect(x,y,w,h,sock,screen,24));
        const micros=Math.round((performance.now()-start)*1000);
        body.fill(0);
        reply.fill(0);
        reply[0]=kind;reply[1]=warning?1:0;
        reply.writeUInt32BE(micros,12);
        if(region&&!warning){
            const r=region;
            need(r.x>=x&&r.x+r.w<=x+w&&r.y>=y&&r.y+r.h<=y+h);
            [r.x,r.y,r.w,r.h].forEach((v,i)=>reply.writeUInt16BE(v,4+i*2));
        }
        output(reply);
        if(warning)break;
        if(region)output(region.data);
        region=null;
    }
}
run().catch(()=>{process.exitCode=1;});
