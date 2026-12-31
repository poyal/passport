import {spawn} from "node:child_process";
import {join} from "node:path";
import {plain,Problem,type Contents} from "./transfer-90";

// Never read the system clipboard in the private control fixture. A missing
// revision prevents publication, but must not abort a valid file download.
export function clipboardRevision(root:string):number{
  if(process.env.PASSPORT_LAB_CONTROL_PROBE||process.env.PASSPORT_LAB_SHELL_PROBE||
     process.env.PASSPORT_LAB_SOURCE!=="apple-preview"||process.env.PASSPORT_LAB_MANUAL!=="1"||
     process.env.PASSPORT_LAB_CONTROL_OFFER!=="1")return 0;
  try{return require(join(root,"bin","slot.node")).clipboardRevision();}
  catch{return 0;}
}

// Use a private stdin/stdout pipe. Never place clipboard data or paths on
// the command line or propagate PowerShell output as a diagnostic.
export async function windowsBoard(root:string,op:"read"|"write",data:Contents|undefined,trial:string|undefined,
    signal:AbortSignal,sequence?:number):Promise<Contents|undefined>{
  signal.throwIfAborted();
  // The STA helper can take time to start. Never read a clipboard
  // that replaced the one selected by this explicit paste gesture.
  const guarded=!trial;
  if(guarded!==(sequence!==undefined)||trial&&process.env.PASSPORT_LAB_SHELL_PROBE)
    throw new Problem("invalid");
  if(sequence!==undefined&&(!Number.isSafeInteger(sequence)||sequence<=0||sequence>0xffffffff))
    throw new Problem("clipboard");
  if((process.env.PASSPORT_LAB_CONTROL_PROBE||undefined)!==trial||
      trial&&!/^[a-f0-9]{32}$/.test(trial)||!!data!==!!(trial||op==="write"))
    throw new Problem("invalid");
  if(data?.kind==="text")plain(data.text);
  if(data?.kind==="files"&&(data.paths.length>16||!data.paths.length))throw new Problem("limit");
  const child=spawn(join(process.env.ProgramFiles!,"PowerShell","7","pwsh.exe"),
    ["-NoProfile","-Sta","-NonInteractive","-File",join(root,"stream","windows-board-90.ps1")],
    {cwd:root,windowsHide:true,stdio:["pipe","pipe","ignore"],signal,timeout:8000,
      env:{...process.env,POWERSHELL_TELEMETRY_OPTOUT:"1"}});
  const done=new Promise<number|null>(resolve=>child.once("close",resolve));
  child.on("error",()=>{});
  child.stdin.on("error",()=>{});
  child.stdin.end(JSON.stringify({op,private:!!trial,data,sequence}));
  const parts:Buffer[]=[];
  let bytes=0;
  for await(const buf of child.stdout){
    if((bytes+=buf.length)>6400000){child.kill();throw new Problem("limit");}
    parts.push(buf);
  }
  const status=await done;
  if(sequence!==undefined&&status===3)throw new Problem("changed");
  if(sequence!==undefined&&status===4)throw new Problem("clipboardBusy");
  if(status!==0)throw new Problem("clipboard");
  signal.throwIfAborted();
  const result=JSON.parse(Buffer.concat(parts).toString("utf8"));
  if(op==="write"&&!trial&&result?.kind==="saved")return;
  if(result?.kind==="empty")throw new Problem("empty");
  if(result?.kind==="text")return {kind:"text",text:plain(result.text)};
  if(result?.kind==="files"&&Array.isArray(result.paths)&&result.paths.length>0&&
    result.paths.length<=16&&result.paths.every((s:unknown)=>typeof s==="string"))
    return {kind:"files",paths:result.paths};
  throw new Problem("clipboard");
}
