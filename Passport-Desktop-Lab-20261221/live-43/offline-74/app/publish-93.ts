// All writes go to exclusive temporary files in the approved directory.
// Publish complete files with no-replace links, including after a resume.
// Never recurse over an unknown directory when cleaning up a failed batch.
import {link,lstat,mkdir,open,opendir,rmdir,statfs,unlink,type FileHandle} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {dirname,join} from "node:path";
import {active,answer,check,id,localDirectory,noClobber,Problem,type Contents,type Hooks,type Peer,
  type SavedBatch,type Stage} from "./transfer-90";
import {blockSize,hash,type Plan} from "./manifest-93";

export async function reserve(h:Hooks,plan:Plan){
  active(h);
  const selected=await h.choose(plan.roots.length,plan.total);
  check(selected,"cancelled");
  const folder:string=selected;
  active(h);
  const parent=await localDirectory(folder);
  check(folder.length+53<=247,"pathLimit");
  const targets=plan.paths.map(name=>join(folder,name));
  check(targets.every(path=>path.length<=247),"pathLimit");
  const parents=new Map([[folder,parent]]);
  async function guard(dir:string){
    const st=parents.get(dir);
    check(st&&id(st,await localDirectory(dir)),"unsafe");
  }
  for(const i of plan.roots)await noClobber(targets[i]);
  const volume=await statfs(folder,{bigint:true});
  check(volume.bavail*volume.bsize>=BigInt(plan.total),"space");
  const staged:Stage[]=[],published:SavedBatch["files"]=[],directories:Stage[]=[];
  const prefix=hash(),digests:Buffer[]=[];
  const roots=plan.roots.map(i=>targets[i]);
  const children=new Map<string,Set<string>>();
  for(const path of targets){
    const base=dirname(path);
    if(!children.has(base))children.set(base,new Set());
    children.get(base)!.add(path);
  }
  let file:FileHandle|undefined;
  // Keep a small, fixed number of unpublished handles. Flush each one,
  // then close and check all of them before proceeding to publication.
  const pending:{fd:FileHandle,item:Stage,size:number}[]=[];
  async function flush(){
    const results=await Promise.allSettled(pending.splice(0).map(async({fd,item,size})=>{
      try{await fd.sync();}
      finally{await fd.close();}
      const st=await lstat(item.path,{bigint:true});
      check(id(item.identity,st)&&st.isFile()&&!st.isSymbolicLink()&&st.size===BigInt(size)&&st.nlink===1n,"integrity");
      item.identity=st;
    }));
    for(const result of results)if(result.status==="rejected")throw result.reason;
  }
  let within=0,done=0,current=hash(),committed=false;
  const checkpoint=()=>({offset:done,prefix:prefix.copy().digest("hex")});
  async function receive(p:Peer){
    while(digests.length<plan.files.length){
      active(h);
      const row=plan.rows[plan.files[digests.length]];
      if(!file){
        await guard(folder);
        const path=join(folder,".passport-"+randomUUID()+".part");
        file=await open(path,"wx+",0o600);
        staged.push({path,identity:await file.stat({bigint:true})});
      }
      while(within<row.size){
        active(h);
        const n=(await answer(p)).block;
        check(Number.isSafeInteger(n)&&n>0&&n<=Math.min(row.size-within,blockSize),"integrity");
        const block=await p.read(n);
        try{
          check(block.length===n,"integrity");
          active(h);
          let off=0;
          while(off<n){
            const out=await file.write(block,off,n-off,within+off);
            check(out.bytesWritten>0,"space");
            off+=out.bytesWritten;
          }
          prefix.update(block);current.update(block);
          within+=n;done+=n;
          h.progress?.(done,plan.total);
        }finally{block.fill(0);}
      }
      pending.push({fd:file,item:staged.at(-1)!,size:row.size});
      file=undefined;
      digests.push(current.digest());
      within=0;current=hash();
      if(pending.length===16)await flush();
    }
    await flush();
    check((await answer(p)).hashes===digests.length,"integrity");
    if(digests.length)check((await p.read(32*digests.length)).equals(Buffer.concat(digests)),"integrity");
  }
  // Check the name and open handle on both sides of the read. A file
  // edited after linking can have the same inode, byte count and mtime.
  async function verifyBytes(item:Stage,expected:Buffer,links:bigint,buffer:Buffer,rollback=false){
    const {path,identity}=item;
    const checkFile=async()=>{
      await guard(dirname(path));
      const st=await lstat(path,{bigint:true});
      check(st.isFile()&&!st.isSymbolicLink()&&id(identity,st)&&st.nlink===links&&
        st.size===identity.size&&st.mtimeNs===identity.mtimeNs&&st.ctimeNs===identity.ctimeNs,"integrity");
    };
    await checkFile();
    const fd=await open(path,"r");
    try{
      check(id(identity,await fd.stat({bigint:true})),"unsafe");
      const digest=hash();
      for(let left=Number(identity.size);left>0;){
        if(!rollback)active(h);
        const {bytesRead}=await fd.read(buffer,0,Math.min(left,buffer.length),null);
        check(bytesRead>0,"integrity");
        digest.update(buffer.subarray(0,bytesRead));left-=bytesRead;
      }
      check(digest.digest().equals(expected),"integrity");
    }finally{await fd.close();}
    await checkFile();
  }
  async function publish():Promise<Contents>{
    check(!file&&digests.length===plan.files.length&&done===plan.total,"integrity");
    active(h);
    await guard(folder);
    // A file could have been modified in place while another was in flight.
    // Rehash on disk, including bytes received before a channel interruption.
    const buffer=Buffer.alloc(blockSize);
    try{
      for(const [i,item] of staged.entries()){
        active(h);
        h.phase?.("checkingFiles",i+1,staged.length);
        await verifyBytes(item,digests[i],1n,buffer);
      }
    }finally{buffer.fill(0);}
    for(const [i,row] of plan.rows.entries()){
      active(h);
      h.phase?.("publishing",i+1,plan.rows.length);
      const path=targets[i];
      await guard(dirname(path));
      if(row.directory){
        await mkdir(path,{mode:0o700});
        const identity=await localDirectory(path);
        directories.push({path,identity});
        parents.set(path,identity);
        continue;
      }
      const index=published.length;
      const item=staged[index];
      await guard(folder);
      const st=await lstat(item.path,{bigint:true});
      check(id(item.identity,st)&&st.isFile()&&!st.isSymbolicLink()&&st.nlink===1n&&
        st.size===item.identity.size&&st.mtimeNs===item.identity.mtimeNs,"unsafe");
      active(h);
      await link(item.path,path);
      const saved={path,identity:item.identity,digest:digests[index]};
      published.push(saved);
      const now=await lstat(path,{bigint:true});
      check(id(item.identity,now)&&now.isFile()&&!now.isSymbolicLink()&&now.nlink===2n&&
        now.size===item.identity.size&&now.mtimeNs===item.identity.mtimeNs,"unsafe");
      saved.identity=now;
    }
    // Check the linked contents, then the whole directory membership,
    // before letting a receiving app use those names.
    try{
      for(const item of published){
        active(h);
        await verifyBytes(item,item.digest,2n,buffer);
      }
    }finally{buffer.fill(0);}
    await verifyNames();
    active(h);
    committed=true;
    h.saved?.({parent,files:published,directories,roots});
    return {kind:"files",paths:roots};
  }
  async function verifyNames(){
    for(const dir of directories){
      active(h);
      await guard(dir.path);
      const remaining=new Set(children.get(dir.path));
      for await(const entry of await opendir(dir.path)){
        check(remaining.delete(join(dir.path,entry.name)),"treeChanged");
      }
      check(!remaining.size,"treeChanged");
    }
    for(const {path,identity} of published){
      const now=await lstat(path,{bigint:true});
      check(now.isFile()&&!now.isSymbolicLink()&&now.nlink===2n&&id(identity,now)&&
        identity.size===now.size&&identity.mtimeNs===now.mtimeNs&&identity.ctimeNs===now.ctimeNs,"treeChanged");
    }
  }
  async function cleanup(){
    let failed=false;
    if(file)try{await file.close();}catch{failed=true;}
    const closed=await Promise.allSettled(pending.splice(0).map(row=>row.fd.close()));
    if(closed.some(r=>r.status==="rejected"))failed=true;
    const remove=async({path,identity}:Stage,directory=false)=>{
      try{
        await guard(dirname(path));
        const st=await lstat(path,{bigint:true});
        check(id(identity,st)&&!st.isSymbolicLink()&&(directory?st.isDirectory():st.isFile()),"unsafe");
        if(directory)await rmdir(path);
        else await unlink(path);
      }catch(err){if((err as NodeJS.ErrnoException).code!=="ENOENT")failed=true;}
    };
    if(!committed){
      // Keep both names until verification is complete. Removing the
      // staging link first changes the visible file's link count and ctime.
      const buffer=Buffer.alloc(blockSize);
      try{
        for(const item of published){
          try{
            await verifyBytes(item,item.digest,2n,buffer,true);
            await unlink(item.path);
          }catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")failed=true;}
        }
      }finally{buffer.fill(0);}
      for(const d of [...directories].reverse())await remove(d,true);
    }
    for(const f of staged)await remove(f);
    if(failed)throw new Problem("cleanup");
  }
  return {checkpoint,receive,publish,cleanup};
}
