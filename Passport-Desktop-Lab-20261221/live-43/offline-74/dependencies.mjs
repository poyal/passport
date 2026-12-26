// Cross a full batch boundary with a backwards copy in the same update.
// The single-threaded and tile-team receivers must emit identical pixels.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {resolve} from 'node:path';
const [slow,fast]=process.argv.slice(2).map(p=>resolve(p));
const word=(...args)=>{
  const b=Buffer.alloc(4*args.length);
  args.forEach((v,i)=>b.writeUInt32LE(v,i*4));
  return b;
};
function pack(s){
  const b=Buffer.alloc(Math.ceil(s.length/8));
  for(let i=0;i<s.length;i++)if(s[i]==='1')b[i>>3]|=128>>(i&7);
  return b;
}
function make(w,h,cycle,bad){
  const cols=Math.ceil(w/8),n=cols*Math.ceil(h/8);
  let tags='0',bits='';
  for(let i=0;i<n;i++){
    let type=5;
    if(i>=cols&&i%997===515)type=2;
    if(i>=513&&i%cols&&i%727===513)type=1;
    if(i===n-1)type=cycle%2?2:1;
    tags+=type.toString(2).padStart(3,'0')+'0';
    if(type!==5)continue;
    if(i&&i%91===3)bits+='1';
    else{
      const j=i+cycle,delta=sign=>'01'+Number(sign);
      bits+='000'+delta(j%8<4)+delta(j%6<3)+delta(j%24<12)+(j%3?'010':'011')+'0010';
    }
  }
  const header=pack(tags+'01101101');
  const prefix=Buffer.from([0,15,25,0,0,0]);
  prefix.writeUIntBE(header.length+6,3,3);
  const data=Buffer.concat([prefix,header,pack(bits+(bad?'00000000':'01101101'))]);
  return Buffer.concat([word(1,0,0,w,h,1011,data.length),data]);
}
const init=(w,h,half)=>word(0x34375250,w,h,half);
const credit=word(0x80000001);
function execute(exe,input){
  const r=spawnSync(exe,[],{input,timeout:10000,maxBuffer:4*1024**2,windowsHide:true});
  assert.equal(r.signal,null);assert.equal(r.stderr.length,0);
  return r;
}
// The worker closes on EOF without draining. Read a complete response before
// closing stdin, so scheduler timing cannot change the expected output.
async function valid(exe,input,n){
  const p=spawn(exe,[],{stdio:'pipe',windowsHide:true});
  const done=once(p,'close');
  const output=[];
  let size=0;
  const timer=setTimeout(()=>p.kill(),10000);
  p.stdout.on('data',data=>{
    size+=data.length;
    output.push(data);
    if(size>=n)p.stdin.end();
  });
  p.stdin.on('error',()=>{});
  p.stdin.write(input);
  const [code,signal]=await done;
  clearTimeout(timer);
  assert.equal(signal,null);assert.equal(code,0);assert.equal(size,n);
  return Buffer.concat(output);
}
let identical=0,rejected=0;
for(const [w,h] of [[512,512],[519,517],[713,547]])for(const half of [0,1]){
  for(let round=0;round<4;round++){
    const input=Buffer.concat([init(w,h,half),credit,make(w,h,round,false)]);
    const size=44+4*Math.ceil(w/(1+half))*Math.ceil(h/(1+half));
    const a=await valid(slow,input,size),b=await valid(fast,input,size);
    assert(a.equals(b));
    assert.equal(a.readUInt32LE(16),1);
    identical++;
    const bad=execute(fast,Buffer.concat([init(w,h,half),credit,make(w,h,round,true)]));
    assert.equal(bad.status,2);assert.equal(bad.stdout.length,0);
    rejected++;
  }
}
console.log(JSON.stringify({identical,rejected}));
