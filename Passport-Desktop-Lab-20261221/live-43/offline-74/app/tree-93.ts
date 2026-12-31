// A resume belongs to one gesture and one live control session. Reopen only
// the file channel. Never repeat Cmd+C, paste, a picker, or the commit step.
import {randomUUID} from "node:crypto";
import {lstat,open} from "node:fs/promises";
import {dirname} from "node:path";
import {active,answer,check,decodeText,id,localDirectory,Problem,send,session,
  type Contents,type Hooks,type Peer} from "./transfer-90";
import {blockSize,hash,inspectSources,manifest,maxRows,unchanged,type Row} from "./manifest-93";
import {reserve} from "./publish-93";

type Lease={ticket:string,binding:string,change:number};
const delays=[350,1500,3500,6200];
const hex=(value:unknown):value is string=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
function pause(h:Hooks,ms:number){
  active(h);
  return new Promise<void>((resolve,reject)=>{
    const done=()=>{h.signal.removeEventListener("abort",cancel);resolve();};
    const timer=setTimeout(done,ms);
    const cancel=()=>{clearTimeout(timer);reject(new Problem("cancelled"));};
    h.signal.addEventListener("abort",cancel,{once:true});
  });
}
function guard(h:Hooks){
  active(h);
  check(!h.shell&&!h.trial&&!h.owner,"invalid");
}
async function repeat<T>(h:Hooks,resumable:()=>boolean,run:(p:Peer)=>Promise<T>){
  for(let attempt=0;;attempt++){
    guard(h);
    try{return await session(h,run);}
    catch(error){
      if(error instanceof Problem&&(error.code==="uncertain"||error.code==="cleanup"))throw error;
      active(h);
      if((error as NodeJS.ErrnoException)?.code!=="LAB_CLOSED"||!resumable()||attempt>=delays.length)throw error;
      h.retry?.(attempt+1);
      await pause(h,delays[attempt]);
    }
  }
}
async function packet(p:Peer,header:object,data:Buffer){
  const block=Buffer.concat([Buffer.from(JSON.stringify(header)+"\n"),data]);
  try{await p.write(block);}finally{block.fill(0);}
}
export async function sendTree(h:Hooks,paths:string[],clipboard:boolean){
  guard(h);
  const {entries,plan,verify}=await inspectSources(h,paths);
  let lease:Lease|undefined,publishing=false;
  const buffer=Buffer.alloc(blockSize);
  try{
    return await repeat(h,()=>!!lease&&!publishing,async p=>{
      const ticket=randomUUID().replaceAll("-","");
      await send(p,{op:"treePut",ticket,resume:lease,clipboard,count:plan.rows.length});
      // One bounded line per component, batched in a single pipe write.
      await p.write(plan.rows.map(row=>JSON.stringify(row)+"\n").join(""));
      const reply=await answer(p);
      if(lease&&reply.waiting===true)throw Object.assign(Error("checkpoint pending"),{code:"LAB_CLOSED"});
      const {binding,change,offset,prefix}=reply;
      check(reply.ready===true&&hex(binding)&&Number.isSafeInteger(change)&&change>=0&&hex(prefix)&&
        Number.isSafeInteger(offset)&&offset>=0&&offset<=plan.total);
      check(lease?change===lease.change:offset===0,"treeChanged");
      lease={ticket,binding,change};
      p.cancelOnClose(true);
      const hashes:Buffer[]=[];
      const prior=hash();
      let done=0;
      const resume=()=>{
        check(prior.digest("hex")===prefix,"integrity");
        h.progress?.(done,plan.total);
      };
      if(offset===0)resume();
      for(const i of plan.files){
        active(h);
        const {identity,path}=entries[i];
        const parent=plan.rows[i].parent;
        const dir=await localDirectory(dirname(path));
        check(parent<0||id(dir,entries[parent].identity),"treeChanged");
        check(unchanged(identity,await lstat(path,{bigint:true})),"treeChanged");
        const fd=await open(path,"r");
        const digest=hash();
        try{
          check(unchanged(identity,await fd.stat({bigint:true})),"treeChanged");
          for(let left=plan.rows[i].size;left>0;){
            active(h);
            const skip=done<offset;
            const n=Math.min(blockSize,left,skip?offset-done:blockSize);
            const {bytesRead}=await fd.read(buffer,0,n,null);
            check(bytesRead>0,"treeChanged");
            active(h);
            const bytes=buffer.subarray(0,bytesRead);
            digest.update(bytes);
            if(skip)prior.update(bytes);
            else await packet(p,{block:bytesRead},bytes);
            done+=bytesRead;left-=bytesRead;
            if(skip&&done===offset)resume();
            if(!skip)h.progress?.(done,plan.total);
          }
          check(unchanged(identity,await fd.stat({bigint:true})),"treeChanged");
          hashes.push(digest.digest());
        }finally{await fd.close();}
      }
      await verify();
      check(done===plan.total,"integrity");
      h.phase?.("checkingFiles",0,hashes.length);
      await packet(p,{hashes:hashes.length},Buffer.concat(hashes));
      let complete=0,count=0;
      for(;;){
        active(h);
        const ack=await answer(p);
        if(ack.verified===true){
          check(complete===hashes.length&&ack.checking===undefined,"integrity");
          break;
        }
        const n=ack.checking;
        check(Number.isSafeInteger(n)&&n>=complete&&n<=hashes.length&&++count<=3602,"integrity");
        if(n>complete)h.phase?.("checkingFiles",n,hashes.length);
        complete=n;
        active(h);
        await send(p,{proceed:true});
      }
      await verify();
      active(h);
      // A lost final receipt is ambiguous. Never send a second publication.
      h.phase?.("publishing",0,plan.rows.length);
      active(h);
      publishing=true;
      p.cancelOnClose(false);
      let result;
      try{
        await send(p,{publish:true});
        result=await answer(p);
      }catch(error){
        // After sending commit, local cancellation is not evidence of
        // rollback. Trust only a validated rejection from the helper.
        if(error instanceof Problem&&error.code!=="invalid")throw error;
        throw new Problem("uncertain");
      }
      check(result.done===plan.roots.length&&typeof result.copied==="boolean","uncertain");
      return {count:result.done as number,total:plan.total,copied:result.copied as boolean};
    });
  }catch(err){
    if(publishing&&!(err instanceof Problem))throw new Problem("uncertain");
    throw err;
  }finally{buffer.fill(0);}
}

export async function receiveTree(h:Hooks,selection:boolean):Promise<Contents>{
  guard(h);
  let stamp="",signature="";
  let target:Awaited<ReturnType<typeof reserve>>|undefined;
  try{
    return await repeat(h,()=>!!target,async p=>{
      if(target)await send(p,{op:"treeGet",stamp});
      else{
        await send(p,{op:selection?"treeCopy":"treeGet"});
        if(selection){
          check((await answer(p)).armed===true);
          active(h);
          check(h.chord("c"),"focus");
        }
      }
      const reply=await answer(p);
      if(reply.length!==undefined){
        check(!target&&selection&&Number.isSafeInteger(reply.length)&&reply.length>0&&reply.length<=1048576,"limit");
        const data=await p.read(reply.length);
        try{
          active(h);
          return {kind:"text" as const,text:decodeText(data)};
        }finally{data.fill(0);}
      }
      check(hex(reply.stamp)&&Number.isSafeInteger(reply.tree)&&reply.tree>0&&reply.tree<=maxRows,"treeLimit");
      const rows:Row[]=[];
      for(let i=0;i<reply.tree;i++){
        active(h);
        rows.push((await answer(p)).row);
        h.phase?.("listing",i+1,reply.tree);
      }
      const plan=manifest(rows);
      if(target)check(stamp===reply.stamp&&signature===plan.signature,"treeChanged");
      else{
        stamp=reply.stamp;signature=plan.signature;
        target=await reserve(h,plan);
      }
      active(h);
      await send(p,{read:true,...target.checkpoint()});
      check((await answer(p)).accepted===true);
      await target.receive(p);
      check((await answer(p)).done===plan.roots.length,"integrity");
      return target.publish();
    });
  }finally{await target?.cleanup();}
}
