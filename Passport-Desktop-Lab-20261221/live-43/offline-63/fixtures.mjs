import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {optimized} from '../offline-58/mvs-fast.mjs';
import {renderer} from './render.mjs';

const root=pathToFileURL(process.argv[2]);
export const {default:Base}=await import(root.href);
export const tables=await import(new URL('mvs-tables.js',root).href);
export const {idctFlat}=await import(new URL('mvs-idct.js',root).href);
export const Fast=optimized(Base);
export const Next=renderer(Fast,tables,idctFlat);
export const kinds=['dc','ac','texture','repeat','partial','mono','mixed'];
export function rng(s){
    return ()=>{s=(1664525*s+1013904223)>>>0;return s>>>24;};
}
export function pack(bits){
    const out=Buffer.alloc(Math.ceil(bits.length/8));
    for(let i=0;i<bits.length;i++)if(bits.charCodeAt(i)===49)out[i>>3]|=128>>(i&7);
    return out;
}
const bin=(x,n)=>x.toString(2).padStart(n,'0');
function run(code,size){
    if(size===1)return bin(code,3)+'0';
    const prefix=bin(code,3)+'1';
    if(size<17)return prefix+bin(size-2,4);
    let n=size-17,bits=prefix+'1111';
    while(n>=128){bits+=bin((n&127)|128,8);n>>>=7;}
    return bits+bin(n,8);
}
const end=bin(109,8);
function full(header,data){
    const h=pack('0'+header+end),prefix=Buffer.from([0,15,25,0,0,0]);
    prefix.writeUIntBE(6+h.length,3,3);
    return Buffer.concat([prefix,h,data]);
}
const delta=sign=>'01'+Number(sign);
export function make(kind,w,h,seed=63){
    const n=Math.ceil(w/8)*Math.ceil(h/8),rand=rng(seed);
    if(kind==='mono'){
        const b=Buffer.allocUnsafe(n*9+1);
        let p=0;
        for(let i=0;i<n;i++){
            const mask=i%5?0:rand();
            b[p++]=mask;
            for(let j=0;j<8;j++)if(!(mask&(128>>j)))b[p++]=rand();
        }
        b[p++]=109;
        return full(run(3,n),b.subarray(0,p));
    }
    if(kind==='partial'){
        const codes=['00','0100000010101001010','010000000101001010','0100000001010111010'];
        const tiles=Array.from({length:n},(_,i)=>codes[(i+seed)%4]);
        return Buffer.concat([Buffer.from([1,14,19]),pack(tiles.join('')+end+bin(118,8)+bin(115,8))]);
    }
    if(kind==='repeat')return full(run(5,n),pack('0000000111001010100010'+'1'.repeat(n-1)+end));
    const blocks=[];
    for(let i=0;i<n;i++){
        const type=kind==='mixed'?['dc','ac','texture','repeat','dc'][i%5]:kind;
        if(type==='repeat'){blocks.push('1');continue;}
        const steps=type==='dc'?0:type==='ac'?1:6+rand()%8;
        const dc='000'+delta(i%8<4)+delta(i%6<3)+delta(i%24<12);
        let ac='';
        for(let j=0;j<steps;j++)ac+=rand()&1?'010':'011';
        blocks.push(dc+ac+'0010');
    }
    return full(run(5,n),pack(blocks.join('')+end));
}
export function canvas(Type,width,height){
    let pixels=null,region=null;
    const decoder=new Type(),display={width,height,blitImage(x,y,w,h,data,off){
        pixels=Buffer.from(data.buffer,data.byteOffset+off,4*w*h);
        region=[x,y,w,h];
    }};
    let packet;
    const socket={rQwait:()=>false,rQshift32:()=>packet.length,rQshiftBytes:()=>packet};
    return {decoder,draw(bytes,w=width,h=height,x=0,y=0){
        packet=bytes;region=null;pixels=null;
        assert(decoder.decodeRect(x,y,w,h,socket,display,24));
        return {pixels,region};
    }};
}
export function same(a,b){
    assert.deepEqual(a.region,b.region);
    assert(a.pixels?b.pixels&&a.pixels.equals(b.pixels):!b.pixels,'rendered bytes');
}
const bytes=v=>Buffer.from(v.buffer,v.byteOffset,v.byteLength);
export function state(a,b){
    for(const k of Object.keys(a)){
        if(!(k.startsWith('_tileDesc')||k.startsWith('_cache')||
            ['_frameSeq','_fb','_quantGen','_chromaQuant','_lumaQuant','_dpcmState'].includes(k)))continue;
        if(ArrayBuffer.isView(a[k]))assert(bytes(a[k]).equals(bytes(b[k])),k);
        else assert.equal(a[k],b[k],k);
    }
}
export function stats(samples){
    const a=samples.toSorted((a,b)=>a-b);
    return {p50:a[a.length>>1],p95:a[Math.ceil(.95*a.length)-1],samples};
}
console.warn=()=>{throw Error('unexpected decoder warning')};
