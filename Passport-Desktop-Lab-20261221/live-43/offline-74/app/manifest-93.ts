// Only base names and backward directory indexes cross the wire. No raw
// client path is interpreted by the peer. Both ends enforce the same limits.
import {createHash} from "node:crypto";
import {lstat,opendir,realpath} from "node:fs/promises";
import {basename,dirname,join,normalize,parse} from "node:path";
import {active,check,id,localDirectory,validate,type Hooks,type Stage} from "./transfer-90";
import type {BigIntStats} from "node:fs";

export type Row={name:string,parent:number,directory:boolean,size:number};
export type Plan={rows:Row[],roots:number[],paths:string[],files:number[],total:number,signature:string};
export const maxRows=1024;
export const maxBytes=4*1024**3;
export const blockSize=256*1024;
export const hash=()=>createHash("sha256");
export function component(name:string){
  check(typeof name==="string");
  check(!name.startsWith("."),"hidden");
  // Apply the clipboard file-name policy to every component, including
  // directories. A directory is never allowed to introduce a path syntax.
  validate([{name,size:0}]);
  check(!/^(?:CONIN\$|CONOUT\$) *(?:\.|$)/i.test(name),"unsafe");
  return name;
}
export function manifest(input:Row[]):Plan{
  check(Array.isArray(input)&&input.length>=1&&input.length<=maxRows,"treeLimit");
  const seen=new Set<string>();
  const rows:Row[]=[],files:number[]=[],roots:number[]=[],depth:number[]=[],paths:string[]=[];
  const digest=hash();
  let total=0;
  for(const [i,item] of input.entries()){
    check(item&&typeof item==="object"&&!Array.isArray(item)&&Object.keys(item).length===4&&
      ["name","size","parent","directory"].every(k=>Object.hasOwn(item,k)));
    const {parent,directory,size,name}=item;
    check(Number.isSafeInteger(parent)&&parent>=-1&&parent<i&&(parent<0||rows[parent].directory),"unsafe");
    check(typeof directory==="boolean"&&Number.isSafeInteger(size)&&size>=0&&(!directory||size===0));
    // Use the same locale-independent key on both sides, including
    // dotless i and the two spellings of the German sharp s.
    const key=parent+"/"+component(name).toLowerCase().toUpperCase().normalize("NFC");
    check(!seen.has(key),"exists");seen.add(key);
    if(parent<0)roots.push(i);
    if(!directory)files.push(i);
    depth.push(parent<0?1:depth[parent]+1);
    paths.push(parent<0?name:join(paths[parent],name));
    total+=size;
    check(roots.length<=16&&depth[i]<=16&&total<=maxBytes,"treeLimit");
    check(Buffer.byteLength(paths[i])<=1024,"pathLimit");
    rows.push({name,parent,directory,size});
    digest.update(JSON.stringify(rows[i])+"\n");
  }
  return {rows,roots,paths,files,total,signature:digest.digest("hex")};
}
const metadata=(name:string)=>[".ds_store","thumbs.db","desktop.ini"].includes(name.toLowerCase());
export function unchanged(before:BigIntStats,now:BigIntStats){
  return id(before,now)&&!now.isSymbolicLink()&&before.isDirectory()===now.isDirectory()&&
    before.isFile()===now.isFile()&&before.size===now.size&&before.mtimeNs===now.mtimeNs&&
    before.ctimeNs===now.ctimeNs&&before.nlink===now.nlink;
}
export async function inspectSources(h:Hooks,paths:string[]){
  check(Array.isArray(paths)&&paths.length>0&&paths.length<=16,"treeLimit");
  const rows:Row[]=[],entries:Stage[]=[],seen=new Set<string>();
  let total=0;
  async function visit(path:string,parent:number,level:number){
    active(h);
    check(level<=16,"treeLimit");
    check(typeof path==="string"&&normalize(path)===path&&/^[A-Za-z]:\\/.test(path)&&
      !path.slice(2).includes(":")&&parse(path).root!==path&&!path.endsWith("\\"),"unsafe");
    check(path.length<=247,"pathLimit");
    await localDirectory(dirname(path));
    const st=await lstat(path,{bigint:true});
    const directory=st.isDirectory(),raw=basename(path);
    check(!st.isSymbolicLink()&&(directory||st.isFile()&&st.nlink===1n)&&st.ino!==0n,"unsafe");
    if(parent>=0&&!directory&&metadata(raw))return;
    const name=component(raw.normalize("NFC"));
    const key=st.dev+"/"+st.ino;
    check(!seen.has(key),"exists");
    seen.add(key);
    const size=directory?0:Number(st.size);
    total+=size;
    check(rows.length<maxRows&&total<=maxBytes,"treeLimit");
    const i=rows.length;
    rows.push({name,parent,directory,size});
    entries.push({path,identity:st});
    h.phase?.("listing",rows.length);
    if(directory){
      check(id(st,await localDirectory(path)),"unsafe");
      const children:string[]=[];
      for await(const entry of await opendir(path)){
        active(h);
        check(children.length<maxRows+3,"treeLimit");
        children.push(entry.name);
      }
      children.sort();
      for(const child of children)await visit(join(path,child),i,level+1);
      check(unchanged(st,await lstat(path,{bigint:true})),"treeChanged");
    }else check((await realpath(path)).toLowerCase()===path.toLowerCase(),"unsafe");
  }
  for(const path of paths)await visit(path,-1,1);
  const plan=manifest(rows);
  async function verify(){
    for(const {path,identity} of entries){
      active(h);
      check(unchanged(identity,await lstat(path,{bigint:true})),"treeChanged");
    }
  }
  return {plan,entries,verify};
}
