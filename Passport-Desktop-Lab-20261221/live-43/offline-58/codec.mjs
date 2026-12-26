// Validate optimized tiles against the pinned baseline on synthetic data only.
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {optimized} from './mvs-fast.mjs';
const {default:Base}=await import(pathToFileURL(process.argv[2]).href);
const Fast=optimized(Base);
let seed=58;
function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>24}
function bits(s){return Buffer.from(s.match(/.{1,8}/g).map(x=>parseInt(x.padEnd(8,'0'),2)))}
const bin=(v,n)=>v.toString(2).padStart(n,'0');
function run(code,n){
    let head=bin(code,3);
    if(n===1)return head+'0';
    if(n<17)return head+'1'+bin(n-2,4);
    let k=n-17;head+='11111';
    while(k>=128){head+=bin((k&127)|128,8);k>>>=7}
    return head+bin(k,8);
}
const tail=bin(109,8);
function full(header,data){
    const h=bits('0'+header+tail),start=Buffer.from([0,15,25,0,0,0]);
    start.writeUIntBE(6+h.length,3,3);
    return Buffer.concat([start,h,data]);
}
function make(kind,w,h){
    const n=Math.ceil(w/8)*Math.ceil(h/8);
    if(kind==='mono'){
        let body=Buffer.allocUnsafe(9*n+1),p=0;
        for(let i=0;i<n;i++){
            const mask=i%7?0:rand();body[p++]=mask;
            for(let j=0;j<8;j++)if(!(mask&(128>>j)))body[p++]=rand();
        }
        body[p++]=109;
        return full(run(3,n),body.subarray(0,p));
    }
    if(kind==='dct'||kind==='repeat'){
        const tile='0000000111001010100010';
        const body=kind==='dct'?tile.repeat(n):tile+'1'.repeat(n-1);
        return full(run(5,n),bits(body+tail));
    }
    if(kind==='white')return full(run(0,n),Buffer.from([109]));
    if(kind==='solid')return full(run(4,n),bits('01'.repeat(n)+tail));
    throw Error('unknown pattern');
}
function canvas(Type){
    let last;
    const decoder=new Type();
    const display={width:5120,height:2880,blitImage(x,y,w,h,bytes,offset){
        last={x,y,w,h,pixels:Buffer.from(bytes.buffer,bytes.byteOffset+offset,w*h*4)};
    }};
    return {decoder,draw(body,w,h,x=0,y=0){
        last=null;
        const socket={rQwait:()=>false,rQshift32:()=>body.length,rQshiftBytes:()=>body};
        assert.ok(decoder.decodeRect(x,y,w,h,socket,display,24));
        return last;
    }};
}
const normal=canvas(Base),fast=canvas(Fast);
let checks=0;
console.warn=(...args)=>{throw Error(String(args[0]).slice(0,110))};
function compare(body,w,h,x=0,y=0){
    const a=normal.draw(body,w,h,x,y),b=fast.draw(body,w,h,x,y);
    if(!a||!b)assert.equal(a,b);
    else {
        assert.ok(a.pixels.equals(b.pixels),'different pixels');
        assert.deepEqual([a.x,a.y,a.w,a.h],[b.x,b.y,b.w,b.h]);
    }
    checks++;
}
for(let i=0;i<125;i++){
    const w=1+rand(),h=1+rand();
    compare(make(['mono','repeat','solid','white','dct'][i%5],w,h),w,h,i%3?rand():5120-w,i%2?rand():2880-h);
}
// Reference tiles must survive partial updates, and a DCT repeat may follow a different tile type.
compare(full(run(5,1)+run(0,1)+run(5,1),bits('0000000111001010100010'+'1'+tail)),24,8);
for(const s of ['000f1900000958368001ca56d0','010e1340a9436bb398','010e13405286d76730'])compare(Buffer.from(s,'hex'),16,8);
compare(make('mono',5120,8),5120,8,0,16);
const results=[];
function stats(v){
    v.sort((a,b)=>a-b);
    return {p50:+v[Math.floor(v.length/2)].toFixed(3),p95:+v[Math.ceil(v.length*.95)-1].toFixed(3)};
}
for(const [kind,w,h] of [['mono',1536,832],['repeat',1536,832],['dct',1536,832],['solid',1536,832],['white',5120,2880],['mono',5120,2880]]){
    const body=make(kind,w,h),times=[[],[]];
    compare(body,w,h);
    for(let j=-4;j<15;j++)for(let k=0;k<2;k++){
        let index=(j&1)^k;
        let which=index?fast:normal;
        const begin=performance.now();which.draw(body,w,h);
        if(j>=0)times[index].push(performance.now()-begin);
    }
    results.push({kind,w,h,bytes:body.length,base:stats(times[0]),fast:stats(times[1])});
}
assert.ok(Buffer.from(normal.decoder._fb).equals(Buffer.from(fast.decoder._fb)));
for(const name of ['_tileDescYCoeffs','_tileDescRefIndex','_tileDescFrameSeq','_tileDescThreshold','_tileDescCbDC','_tileDescCrDC','_cache']){
    assert.ok(Buffer.from(normal.decoder[name].buffer).equals(Buffer.from(fast.decoder[name].buffer)),name);
}
console.log(JSON.stringify({checks,runs:15,results}));
