import { app, BrowserWindow, MessageChannelMain } from "electron";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";

// Loaded only in the disposable, hidden test build. No address, path, or
// executable can be supplied by the renderer. Ports belong to one navigation.
type Session = {
  child: ChildProcessWithoutNullStreams;
  busy: boolean;
  sequence: number;
  frame: Buffer;
  used: number;
  timer?: NodeJS.Timeout;
};
const workers = new Map<string,Session>();
const audit = {started:0, ended:0, rejected:0, delivered:0, peak:0};
Object.assign(globalThis, { desktopLabAudit: audit, desktopLabWorkers: workers });

export function attachDesktopLab(win: BrowserWindow) {
  if (app.isPackaged || process.env.PASSPORT_E2E_WINDOW_MODE!=="hidden" ||
      !process.env.PASSPORT_DATA_DIR)
    throw Error("Isolated hidden lab required");
  const web = win.webContents;
  let release = () => {};
  web.on("did-start-navigation", (d) => {
    if(d.isMainFrame && !d.isSameDocument) release();
  });
  web.once("destroyed",()=>release());
  web.on("render-process-gone",()=>release());
  web.on("did-finish-load",()=>{
    release();
    if(web.getURL()!=="passport://app/index.html")return;
    const {port1,port2} = new MessageChannelMain();
    const owned = new Map<string,Session>();
    let live=true;
    function remove(id:string,failed=false){
      const s=owned.get(id);
      if(!s)return;
      owned.delete(id);
      clearTimeout(s.timer);
      s.frame.fill(0);
      s.child.stdin.end();
      if(failed)s.child.kill();
      else {
        const timer=setTimeout(()=>{if(workers.has(id))s.child.kill()},1500);
        timer.unref();
        s.child.once("close",()=>clearTimeout(timer));
      }
      if(live)port1.postMessage({type:failed?"failed":"closed",id});
    }
    release=()=>{
      if(!live)return;
      live=false;
      for(const id of owned.keys())remove(id);
      port1.close();
    };
    port1.on("close", release);
    function open(){
      if(owned.size>=4||workers.size>=8){
        audit.rejected++;
        port1.postMessage({type:"limit"});
        return;
      }
      const id=randomUUID();
      const child=spawn(path.join(app.getAppPath(),"bin","tab"),[],{
        windowsHide:true,stdio:"pipe",cwd:app.getAppPath(),env:{SystemRoot:process.env.SystemRoot}
      });
      const s:Session={child,busy:false,sequence:0,frame:Buffer.alloc(512),used:0};
      owned.set(id,s);
      workers.set(id,s);
      audit.started++;
      audit.peak=Math.max(audit.peak,workers.size);
      child.once("spawn",()=>{if(owned.has(id))port1.postMessage({type:"opened",id})});
      child.once("error",()=>remove(id,true));
      child.stdin.on("error",()=>remove(id,true));
      child.stdout.on("error",()=>remove(id,true));
      child.once("close",()=>{
        workers.delete(id);
        audit.ended++;
        remove(id,true);
      });
      child.stdout.on("data",(data:Buffer)=>{
        if(!owned.has(id))return;
        if(!s.busy || data.length>s.frame.length-s.used)return remove(id,true);
        s.used+=data.copy(s.frame,s.used);
        if(s.used!==s.frame.length)return;
        clearTimeout(s.timer);
        s.busy=false;
        s.used=0;
        for(let i=0;i<s.frame.length;i+=4){
          const b=s.frame[i];
          s.frame[i]=s.frame[i+2];
          s.frame[i+2]=b;
        }
        port1.postMessage({type:"pixels",id,sequence:++s.sequence,rgba:new Uint8Array(s.frame)});
        audit.delivered++;
      });
    }
    port1.on("message",({data})=>{
      if(!live)return;
      if(data==="open")return open();
      if(typeof data!=="string"||!/^(next|stop):[a-f0-9-]{36}$/.test(data)){audit.rejected++;return;}
      const [cmd,id]=data.split(":");
      const s=owned.get(id);
      if(!s){audit.rejected++;return;}
      if(cmd==="stop")return remove(id);
      if(s.busy)return;
      s.busy=true;
      s.timer=setTimeout(()=>remove(id,true),5000);
      s.child.stdin.write(Buffer.from([1]));
    });
    port1.start();
    web.postMessage("desktop-lab:port",null,[port2]);
  });
}
