// Run with --local for isolated format checks. --mac needs the existing
// pinned SSH alias. No screen-sharing password and no system clipboard use.
import {build} from 'esbuild';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {lstat,open,readdir,unlink} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {dataSet,inbound,outbound,prepare,inspect,closeTarget} from './trial-data-90.mjs';

const root=process.cwd();
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[0-9a-f]{8}$/);
assert.equal(process.platform,'win32');
const mode=process.argv[2];
assert(['--local','--mac'].includes(mode));
const trial=randomBytes(16).toString('hex');
Object.assign(process.env,{PASSPORT_LAB_MANUAL:'1',PASSPORT_LAB_CONTROL_OFFER:'1',PASSPORT_LAB_SOURCE:'apple-preview',
  PASSPORT_LAB_CONTROL_PROBE:trial});
await build({stdin:{contents:['transfer-90','peer-90','board-90','control-90'].map(m=>"export * from './"+m+"'").join('\n'),
  resolveDir:join(root,'stream')},platform:'node',format:'esm',bundle:true,outfile:'stream/transfer-check-90.mjs'});
const {validate,plain,validInput,point,buttonMask,keysym,windowsBoard,peer,upload,take,putText}=await import('./transfer-check-90.mjs');
const sig=AbortSignal.timeout(100000);
function local(){
  assert.equal(point({left:10,top:5,width:1280,height:880},650,445),720*65536+1280);
  assert.equal(point({left:10,top:5,width:1280,height:880},10,20),undefined);
  assert.equal(point({left:10,top:5,width:1280,height:880},10,20,true),0);
  assert.equal(point({left:-200,top:-50,width:2560,height:1440},0,0),50*65536+200);
  assert.equal(point({left:0,top:0,width:800,height:450},800,450,true),1439*65536+2559);
  assert.equal(buttonMask(2),4);assert.equal(buttonMask(4),2);
  assert.equal(keysym('KeyB','b',true),66);
  for(const event of [[-1,0,0],[-1,1439*65536+2559,7],[-2,97,1],[-3,0,0]])assert(validInput(event));
  for(const event of [[-1,2560,1],[-1,-1,1],[-1,0,24],[-1,1440*65536,1],[-1,0,2.5],[-3,1,0],
      [-4,0,0],[-2,0,1],[-2,97,2],[-2,NaN,0],['copy',0,0],{},null,[]])assert(!validInput(event));
  for(const name of ['../a','x/../x','a\\b','c:stream','con.txt','AUX','PRN .jpg','lpt1.bin','x.','x ','','x\n','..',
      '.hidden','a\u202E.txt','한'.repeat(67),'e\u0301.txt'])assert.throws(()=>validate([{name,size:0}]));
  for(const size of [-1,1.1,NaN,67108865])assert.throws(()=>validate([{name:'valid',size}]));
  assert.throws(()=>validate([{name:'a',size:10},{name:'A',size:0}]));
  assert.throws(()=>validate(Array.from({length:17},(_,i)=>({name:String(i),size:0}))));
  assert.equal(validate([{name:'한글 ^ [a] $ (1).txt',size:67108864}]),67108864);
  for(const s of ['', 'a\0b','\ud800','한'.repeat(349526)])assert.throws(()=>plain(s));
  console.log('validation=ok');
}
local();
const set=await dataSet(root);
async function upperLimit(h){
  const path=join(set.folder,'edge-64.bin');
  const destination=join(set.dst,'edge-64.bin');
  const f=await open(path,'wx');
  try{
    for(let n=0;n<64;n++)await f.writeFile(Buffer.alloc(1048576,n));
  }finally{await f.close();}
  try{
    await assert.rejects(upload(h,[path,set.toMac[0]],true),e=>e.code==='limit');
    assert.equal((await upload(h,[path],true)).total,67108864);
    const item=await take(h,false);
    assert.equal(item.kind,'files');
    assert.deepEqual(item.paths,[destination]);
  }finally{
    for(const name of [path,destination]){
      const info=await lstat(name).catch(()=>null);
      if(!info)continue;
      assert(info.isFile()&&!info.isSymbolicLink()&&info.size===67108864);
      const fd=await open(name,'r');
      try{
        const buf=Buffer.alloc(1048576);
        for(let n=0;n<64;n++){
          assert.equal((await fd.read(buf)).bytesRead,buf.length);
          assert(buf.equals(Buffer.alloc(buf.length,n)),'edge bytes');
        }
      }finally{await fd.close();}
      await unlink(name);
    }
  }
  console.log('fileEdge=[67108864,67108864,1]');
}
try{
  if(mode==='--local'){
    for(const data of [{kind:'text',text:inbound},{kind:'text',text:outbound},{kind:'text',text:'2026-12-31T00:00:00Z'},
        {kind:'text',text:'file:///C:/Passport%20Lab.txt'},
        {kind:'files',paths:set.toMac.slice(0,1)},{kind:'files',paths:set.toMac}]){
      for(const op of ['read','write']){
        const got=await windowsBoard(root,op,data,trial,sig);
        assert(JSON.stringify(got)===JSON.stringify(data),'Windows clipboard format mismatch');
      }
    }
    await assert.rejects(windowsBoard(root,'read',undefined,undefined,sig));
    console.log('windowsDataObject=12 privateOnly=1');
    // Exercise JSON escaping, UTF-8 byte limits, leading U+FEFF, emoji
    // and a full root list through both ends of the private STA adapter.
    const exact='한'.repeat(349524)+'🌏';
    const escaped='\x01'.repeat(1048576);
    const paths=Array.from({length:16},(_,i)=>join(root,'시험 '+i+' 🍂'));
    assert.equal(Buffer.byteLength(exact),1048576);
    const cases=[{kind:'text',text:exact},{kind:'text',text:escaped},
      {kind:'text',text:'\ufeff한글\tEnglish\r\n한\u2028e\u0301🌏'},{kind:'files',paths}];
    for(const data of cases)for(const op of ['read','write']){
      const got=await windowsBoard(root,op,data,trial,sig);
      assert(JSON.stringify(got)===JSON.stringify(data),'Extended private board mismatch');
    }
    for(const [v,code] of [[exact+'x','limit'],['a\0b','unsupported'],['\ud800','unsupported']]){
      await assert.rejects(windowsBoard(root,'write',{kind:'text',text:v},trial,sig),e=>e.code===code);
    }
    await assert.rejects(windowsBoard(root,'read',{kind:'files',paths:[...paths,join(root,'extra')]},trial,sig),e=>e.code==='limit');
    console.log('boardEdges=[8,4,1048576,16]');
  }else{
    const record=pid=>console.log('peerPid='+pid);
    const p=await peer(root,true,trial,sig,pid=>console.log('targetPid='+pid));
    let ready=false,stage='open';
    try{
      ready=(await p.line()).ready===true;assert(ready);
      await p.write('check\n');
      assert.deepEqual(await p.line(),{wrote:true,matches:true,selected:true});
      await prepare(p);
      const h={root,trial,signal:sig,owner:p.pid,active:()=>true,chord:()=>true,choose:async()=>set.dst,record};
      stage='clipboard';
      await putText(h,inbound);
      await assert.rejects(take(h,true),e=>e.code==='unchanged');
      console.log('staleCopyRejected=1');
      stage='text-limit';
      await putText(h,'a'.repeat(1048576));
      await assert.rejects(putText(h,'a'.repeat(1048577)),e=>e.code==='limit');
      console.log('textEdge=[1048576,1]');
      stage='bad-hash';
      const bad=await peer(root,false,trial,sig,record);
      try{
        await bad.write(JSON.stringify({op:'upload',owner:p.pid,files:[{name:'broken.bin',size:1}]})+'\n');
        assert.equal((await bad.line()).ready,true);
        await bad.write(Buffer.alloc(33));
        assert.equal((await bad.line()).failure,'integrity');
      }finally{await bad.close();}
      await inspect(p,0);
      stage='cancel-upload';
      console.log('badDigestRejected=1');
      const up=new AbortController();
      await assert.rejects(upload({...h,signal:up.signal,progress:n=>{if(n>256*1024)up.abort();}},set.toMac,true));
      await delay(150);
      await inspect(p,0);
      console.log('partialUploadRemoved=1');
      stage='upload';
      const result=await upload(h,set.toMac,true);
      assert.equal(result.count,3);
      await inspect(p,3);
      await assert.rejects(upload(h,set.toMac,true),e=>e.code==='exists');
      await inspect(p,3);
      console.log('uploadChecked='+result.total);
      stage='export';
      await p.write('export\n');
      assert.equal((await p.line()).exported,3);
      stage='cancel-download';
      await assert.rejects(take({...h,choose:async()=>undefined},false),e=>e.code==='cancelled');
      const down=new AbortController();
      await assert.rejects(take({...h,signal:down.signal,progress:n=>{if(n>256*1024)down.abort();}},false));
      assert.deepEqual(await readdir(set.dst),[]);
      stage='download';
      const d=await take(h,false);
      assert.equal(d.kind,'files');
      assert.deepEqual(d.paths,set.fromMac);
      await assert.rejects(take(h,false),e=>e.code==='exists');
      console.log('roundTrip='+JSON.stringify(await set.verify()));
      console.log('invalidDigest=blocked cancel=3 duplicate=2');
      stage='file-limit';
      await upperLimit(h);
    }catch(e){
      console.log('phase='+stage+' code='+(e.code??'unknown'));
      throw e;
    }finally{await closeTarget(p,ready);}
  }
}finally{await set.cleanup();console.log('localClean=1');}
