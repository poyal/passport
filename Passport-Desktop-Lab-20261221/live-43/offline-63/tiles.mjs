// The native comparison starts at dequantization. No file, screen or socket input.
import assert from 'node:assert/strict';
import {Base,Fast,Next,rng,tables,stats} from './fixtures.mjs';
import {writeSync} from 'node:fs';
const count=8192;
const groups=['flat','edge','detail','chroma','mixed'];
const random=rng(63001);
const emit=process.argv[3]==='emit';
function send(b){
    for(let offset=0;offset<b.byteLength;){
        const size=Math.min(65536,b.byteLength-offset);
        const n=writeSync(1,b,offset,size);
        assert(n>0);offset+=n;
    }
}
function build(kind){
    const c=new Int16Array(count*192);
    for(let i=0;i<count;i++){
        const offset=i*192;
        const pattern=kind==='mixed'?groups[i%4]:kind;
        for(const k of [0,64,128])c[offset+k]=random()-128;
        if(pattern!=='flat'){
            const n=pattern==='edge'?1:1+random()%63;
            for(let k=1;k<=n;k++)c[offset+k]=(random()%21)-10;
        }
        if(pattern==='chroma'){
            for(const k of [64,128]){
                const n=1+random()%19;
                for(let j=1;j<=n;j++)c[offset+k+j]=random()%31-15;
            }
        }
    }
    return c;
}
function batch(d,views,dest){
    for(let i=0;i<views.length;i++){
        d._coeffs.set(views[i]);
        d._dequantAndRender();
        dest.set(d._tileBuf,256*i);
    }
}
const out=[];
if(emit)send(tables.MVS_ZIGZAG);
for(const kind of groups){
    const input=build(kind);
    const views=Array.from({length:count},(_,i)=>input.subarray(i*192,i*192+192));
    const ref=new Base();
    const expected=new Uint8Array(count*256);
    batch(ref,views,expected);
    if(emit){
        send(ref._lumaQuant);send(ref._chromaQuant);
        send(new Uint8Array(input.buffer));send(expected);
        continue;
    }
    const d=[new Fast(),new Next()],output=new Uint8Array(count*256);
    const ms=[[],[]];
    for(let r=-6;r<21;r++)for(let j=0;j<2;j++){
        const arm=(r&1)^j;
        const t=performance.now();
        batch(d[arm],views,output);
        const duration=performance.now()-t;
        if(r>=0)ms[arm].push(+duration.toFixed(4));
        assert(Buffer.from(expected.buffer).equals(Buffer.from(output.buffer)),kind);
    }
    out.push({kind,count,prior:stats(ms[0]),sparse:stats(ms[1])});
}
if(!emit){
    const a=new Base(),b=new Next();
    // Test AC values at every position, including the half-word sharing the DC word.
    let stress=0;
    for(let i=0;i<8192;i++){
        const v=a._coeffs;v.fill(0);
        v[0]=random()*256+random();v[64]=random()-128;v[128]=random()-128;
        if(i<192)v[i]=i%2?-32768:32767;
        else for(let j=0;j<(i%17);j++)v[random()%192]=random()*256+random();
        if(i%8===0){
            for(const q of ['_lumaQuant','_chromaQuant']){
                for(let j=0;j<64;j++)a[q][j]=random();
                b[q].set(a[q]);
            }
        }
        b._coeffs.set(v);a._dequantAndRender();b._dequantAndRender();
        assert(Buffer.from(a._tileBuf).equals(Buffer.from(b._tileBuf)),'AC/quant');
        stress++;
    }
    console.log(JSON.stringify({stress,groups:out}));
}
