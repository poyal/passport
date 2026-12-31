// Bundle the production controller, validators, stream parser and publisher.
// Do not run the SSH launcher, Electron dialogs or an OS clipboard helper.
import {build} from 'esbuild';
import {spawn} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
import {basename,join,resolve} from 'node:path';
import {open,readFile,readdir,lstat,writeFile,mkdir,mkdtemp,realpath} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {once} from 'node:events';
import assert from 'node:assert/strict';

export const root=await realpath(process.cwd());
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f0-9]{8}$/);
assert((await readFile(join(root,'.manual-owner'),'utf8')).startsWith(basename(root).slice(7)));
const python=process.argv[2];
assert.equal(process.platform,'win32');
assert.equal(resolve(python),python);
assert.match(basename(python),/^python(?:3(?:\.\d+)?)?\.exe$/i);
for(const key in process.env)if(key.startsWith('PASSPORT_'))delete process.env[key];
const stream=join(root,'stream');
await build({entryPoints:[join(stream,'peer-90.ts')],outfile:join(stream,'pipe-check-93.mjs'),
  format:'esm',platform:'node',bundle:true});
const {attachPipe}=await import('./pipe-check-93.mjs');
const adapters={
  './peer-90':'export const peer=(...a)=>globalThis.lab93.dial(...a);',
  './board-90':'export const clipboardRevision=()=>globalThis.lab93.seq;export const windowsBoard=(...a)=>globalThis.lab93.board(...a);',
  electron:'export const dialog={showOpenDialog:(_,o)=>globalThis.lab93.pick(o),showMessageBox:(_,o)=>globalThis.lab93.confirm(o)};'
};
const {metafile}=await build({stdin:{contents:['transfer-90','exchange-90','manifest-93','tree-93'].map(
    name=>"export * from './"+name+"'").join('\n'),resolveDir:stream},
  format:'esm',platform:'node',bundle:true,metafile:true,outfile:join(stream,'exchange-check-93.mjs'),
  plugins:[{name:'offline',setup(b){
    b.onResolve({filter:/.*/},a=>Object.hasOwn(adapters,a.path)?{path:a.path,namespace:'fixture'}:undefined);
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:adapters[a.path]}));
  }}]});
for(const item of Object.keys(metafile.inputs))
  assert(item.startsWith('fixture:')||item==='<stdin>'||/^stream[/\\](?:(?:transfer|exchange|control)-90|(?:manifest|publish|tree)-93)\.ts$/.test(item),item);
for(const output of Object.values(metafile.outputs))for(const i of output.imports)
  assert(['node:fs/promises','node:crypto','node:path'].includes(i.path));
export const api=await import('./exchange-check-93.mjs');
export const MiB=1048576;
export const digest=data=>createHash('sha256').update(data).digest('hex');

export async function makeFile(path,length){
  const fd=await open(path,'wx');
  const sum=createHash('sha256');
  try{
    const buf=randomBytes(Math.min(length,MiB));
    for(let p=0;p<length;p+=buf.length){
      if(buf.length>4)buf.writeUInt32LE(p>>>0);
      const bytes=buf.subarray(0,Math.min(buf.length,length-p));
      await fd.writeFile(bytes);sum.update(bytes);
    }
    await fd.sync();
  }finally{await fd.close();}
  return sum.digest('hex');
}
export async function inspectFile(path){
  const fd=await open(path,'r');
  const sum=createHash('sha256');
  try{
    for await(const part of fd.createReadStream({highWaterMark:MiB,autoClose:false}))sum.update(part);
  }finally{await fd.close();}
  return sum.digest('hex');
}
export async function inspectNames(dir,base=dir){
  const out=[];
  for(const name of (await readdir(dir)).sort()){
    const path=join(dir,name),st=await lstat(path);
    assert(!st.isSymbolicLink());
    out.push(path.slice(base.length+1));
    if(st.isDirectory())out.push(...await inspectNames(path,base));
  }
  return out;
}
export async function eventually(test,timeout=6000){
  const start=Date.now();
  while(!(await test())){
    if(Date.now()-start>timeout)throw Error('fixture timeout');
    await delay(25);
  }
}
export async function scenario(label,run,opts={}){
  const dir=await mkdtemp(join(root,'tree-'));
  const home=join(dir,'home'),dest=join(home,'received'),source=join(dir,'src'),out=join(dir,'out');
  const revision=join(dir,'revision');
  for(const path of [home,source,out])await mkdir(path);
  await writeFile(revision,'1',{flag:'wx'});
  const state=globalThis.lab93={
    dir,home,dest,source,out,revision,label,seq:9,focused:true,channels:[],pids:new Set(),reports:[],keys:[],
    chosen:[],picks:[],confirms:0,writes:0,mock:{paths:[]},errors:[],keyboard:false,
    active:()=>state.focused,
    pick(o){
      this.picks.push(o.properties);
      return {canceled:!!this.decline,filePaths:o.properties.includes('createDirectory')?[out]:this.chosen};
    },
    confirm(){this.confirms++;return {response:this.deny?0:1};},
    async board(_root,op,value,id,signal,sequence){
      signal.throwIfAborted();assert.equal(id,undefined);
      if(op==='read'){
        if(sequence!==this.seq)throw new api.Problem('changed');
        return this.local;
      }
      this.writes++;
      if(sequence!==this.seq)throw new api.Problem('changed');
      if(this.locked)throw new api.Problem('clipboardBusy');
      this.local=value;
    },
    async dial(location,window,trial,signal,record){
      assert.equal(location,root);assert.equal(window,false);assert.equal(trial,undefined);
      const call={index:this.channels.length+1,events:[],get:0,put:0};
      this.channels.push(call);
      await this.beforeDial?.(call);
      await writeFile(join(dir,'mock.json'),JSON.stringify(this.mock));
      const env={SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir};
      const start=()=>spawn(python,['-IBu',join(stream,'test-platform-93.py'),basename(dir)],
        {cwd:root,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
      const child=this.link?await this.link(start,call):start();
      this.pids.add(child);
      child.stderr.on('data',b=>{if(!this.link)this.errors.push(b.toString().slice(0,600));});
      child.once('close',code=>{
        this.pids.delete(child);
        if(code!==0&&!call.linkDropped)this.errors.push('exit '+code);
      });
      // A direct pipe has no separate ssh.exe. Once that simulated
      // transport is gone the old server-side process is independent
      // of the client's next gesture. With OpenSSH the two are real.
      const localSignal=new AbortController();
      const abort=()=>localSignal.abort();
      const detach=()=>signal.removeEventListener('abort',abort);
      if(!this.link){
        if(signal.aborted)abort();
        else signal.addEventListener('abort',abort,{once:true});
        child.once('close',detach);
      }
      const p=await attachPipe(child,Buffer.alloc(0),undefined,this.link?signal:localSignal.signal,record);
      const cut=async(partial)=>{
        assert(!this.link);detach();
        call.cut=true;
        if(!child.stdin.writableEnded)child.stdin.end(partial);
        child.stdout.destroy();
        throw Object.assign(Error('offline connection dropped'),{code:'LAB_CLOSED'});
      };
      return {
        ...p,
        write:async value=>{
          if(typeof value==='string'){
            const first=JSON.parse(value.split('\n')[0]);
            call.events.push(first);
            if(first.op)call.op=first.op;
            if(first.publish)call.publish=true;
            if(first.read)call.request=first;
            await this.onRequest?.(first,call,cut);
          }else if(Buffer.isBuffer(value)&&call.op!=='put'){
            const header=JSON.parse(value.subarray(0,value.indexOf(10)).toString());
            if(header.block)call.put+=header.block;
            await this.onSend?.(value,header,call,cut);
          }
          return p.write(value);
        },
        line:async()=>{
          const result=await p.line();
          if(result.ready)call.offset=result.offset;
          await this.onReply?.(result,call,cut);
          return result;
        },
        read:async n=>{
          const bytes=await p.read(n);
          call.get+=n;
          await this.onRead?.(bytes,call,cut);
          return bytes;
        },
        close:()=>call.cut?Promise.resolve(255):p.close()
      };
    }
  };
  const e=api.exchange({},root,state.active,key=>{
    state.keys.push(key);
    if(state.rejectKey===state.keys.length)return false;
    if(key[0]===-2&&key[1]===99&&key[2]===1){
      state.keyboard=true;
      // A real pasteboard change count is always readable. Do not
      // truncate the synthetic counter between the old and new value.
      state.changeTask=delay(90).then(async()=>{
        const previous=Number(await readFile(revision,'ascii'));
        assert(Number.isInteger(previous)&&previous>0);
        await writeFile(revision,String(previous+1),{flag:'r+'});
      });
    }
    return true;
  },report=>{state.reports.push(report);state.notify?.(report);});
  state.ex=e;
  state.go=async(name,expected,insert)=>{
    const count=state.reports.length;
    await e.act(name,insert);
    const result=state.reports.at(-1);
    if(state.errors.length)throw Error(state.errors.join('\n').slice(0,1800));
    assert(state.reports.length>count&&result.done,label+' incomplete');
    if(result.status!==expected)console.error('attempts',state.channels.map(c=>[c.op,c.put,c.get,c.request?.offset,c.offset,c.cut,!!c.publish]),'pending',state.pids.size);
    assert.equal(result.status,expected,label+' '+name+' '+JSON.stringify(result));
    return result;
  };
  try{
    await run(state);
    await eventually(()=>!state.pids.size,opts.timeout);
    assert.deepEqual(state.errors,[]);
    assert(!JSON.stringify(state.reports).includes('tree-'));
    for(const r of state.reports)assert(Object.keys(r).every(k=>['status','amount','total','issue','done'].includes(k)));
    const names=await inspectNames(dir);
    if(!opts.foreign)assert(!names.some(x=>/\.passport-[0-9a-f-]+\.(created\.)?(part|resume)/i.test(x)),label+' pending temp');
    console.log('treeCase='+label);
    return {channels:state.channels.length,keys:state.keys.length};
  }finally{
    e.close();
    if(state.changeTask)await state.changeTask;
    for(const p of state.pids){
      const closed=once(p,'close').catch(()=>{});
      if(p.exitCode===null)p.kill();
      await closed;
    }
    delete globalThis.lab93;
  }
}
