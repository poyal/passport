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
export {kinds,rng,pack,make} from './patterns.mjs';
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
