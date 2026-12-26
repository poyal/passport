import {contextBridge, ipcRenderer} from "electron";
if(!process.sandboxed || !process.contextIsolated)throw new Error("Sandbox required");
let port: MessagePort | undefined;
let receive: ((value: unknown) => void) | undefined;
ipcRenderer.once("desktop-lab:port",event=>{
  port=event.ports[0];
  port.onmessage=event=>receive?.(event.data);
  port.onmessageerror=()=>receive?.({type:"disconnected"});
  receive?.({type:"ready"});
});
contextBridge.exposeInMainWorld("desktopLab",{
  listen(fn:(value:unknown)=>void){
    receive=fn;
    if(port)fn({type:"ready"});
    return ()=>{if(receive===fn)receive=undefined;};
  },
  open(){port?.postMessage("open");},
  next(id:string){port?.postMessage("next:"+id);},
  stop(id:string){port?.postMessage("stop:"+id);}
});
