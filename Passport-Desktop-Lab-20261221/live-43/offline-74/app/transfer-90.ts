import {createHash,randomUUID} from "node:crypto";
import {link,lstat,open,opendir,realpath,unlink,type FileHandle} from "node:fs/promises";
import {basename,dirname,join,normalize} from "node:path";
import type {BigIntStats} from "node:fs";
import {peer} from "./peer-90";

export type Contents={kind:"text",text:string}|{kind:"files",paths:string[]};
const statuses=["exists","unsupported","invalid","changed","limit","empty","focus","cancelled",
  "unsafe","integrity","permission","clipboard","clipboardBusy","unchanged","connection",
  "uncertain","space","treeLimit","pathLimit","treeChanged","cleanup","hidden"] as const;
export type Status=(typeof statuses)[number];
export class Problem extends Error {
  code:Status;
  constructor(code:Status){super("Transfer failed");this.code=code;}
}
export function check(value:unknown,code:Status="invalid"):asserts value{
  if(!value)throw new Problem(code);
}
export type Hooks={
  root:string,signal:AbortSignal,trial?:string,owner?:number,
  shell?:{change:number,window:number},
  record?:(pid:number)=>void,active:()=>boolean,
  chord:(key:"c"|"v")=>boolean,
  choose:(count:number,size:number)=>Promise<string|undefined>,
  progress?:(bytes:number,total:number)=>void,
  retry?:(attempt:number)=>void,
  phase?:(stage:"listing"|"checkingFiles"|"publishing",amount:number,total?:number)=>void,
  saved?:(batch:SavedBatch)=>void,
};
type Row={name:string,size:number};
export type Peer=Awaited<ReturnType<typeof peer>>;
export type Stage={path:string,identity:BigIntStats};
// Main-process state only, one per control session. Do not serialize this
// into a clipboard payload, renderer message or persistent store.
export type SavedBatch={parent:BigIntStats,files:(Stage & {digest:Buffer})[],
  directories?:Stage[],roots?:string[]};
const max=64*1024*1024;
const chunk=128*1024;
export const id=(a:BigIntStats,b:BigIntStats)=>a.dev===b.dev&&a.ino===b.ino&&a.ino!==0n;
export function validate(rows:Row[]){
  check(Array.isArray(rows)&&!!rows.length&&rows.length<=16,"limit");
  const seen=new Set<string>();
  let size=0;
  for(const row of rows){
    check(row&&Number.isSafeInteger(row.size)&&row.size>=0);
    size+=row.size;
    const name=row.name;
    check(typeof name==="string"&&!!name&&Buffer.from(name).toString()===name&&
      name.normalize("NFC")===name&&Buffer.byteLength(name)<=200&&
      !/^[.]|[. ]$|[\x00-\x1f\x7f\\/<>:"|?*\u202a-\u202e\u2066-\u2069]/u.test(name)&&
      !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name),"unsafe");
    check(!seen.has(name.toUpperCase()),"exists");
    seen.add(name.toUpperCase());
  }
  check(Number.isSafeInteger(size)&&size<=max,"limit");
  return size;
}

export function plain(value:string){
  check(typeof value==="string"&&value.length&&!value.includes("\0")&&
    Buffer.from(value).toString("utf8")===value,"unsupported");
  check(Buffer.byteLength(value)<=1048576,"limit");
  return value;
}
export function decodeText(data:Buffer){
  let value:string;
  try{value=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(data);}
  catch{throw new Problem("unsupported");}
  return plain(value);
}

export function active(h:Hooks){
  if(h.signal.aborted)throw new Problem("cancelled");
  check(h.active(),"focus");
}
export function send(p:Peer,v:object){return p.write(JSON.stringify(v)+"\n");}
export async function answer(p:Peer){
  const reply=await p.line();
  check(reply&&typeof reply==="object"&&!Array.isArray(reply));
  // Only enumerated diagnostics may reach the tab, including on protocol
  // mismatch. Never reflect remote error text or paths as a status string.
  if(Object.hasOwn(reply,"failure")){
    check(statuses.includes(reply.failure));
    throw new Problem(reply.failure);
  }
  return reply;
}
export async function session<T>(h:Hooks,run:(p:Peer)=>Promise<T>){
  active(h);
  check(!!h.trial===!!h.owner,"focus");
  check(!!h.shell===!!process.env.PASSPORT_LAB_SHELL_PROBE,"invalid");
  const p=await peer(h.root,false,h.trial,h.signal,h.record);
  try{
    active(h);
    return await run(p);
  }finally{await p.close();}
}
export async function localDirectory(folder:string){
  check(process.platform==="win32"&&typeof folder==="string"&&/^[A-Za-z]:\\/.test(folder)&&
    !folder.slice(2).includes(":")&&normalize(folder)===folder,"unsafe");
  for(let dir=folder;;dir=dirname(dir)){
    const entry=await lstat(dir);
    check(!entry.isSymbolicLink()&&entry.isDirectory(),"unsafe");
    if(dirname(dir)===dir)break;
  }
  check((await realpath(folder)).toLowerCase()===folder.toLowerCase(),"unsafe");
  return lstat(folder,{bigint:true});
}
export async function noClobber(path:string){
  try{await lstat(path);throw new Problem("exists");}
  catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
}
async function unstage(files:Stage[]){
  let complete=true;
  for(const item of files){
    try{
      const now=await lstat(item.path,{bigint:true});
      if(id(item.identity,now)&&now.isFile()&&!now.isSymbolicLink())await unlink(item.path);
      else complete=false;
    }catch{complete=false;}
  }
  check(complete,"unsafe");
}

// A retry can refer only to the exact bytes we published. Do not silently
// copy a newly created file, a link, or changes made since the transfer.
export async function recheckSaved(batch:SavedBatch,guard:()=>void):Promise<Contents>{
  guard();
  const roots=batch.roots??batch.files.map(x=>x.path);
  const directories=batch.directories??[];
  check(roots.length>0&&roots.length<=16&&batch.files.length+directories.length<=1024);
  const folder=dirname(roots[0]);
  const parents=new Map([[folder,batch.parent]]);
  const children=new Map<string,Set<string>>();
  for(const item of [...directories,...batch.files]){
    const base=dirname(item.path);
    check(parents.has(base),"unsafe");
    if(!children.has(base))children.set(base,new Set());
    children.get(base)!.add(basename(item.path));
    if(item.identity.isDirectory())parents.set(item.path,item.identity);
  }
  check(roots.length===children.get(folder)?.size&&roots.every(p=>dirname(p)===folder&&
    children.get(folder)!.has(basename(p))),"unsafe");
  async function verifyTree(){
    for(const [path,identity] of parents){
      guard();
      check(id(identity,await localDirectory(path)),"unsafe");
      if(path===folder)continue;
      // A directory clipboard entry would include any files added later.
      const remaining=new Set(children.get(path));
      for await(const entry of await opendir(path)){
        guard();
        check(remaining.delete(entry.name),"changed");
      }
      check(!remaining.size,"changed");
    }
  }
  await verifyTree();
  check(id(batch.parent,await localDirectory(folder)),"unsafe");
  const buffer=Buffer.alloc(chunk);
  try{
    for(const {path,identity,digest} of batch.files){
      guard();
      const same=(st:BigIntStats)=>st.isFile()&&!st.isSymbolicLink()&&st.nlink===1n&&id(identity,st)&&
        st.size===identity.size&&st.mtimeNs===identity.mtimeNs;
      check(id(parents.get(dirname(path))!,await localDirectory(dirname(path)))&&
        same(await lstat(path,{bigint:true})),"changed");
      const fd=await open(path,"r");
      try{
        check(same(await fd.stat({bigint:true})),"changed");
        const actual=createHash("sha256");
        let remaining=Number(identity.size);
        while(remaining){
          guard();
          const {bytesRead:n}=await fd.read(buffer,0,Math.min(chunk,remaining),null);
          check(n>0,"changed");
          actual.update(buffer.subarray(0,n));
          remaining-=n;
        }
        check(actual.digest().equals(digest)&&same(await fd.stat({bigint:true})),"changed");
      }finally{await fd.close();}
    }
    await verifyTree();
    for(const {path,identity} of batch.files){
      const now=await lstat(path,{bigint:true});
      check(now.isFile()&&!now.isSymbolicLink()&&now.nlink===1n&&id(identity,now)&&now.size===identity.size&&
        now.mtimeNs===identity.mtimeNs,"changed");
    }
    guard();
    return {kind:"files",paths:roots};
  }finally{buffer.fill(0);}
}

export async function putText(h:Hooks,value:string){
  const data=Buffer.from(plain(value));
  try{
    await session(h,async p=>{
      await send(p,{op:"put",owner:h.owner,shell:h.shell,length:data.length});
      await p.write(data);
      check((await answer(p)).paste===true);
      active(h);
      check(h.chord("v"),"focus");
    });
  }finally{data.fill(0);}
}

export async function upload(h:Hooks,paths:string[],clipboard:boolean){
  check(Array.isArray(paths)&&paths.length>0&&paths.length<=16,"limit");
  const files:{fd:FileHandle,before:BigIntStats}[]=[];
  const rows:Row[]=[];
  try{
    for(const path of paths){
      active(h);
      check(typeof path==="string"&&normalize(path)===path&&/^[A-Za-z]:\\/.test(path)&&
        !path.slice(2).includes(":"),"unsafe");
      await localDirectory(dirname(path));
      const before=await lstat(path,{bigint:true});
      check(!before.isSymbolicLink()&&before.isFile(),"unsafe");
      const fd=await open(path,"r");
      files.push({fd,before});
      check(id(before,await fd.stat({bigint:true})),"changed");
      rows.push({name:basename(path).normalize("NFC"),size:Number(before.size)});
    }
    const total=validate(rows);
    return await session(h,async p=>{
      await send(p,{op:"upload",owner:h.owner,shell:h.shell,files:rows,clipboard});
      check((await answer(p)).ready===true);
      let done=0;
      for(const {fd,before} of files){
        const digest=createHash("sha256");
        let left=Number(before.size);
        while(left){
          active(h);
          const buf=Buffer.allocUnsafe(Math.min(left,chunk));
          const {bytesRead:n}=await fd.read(buf);
          check(n>0,"changed");
          left-=n;
          const bytes=buf.subarray(0,n);
          digest.update(bytes);
          await p.write(bytes);
          done+=n;h.progress?.(done,total);
        }
        const after=await fd.stat({bigint:true});
        check(before.size===after.size&&before.mtimeNs===after.mtimeNs,"changed");
        await p.write(digest.digest());
      }
      check((await answer(p)).verified===true);
      active(h);
      await send(p,{publish:true});
      check((await answer(p)).done===files.length,"integrity");
      return {count:files.length,total};
    });
  }finally{await Promise.allSettled(files.map(x=>x.fd.close()));}
}

async function download(h:Hooks,p:Peer,rows:Row[]):Promise<Contents>{
  const total=validate(rows);
  active(h);
  const folder=await h.choose(rows.length,total);
  check(folder,"cancelled");
  active(h);
  const parent=await localDirectory(folder);
  const targets=rows.map(row=>join(folder,row.name));
  for(const path of targets)await noClobber(path);
  const staged:Stage[]=[],saved:SavedBatch["files"]=[],digests:Buffer[]=[];
  let keep=false,done=0;
  try{
    await send(p,{read:true});
    for(const row of rows){
      active(h);
      const path=join(folder,".passport-"+randomUUID()+".part");
      const f=await open(path,"wx");
      try{
        staged.push({path,identity:await f.stat({bigint:true})});
        let left=row.size;
        const digest=createHash("sha256");
        while(left){
          active(h);
          const block=await p.read(Math.min(left,chunk));
          digest.update(block);
          await f.writeFile(block);
          left-=block.length;
          done+=block.length;h.progress?.(done,total);
        }
        const verified=digest.digest();
        check(verified.equals(await p.read(32)),"integrity");
        digests.push(verified);
        await f.sync();
        const complete=await f.stat({bigint:true});
        check(complete.size===BigInt(row.size),"integrity");
        staged[staged.length-1].identity=complete;
      }finally{await f.close();}
    }
    check((await answer(p)).done===rows.length,"integrity");
    active(h);
    check(id(parent,await localDirectory(folder)),"unsafe");
    for(const [i,item] of staged.entries()){
      active(h);
      check(id(item.identity,await lstat(item.path,{bigint:true})),"unsafe");
      const path=targets[i];
      await link(item.path,path);
      saved.push({path,identity:item.identity,digest:digests[i]});
      const published=await lstat(path,{bigint:true});
      check(id(item.identity,published)&&published.size===item.identity.size,"unsafe");
      // Windows may finalize mtime at close. Record the published name.
      saved[i].identity=published;
    }
    keep=true;
  }finally{
    await unstage(keep?staged:[...staged,...saved]);
  }
  h.saved?.({parent,files:saved});
  return {kind:"files",paths:targets};
}

export function take(h:Hooks,selection:boolean):Promise<Contents>{
  return session(h,async p=>{
    await send(p,{op:selection?"copy":"receive",owner:h.owner,shell:h.shell});
    if(selection){
      check((await answer(p)).armed===true);
      active(h);
      check(h.chord("c"),"focus");
    }
    const reply=await answer(p);
    if(reply.files)return download(h,p,reply.files);
    check(selection&&Number.isSafeInteger(reply.length)&&reply.length>0&&reply.length<=1048576,"limit");
    const data=await p.read(reply.length);
    try{
      active(h);
      return {kind:"text",text:decodeText(data)};
    }finally{data.fill(0);}
  });
}
