// Only generated image data crosses stdout. No actual display or remote host.
import {Base,canvas,pack,make,rng,kinds} from '../offline-63/fixtures.mjs';
import {writeSync} from 'node:fs';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const random=rng(64123),u=(v,n)=>v.toString(2).padStart(n,'0'),m=u(109,8);
function send(bytes){
    for(let i=0;i<bytes.length;){
        const n=writeSync(1,bytes,i,Math.min(bytes.length-i,65536));
        assert(n>0);i+=n;
    }
}
function header(...fields){
    const b=Buffer.alloc(4*fields.length);
    fields.forEach((n,i)=>b.writeUInt32LE(n>>>0,i*4));send(b);
}
function full(types,data='',threshold=15){
    const h=pack('0'+types.map(t=>u(t,3)+'0').join('')+m);
    return Buffer.concat([Buffer.from([0,threshold,25,0,0,6+h.length]),h,pack(data+m)]);
}
const part=s=>Buffer.concat([Buffer.from([1,14,19]),pack(s+u(0x6d7673,24))]);
const quant=()=>Buffer.from([2,...Array.from({length:128},()=>1+random()%255)]);
const base='0000000111001010100010';
const bitColor=u(117,8)+u(41,6)+u(27,6);
function scenario(w,h){
    header(w,h);
    const v=canvas(Base,w,h),d=v.decoder,view=Buffer.alloc(Math.ceil(w/2)*Math.ceil(h/2)*4);
    let iter=0;
    function check(data,rw=16,rh=8,x=0,y=0,force=false){
        const {region}=v.draw(data,rw,rh,x,y);
        const [a,b,c,e]=region??[0,0,0,0];
        const left=a>>1,top=b>>1,right=(a+c+1)>>1,bottom=(b+e+1)>>1;
        for(let j=top;j<bottom;j++)for(let i=left;i<right;i++){
            const off=(j*Math.ceil(w/2)+i)*4;
            for(let k=0;k<3;k++){
                let total=2;
                for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
                    total+=d._fb[4*(Math.min(2*j+dy,h-1)*w+Math.min(2*i+dx,w-1))+2-k];
                }
                view[off+k]=total>>2;
            }
            view[off+3]=255;
        }
        const saved=force||++iter%13===0;
        header(data.length,x,y,rw,rh,a,b,c,e,Number(saved));send(data);
        send(d._fb);send(view);
        if(saved){
            header(d._cacheWriteIdx,d._cacheLastIdx,d._cacheCount);
            const buf=Buffer.alloc(d._screenTilesTotal*81);
            for(let i=0;i<d._screenTilesTotal;i++){
                const p=i*81;
                buf.set(d._tileDescYCoeffs.subarray(i*64,i*64+64),p);
                buf.writeUInt32LE(d._tileDescFrameSeq[i],p+64);
                buf.writeInt32LE(d._tileDescRefIndex[i],p+68);
                buf.writeInt16LE(d._tileDescMatchX[i],p+72);buf.writeInt16LE(d._tileDescMatchY[i],p+74);
                buf.set([d._tileDescThreshold[i],d._tileDescCbDC[i],d._tileDescCrDC[i],d._tileDescCbValid[i],d._tileDescCrValid[i]],p+76);
            }
            send(buf);send(d._cache.subarray(0,99*Math.min(65000,d._cacheCount+1)));
        }
    }
    if(w>500){
        check(make('repeat',w,h),w,h);
        for(let i=0;i<23;i++)check(make('partial',w,h,91+i),w,h,0,0,i===22);
        check(full([6,7],u(1,16)),16,8,0,0,true);
    }else{
        check(full([5,5],base+'1'));
        check(Buffer.from('010e1340a9436bb398','hex'));
        check(Buffer.from('010e13405286d76730','hex'));
        check(full([6,7],u(1,16)));
        check(part('110'+u(1,16)+'111'));
        check(quant(),0,0);
        check(full([6,7],u(1,16)),16,8,0,0,true);
        check(full([4,4,4,4],'00'+bitColor+'01'+'10'+bitColor+bitColor+u(0,8)+'01011010'.repeat(8)+'11'+u(255,8)),32,8);
        check(full([0,1,2,2]),16,16);
        check(part('00101010'),16,16);
        check(full([5,0,5],base+'1'),24,8);
        check(full([5,5],base+'1',7));
        check(part('01'+'000001'+'001'+'0'+'0011010'+'0'+'0001010'+'00'));
        check(full([5,5],base+'1',15));
        check(part('01'+'000001'+'1'+'0'+'1010'+'0'+'1010'+'00'));
        check(part('0000'));
        // Exercise every K.5 code with both signs, using the reference's
        // code lengths, not the native decoder's table construction.
        const table=readFileSync(new URL('mvs-huffman.js',pathToFileURL(process.argv[2])),'utf8');
        const entries=field=>table.split('AC_LUMINANCE_'+field+' = new Uint8Array([')[1]
            .split('])')[0].split(',').map(s=>s.trim()).filter(Boolean).map(Number);
        const counts=entries('BITS'),values=entries('VALUES');
        assert.equal(values.length,162);
        let code=0,offset=0;
        for(let size=1;size<=16;size++){
            for(let j=0;j<counts[size-1];j++){
                const prefix=u(code++,size),len=values[offset++]&15;
                const payload=part('01000000'+'0'+prefix+'0'.repeat(len)+'0'+prefix+'1'.repeat(len)+'00');
                payload[1]=1;payload[2]=1;check(payload);
            }
            code*=2;
        }
        assert.equal(offset,162);
        for(let k=0;k<24;k++){
            const unary='1'.repeat(k)+'0',s=String(k%2);
            const dc=k===0?'00':unary+'1'.repeat(Math.min(k,3))+s;
            const near='1'+unary+'1'.repeat(k<4?2:3)+s;
            const far='1'+unary+'1'.repeat(Math.min(k+1,3))+s;
            const luma=near+'000'.repeat(4)+far+'0010';
            check(full([5,5],'000'+dc+dc+dc+luma+'011'+dc+'001111'+'111001'+'0010',7));
        }
        for(let i=0;i<440;i++){
            const rw=1+random()%w,rh=1+random()%h;
            const x=i%3?random()%(w-rw+1):w-rw,y=i%2?random()%(h-rh+1):h-rh;
            const kind=kinds[i%7];
            if(i%23===0)check(quant(),0,0);
            if(kind==='partial')check(make('repeat',rw,rh),rw,rh,x,y);
            check(make(kind,rw,rh,100+i),rw,rh,x,y);
        }
        check(full([3,1],u(255,8)),16,8,0,0,true);
    }
    header(0);
}
scenario(129,97);scenario(512,512);
header(0,0);
