import {spawn,type ChildProcessByStdio} from "node:child_process";
import type {Readable,Writable} from "node:stream";
import {join} from "node:path";
import {readFileSync} from "node:fs";
import {isIP} from "node:net";

// Neither file names nor clipboard values are shell arguments. The Python
// bootstrap is a fixed helper loaded from the isolated build over stdin.
export async function peer(root:string,window:boolean,trial:string|undefined,signal:AbortSignal,record?:(pid:number)=>void){
  const {PASSPORT_LAB_IP:ip,PASSPORT_LAB_USER:user}=process.env;
  if(!ip||isIP(ip)!==4||!ip.startsWith("192.168.")||!user||!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,62}$/.test(user)||
     (window&&!trial)||trial!==undefined&&!/^[0-9a-f]{32}$/.test(trial)||process.platform!=="win32")throw Error("target");
  // A separate opt-in test uses real OS clipboards but keeps the transaction
  // confined to the same fresh, private trial directory as the isolated test.
  const shell=process.env.PASSPORT_LAB_SHELL_PROBE;
  if(shell&&(!trial||trial!==shell||process.env.PASSPORT_LAB_CONTROL_PROBE))throw Error("probe");
  const source=Buffer.concat(["mac-kit-90.py",...(shell?["shell-91.py"]:[]),
    ...(window?["control-window-90.py"]:["tree-93.py","transfer-90.py"])]
    .flatMap(name=>[readFileSync(join(root,"stream",name)),Buffer.from("\n")]));
  if(source.length>65536)throw Error("source");
  signal.throwIfAborted();
  const p=spawn(join(process.env.SystemRoot!,"System32","OpenSSH","ssh.exe"),[
    "-T","-o","BatchMode=yes","-o","ConnectTimeout=6","-o","ConnectionAttempts=1",
    "-o","StrictHostKeyChecking=yes","-o","UpdateHostKeys=no","-o","ForwardAgent=no",
    "-o","ClearAllForwardings=yes","-o","ServerAliveInterval=8","-o","ServerAliveCountMax=2",
    "-o","HostName="+ip,"-l",user,"mac-mini-m4",
    "exec /usr/bin/python3 -IBu -c 'import sys;exec(compile(sys.stdin.buffer.read("+source.length+"),\"<lab>\",\"exec\"))'"
  ],{stdio:["pipe","pipe","ignore"],windowsHide:true,cwd:root});
  return attachPipe(p,source,trial,signal,record);
}

// A transport interruption is distinct from malformed replies, a local
// file error, focus loss and cancellation. Only transfers with a verified
// checkpoint can reopen the channel, never a keyboard or text operation.
function interrupted(){return Object.assign(Error("transport closed"),{code:"LAB_CLOSED"});}
export async function attachPipe(p:ChildProcessByStdio<Writable,Readable,null>,source:Buffer,
    trial:string|undefined,signal:AbortSignal,record?:(pid:number)=>void){
  const ended=new Promise<number|null>(resolve=>p.once("close",resolve));
  const parts=p.stdout[Symbol.asyncIterator]();
  let cancellable=false,exited=false,stopping=false;
  let closing:ReturnType<typeof setTimeout>|undefined;
  const kill=()=>{
    p.stdout.destroy();p.stdin.destroy();
    if(p.exitCode===null&&!p.killed)p.kill();
  };
  const timeout=setTimeout(kill,135000);
  async function discard(){
    try{while(!(await parts.next()).done){/* release pipe backpressure */}}
    catch{/* already disconnected */}
    finally{p.stdout.destroy();}
  }
  const stop=()=>{
    if(stopping)return;
    stopping=true;
    if(!exited)closing=setTimeout(kill,3500);
    if(!p.stdin.destroyed&&!p.stdin.writableEnded){
      if(cancellable)p.stdin.end('{"cancel":true}\n');
      else p.stdin.end();
    }
    // Closing stdout prematurely can make an explicit cancellation look
    // like a link loss just as the helper reports a disk operation. Drain
    // this iterator until the helper can read the cancel and clean up.
    if(cancellable&&!exited)void discard();
    else p.stdout.destroy();
  };
  signal.addEventListener("abort",stop,{once:true});
  p.once("error",stop);
  p.stdin.on("error",()=>{});
  p.once("close",()=>{
    exited=true;clearTimeout(timeout);clearTimeout(closing);signal.removeEventListener("abort",stop);
  });
  let rest:Buffer=Buffer.alloc(0);
  async function write(value:string|Buffer){
    signal.throwIfAborted();
    if(p.stdin.destroyed||!p.stdin.writable)throw interrupted();
    await new Promise<void>((resolve,reject)=>{
      const fail=()=>finish(true);
      const finish=(failed:boolean)=>{
        p.stdin.off("close",fail);signal.removeEventListener("abort",fail);
        if(failed)reject(interrupted());else resolve();
      };
      signal.addEventListener("abort",fail,{once:true});
      p.stdin.once("close",fail);
      p.stdin.write(value,e=>finish(!!e));
    });
    if(!exited)timeout.refresh();
  }
  async function next(){
    const chunk=await parts.next().catch(()=>{throw interrupted();});
    if(chunk.done||!(chunk.value instanceof Buffer))throw interrupted();
    if(!exited)timeout.refresh();
    rest=chunk.value;
  }
  async function read(n:number){
    if(!Number.isSafeInteger(n)||n<0||n>1048576)throw Error("length");
    const output=Buffer.alloc(n);
    for(let off=0;off<n;){
      signal.throwIfAborted();
      if(!rest.length)await next();
      const count=rest.copy(output,off,0,n-off);
      rest=rest.subarray(count);
      off+=count;
    }
    return output;
  }
  async function line(){
    const pieces:Buffer[]=[];
    let length=0;
    for(;;){
      if(!rest.length)await next();
      const nl=rest.indexOf(10);
      const part=nl<0?rest:rest.subarray(0,nl);
      length+=part.length;
      if(length>65536)throw Error("header");
      pieces.push(part);
      rest=rest.subarray(nl<0?rest.length:nl+1);
      if(nl>=0)return JSON.parse(Buffer.concat(pieces).toString("utf8"));
    }
  }
  async function close(){
    stop();
    return ended;
  }
  try{
    await write(source);
    const {peer:pid}=await line();
    if(!Number.isSafeInteger(pid)||pid<2)throw Error("pid");
    record?.(pid);
    await write((trial??"user")+"\n");
    return {read,write,line,close,pid,cancelOnClose:(enabled:boolean)=>{cancellable=enabled;}};
  }catch(e){await close();throw e;}
}
