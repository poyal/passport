// Run in a fresh Windows lab build. Only the file system and exchange code
// are real. The bundle must not import Electron, SSH or a clipboard helper.
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {mkdir,mkdtemp,readFile,writeFile,rename,link,lstat,readdir,unlink,rmdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {samples} from './trial-data-90.mjs';

const root=process.cwd(),dir=join(root,'stream');
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[0-9a-f]{8}$/);
assert.equal(process.platform,'win32');
for(const key in process.env)if(key.startsWith('PASSPORT_LAB_'))delete process.env[key];
const adapters={
  'electron':'export const dialog={showOpenDialog:()=>globalThis.local.picker()};',
  './peer-90':'export async function peer(){return globalThis.local.peer()}',
  './board-90':'export function clipboardRevision(){return globalThis.local.revision} export async function windowsBoard(...args){return globalThis.local.publish(...args)}',
};
const {metafile}=await build({stdin:{contents:"export {exchange} from './exchange-90';export {Problem,recheckSaved} from './transfer-90'",resolveDir:dir},
  outfile:join(dir,'offline-recovery-92.mjs'),bundle:true,format:'esm',platform:'node',metafile:true,
  plugins:[{name:'offline',setup(b){
    b.onResolve({filter:/.*/},a=>Object.hasOwn(adapters,a.path)?{path:a.path,namespace:'offline'}:undefined);
    b.onLoad({filter:/.*/,namespace:'offline'},a=>({contents:adapters[a.path]}));
  }}]});
assert(Object.keys(metafile.inputs).every(f=>f.startsWith('offline:')||f==='<stdin>'||
  /^(?:stream[/\\])?(?:(?:transfer|exchange|control)-90|(?:manifest|publish|tree)-93)\.ts$/.test(f)),Object.keys(metafile.inputs).join(','));
assert(Object.values(metafile.outputs).every(o=>o.imports.every(i=>['node:fs/promises','node:crypto','node:path'].includes(i.path))));
const {exchange,Problem,recheckSaved}=await import('./offline-recovery-92.mjs');
const sample=samples('Mac');
const rows=sample.names.map((name,i)=>({row:{name,size:sample.buffers[i].length,directory:false,parent:-1}}));
const bytes=Buffer.concat([...sample.buffers,...sample.buffers.map(b=>createHash('sha256').update(b).digest())]);
const suite=await mkdtemp(join(root,'recovery-'));
let number=0;
async function trial(label,test){
  const folder=join(suite,String(++number));
  await mkdir(folder);
  const paths=sample.names.map(name=>join(folder,name)),extra=[];
  let ready,unblock;
  const writing=new Promise(r=>ready=r),hold=new Promise(r=>unblock=r);
  const a=globalThis.local={
    paths,extra,revision:21,focused:true,board:null,issue:'clipboardBusy',requests:0,picks:0,keys:0,writes:0,
    report:[],input:'files',wrongDigest:false,closed:0,writing,unblock,
    picker(){this.picks++;return {canceled:false,filePaths:[folder]};},
    peer(){
      this.requests++;
      const asText=this.input==='text';
      const raw=asText?Buffer.from('테스트'):Buffer.from(bytes);
      if(this.wrongDigest)raw[raw.length-1]^=1;
      let offset=0;
      const blocks=[];
      for(const b of sample.buffers)for(let i=0;i<b.length;i+=262144)blocks.push({block:Math.min(b.length-i,262144)});
      const replies=asText?[{armed:true},{length:raw.length}]:
        [{armed:true},{tree:3,stamp:'f'.repeat(64)},...rows,{accepted:true},...blocks,{hashes:3},{done:3}];
      return {
        async write(){},
        async line(){return replies.shift();},
        async read(n){
          if(a.failAt!==undefined&&offset>=a.failAt)throw Error("transport closed");
          offset+=n;return raw.subarray(offset-n,offset);
        },
        close:async()=>{this.closed++;if(this.afterDownload)this.afterDownload();return 0;}
      };
    },
    async publish(_root,op,value,privateId,signal,sequence){
      this.writes++;
      assert.equal(op,'write');assert.equal(privateId,undefined);
      assert.equal(Object.hasOwn(value,'digest'),false);
      if(this.issue==='hold'){ready();await hold;}
      signal.throwIfAborted();
      if(sequence!==this.revision)throw new Problem('changed');
      if(this.issue&&this.issue!=='hold')throw new Problem(this.issue);
      this.board=value;
    },
    last(){return this.report.at(-1);},
    async expect(status,issue){
      const result=this.last();
      assert.equal(result?.done,true,label);
      assert.equal(result?.status,status,label);
      assert.equal(result?.issue,issue,label);
      assert(this.report.every(v=>Object.keys(v).every(k=>['done','status','amount','total','issue'].includes(k))));
      assert(!JSON.stringify(this.report).includes(folder));
    }
  };
  const ex=exchange({},root,()=>a.focused,()=>{a.keys++;return true;},r=>a.report.push(r));
  const run=async(name='copy')=>ex.act(name);
  try{
    await test(a,run,ex);
    assert.equal(a.requests,a.closed);
    console.log('case='+label);
  }finally{
    ex.close();unblock();
    delete globalThis.local;
    for(const f of [...paths,...extra]){
      const st=await lstat(f).catch(()=>null);
      if(!st)continue;
      assert(st.isFile()&&!st.isSymbolicLink());await unlink(f);
    }
    assert.deepEqual(await readdir(folder),[]);
    await rmdir(folder);
  }
}
async function saved(a,run,issue='busy'){
  await run();
  await a.expect('savedOnly',issue);
  assert.equal(a.last().amount,3);
  assert.equal(a.board,null);
  for(const [i,p] of a.paths.entries())assert((await readFile(p)).equals(sample.buffers[i]));
}
function once(a){
  assert.deepEqual([a.requests,a.picks,a.keys],[1,1,5]);
}
await trial('success',async(a,run)=>{
  a.issue=null;
  await run();await a.expect('filesCopied');
  assert.deepEqual(a.board,{kind:'files',paths:a.paths});
  await run('retryCopy');await a.expect('invalid');once(a);
});
await trial('busy-then-local',async(a,run)=>{
  await saved(a,run);
  const before=await Promise.all(a.paths.map(p=>lstat(p,{bigint:true})));
  a.issue=null;
  await run('retryCopy');await a.expect('filesRecopied');
  assert.deepEqual(a.board,{kind:'files',paths:a.paths});
  for(const [i,p] of a.paths.entries()){
    const st=await lstat(p,{bigint:true});
    assert(st.ino===before[i].ino&&st.mtimeNs===before[i].mtimeNs);
  }
  await run('retryCopy');await a.expect('invalid');
  once(a);assert.equal(a.writes,2);
});
await trial('changed-before-write',async(a,run)=>{
  a.issue=null;a.afterDownload=()=>a.revision++;
  await saved(a,run,'changed');
  a.revision++;
  await run('retryCopy');await a.expect('filesRecopied');once(a);
});
await trial('busy-again',async(a,run)=>{
  await saved(a,run);
  await run('retryCopy');await a.expect('savedOnly','busy');
  a.issue='clipboard';await run('retryCopy');await a.expect('savedOnly','other');
  a.issue=null;await run('retryCopy');await a.expect('filesRecopied');once(a);
});
for(const damage of ['deleted','edited','replacement','link']){
  await trial('file-'+damage,async(a,run)=>{
    await saved(a,run);
    const p=a.paths[0];
    if(damage==='edited')await writeFile(p,Buffer.alloc(sample.buffers[0].length,47));
    else if(damage==='deleted')await unlink(p);
    else{
      const old=p+'.old';a.extra.push(old);
      await rename(p,old);
      if(damage==='link')await link(a.paths[2],p);
      else await writeFile(p,sample.buffers[0],{flag:'wx'});
    }
    a.issue=null;
    await run('retryCopy');await a.expect('savedChanged');
    await run('retryCopy');await a.expect('invalid');
    assert.equal(a.writes,1);assert.equal(a.board,null);once(a);
  });
}
await trial('cancel-after-commit',async(a,run,ex)=>{
  a.issue='hold';
  const op=run();await a.writing;
  ex.cancel();a.unblock();await op;await a.expect('savedOnly','stopped');
  a.issue=null;await run('retryCopy');await a.expect('filesRecopied');once(a);
});
await trial('focus-after-commit',async(a,run)=>{
  a.afterDownload=()=>{a.focused=false;};
  await saved(a,run,'stopped');assert.equal(a.writes,0);
  a.focused=true;a.issue=null;await run('retryCopy');await a.expect('filesRecopied');once(a);
});
await trial('changed-during-retry',async(a,run)=>{
  await saved(a,run);
  a.issue='hold';const op=run('retryCopy');await a.writing;
  a.revision++;a.unblock();await op;await a.expect('savedOnly','changed');
  assert.equal(a.board,null);once(a);
});
await trial('duplicate-click',async(a,run)=>{
  await saved(a,run);
  a.issue='hold';const op=run('retryCopy');await a.writing;
  await run('retryCopy');await run('copy');a.unblock();await op;
  await a.expect('filesRecopied');once(a);assert.equal(a.writes,2);
});
await trial('other-command',async(a,run)=>{
  await saved(a,run);
  await run('local');await run('retryCopy');await a.expect('invalid');
  assert.equal(a.writes,1);
});
await trial('closed',async(a,run,ex)=>{
  await saved(a,run);
  ex.close();await run('retryCopy');
  assert.equal(a.writes,1);once(a);
});
await trial('close-during-retry',async(a,run,ex)=>{
  await saved(a,run);
  a.issue='hold';const op=run('retryCopy');await a.writing;
  ex.close();a.unblock();await op;
  assert.equal(a.board,null);assert.equal(a.last().status,'checkingSaved');once(a);
});
await trial('text-not-retained',async(a,run)=>{
  a.input='text';a.issue='changed';
  await run();await a.expect('clipboardChanged');
  await run('retryCopy');await a.expect('invalid');
  assert.equal(a.board,null);assert.equal(a.picks,0);
});
await trial('bad-digest',async(a,run)=>{
  a.wrongDigest=true;
  await run();await a.expect('integrity');
  await run('retryCopy');await a.expect('invalid');
  assert.equal(a.writes,0);assert.deepEqual(await readdir(join(suite,String(number))),[]);
});
for(const [point,failAt] of [['early',0],['mid',128*1024],['last-hash',bytes.length-96]]){
  await trial('drop-'+point,async(a,run)=>{
    a.failAt=failAt;
    await run();await a.expect('connection');
    assert.deepEqual(await readdir(join(suite,String(number))),[]);
    await run('retryCopy');await a.expect('invalid');
    assert.equal(a.writes,0);
    a.failAt=undefined;a.issue=null;
    await run();await a.expect('filesCopied');
    assert.equal(a.requests,2);
    assert.deepEqual(a.board,{kind:'files',paths:a.paths});
  });
}
await trial('folder-declined',async(a,run)=>{
  a.picker=()=>({canceled:true,filePaths:[]});
  await run();await a.expect('cancelled');
  await run('retryCopy');await a.expect('invalid');
  assert.equal(a.writes,0);
});
await trial('existing-preserved',async(a,run)=>{
  await writeFile(a.paths[1],'leave this file alone',{flag:'wx'});
  await run();await a.expect('exists');
  await run('retryCopy');await a.expect('invalid');
  assert.equal(a.writes,0);
  assert.equal(await readFile(a.paths[1],'utf8'),'leave this file alone');
  assert.deepEqual(await readdir(join(suite,String(number))),[sample.names[1]]);
});
await trial('session-bound',async(a,run)=>{
  await saved(a,run);
  const reports=[];
  const second=exchange({},root,()=>true,()=>{throw Error('unexpected key');},r=>reports.push(r));
  try{
    await second.act('retryCopy');
    assert.equal(reports.at(-1).status,'invalid');assert.equal(a.writes,1);
  }finally{second.close();}
  a.issue=null;await run('retryCopy');await a.expect('filesRecopied');once(a);
});
await trial('same-metadata-wrong-hash',async(a,run)=>{
  await saved(a,run);
  const identity=await lstat(a.paths[0],{bigint:true});
  const parent=await lstat(join(suite,String(number)),{bigint:true});
  await assert.rejects(recheckSaved({parent,files:[{path:a.paths[0],identity,digest:Buffer.alloc(32)}]},()=>{}),
    e=>e.code==='changed');
  assert.equal(a.writes,1);
});
await rmdir(suite);
console.log('recoveryCases='+number);
