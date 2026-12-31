import {dialog,type BrowserWindow} from "electron";
import {basename,dirname,join} from "node:path";
import {command,release,type Input} from "./control-90";
import {clipboardRevision,windowsBoard} from "./board-90";
import {type Contents,type Hooks,type SavedBatch,Problem,putText,take,upload,recheckSaved} from "./transfer-90";
import {receiveTree,sendTree} from "./tree-93";

type Probe={
  owner:number,folder:string,peers:number[],board?:Contents,selected?:string[],
  guard?:{change:number,window:number,sequence:number},boardIssue?:string,
  cancelFolder?:boolean,steps:number
};
type Report={status:string,done:boolean,amount?:number,total?:number,issue?:"busy"|"changed"|"stopped"|"other"};
const shell=process.env.PASSPORT_LAB_SHELL_PROBE;
const trial=process.env.PASSPORT_LAB_CONTROL_PROBE||shell;
if(shell&&(process.env.PASSPORT_LAB_CONTROL_PROBE||!/^[a-f0-9]{32}$/.test(shell)))throw Error("probe");
const developer:Probe|undefined=trial?{owner:0,folder:"",peers:[],steps:0}:undefined;
if(developer)Object.assign(globalThis,{desktopLabProbe:developer});

// Only a manual control session has this object. A trusted gesture chooses a
// fixed operation. Paths, clipboard bytes, host and remote commands are never
// renderer parameters. Each transfer owns the lifetime of its SSH child.
export function exchange(win:BrowserWindow,root:string,focused:()=>boolean,
                         input:(v:Input)=>boolean,report:(v:Report)=>void){
  let running:AbortController|undefined;
  let pending:SavedBatch|undefined;
  let modal=false,ended=false;
  function cancel(){running?.abort();}
  function leave(){if(!modal)cancel();}
  function close(){ended=true;pending=undefined;cancel();}
  async function execute(name:string,controller:AbortController,text?:string){
    const signal=controller.signal;
    const active=()=>!ended&&!signal.aborted&&focused();
    const guard=()=>{if(!active())throw new Problem("focus");};
    guard();
    if(name==="retryCopy"&&!pending)throw new Problem("invalid");
    // A new explicit gesture authorizes replacing only the clipboard that
    // existed at that moment. Never re-use a revision from a failed attempt.
    const revision=name==="copy"||name==="retryCopy"||name==="paste"?
      (trial?undefined:clipboardRevision(root)):undefined;
    const stalePaste=()=>name==="paste"&&!trial&&clipboardRevision(root)!==revision;
    const changed={status:"pasteChanged"};
    const probe=developer;
    const expected=shell?probe?.guard:undefined;
    if(shell&&(!expected||!["local","copy","paste"].includes(name)))throw new Problem("invalid");
    if(shell&&probe)probe.guard=undefined;
    if(probe&&(!Number.isSafeInteger(probe.owner)||probe.owner<2||
      dirname(probe.folder)!==root||!/^control-[A-Za-z0-9_-]{6}$/.test(basename(probe.folder))))
      throw new Problem("invalid");
    async function publish(value:Contents){
      guard();
      try{
        const copied=await windowsBoard(root,"write",value,shell?undefined:trial,signal,expected?.sequence??revision);
        if(probe&&!shell)probe.board=copied;
      }catch(e){
        if(shell&&probe)probe.boardIssue=e instanceof Problem?e.code:"system";
        if(value.kind==="text"&&e instanceof Problem&&e.code==="changed")return {status:"clipboardChanged"};
        throw e;
      }
      pending=undefined;
      return value.kind==="files"?{status:name==="retryCopy"?"filesRecopied":"filesCopied",amount:value.paths.length}:
        {status:"copied"};
    }
    if(name==="retryCopy"&&pending){
      let value:Contents;
      try{value=await recheckSaved(pending,guard);}
      catch(e){
        if(!active())throw e;
        pending=undefined;
        return {status:"savedChanged"};
      }
      return publish(value);
    }
    function chord(key:"c"|"v"){
      const symbol=key.charCodeAt(0);
      if(!active()||!input(release()))return false;
      let finished=false;
      try{
        finished=input([-2,command,1])&&input([-2,symbol,1])&&
          input([-2,symbol,0])&&input([-2,command,0]);
        return finished;
      }finally{
        // A failed key in a chord must not leave Command held. Do not
        // replay any part of a shortcut that might already have run.
        if(!finished)input(release());
      }
    }
    // A native picker owns focus while it is open. Recheck the owning
    // connection, window and tab once the picker has returned.
    async function pick<T>(fn:()=>Promise<T>){
      guard();modal=true;
      try{
        const value=await fn();
        for(let i=0;i<20&&!active()&&!ended&&!signal.aborted;i++)
          await new Promise(resolve=>setTimeout(resolve,20));
        guard();
        return value;
      }finally{modal=false;}
    }
    async function confirm(message:string,detail:string,ok:string){
      if(probe)return;
      const response=await pick(()=>dialog.showMessageBox(win,{type:"question",buttons:["취소",ok],
        title:"Passport Lab · Mac mini",message,detail,cancelId:0,defaultId:0,noLink:true}));
      if(response.response!==1)throw new Problem("cancelled");
    }
    let at=-Infinity;
    const h:Hooks={root,signal,trial,owner:probe?.owner,active,chord,
      shell:expected?{change:expected.change,window:expected.window}:undefined,
      saved:batch=>{if(!ended&&name==="copy")pending=batch;},
      record:pid=>probe?.peers.push(pid),
      choose:async(count,size)=>{
        if(probe)return probe.cancelFolder?undefined:join(probe.folder,"received");
        const result=await pick(()=>dialog.showOpenDialog(win,{
          title:"Mac mini 항목 "+count+"개 ("+size.toLocaleString("ko-KR")+" 바이트)를 받을 폴더 선택",
          properties:["openDirectory","createDirectory","dontAddToRecent"],buttonLabel:"여기에 저장"}));
        return result.canceled?undefined:result.filePaths[0];
      },
      retry:attempt=>report({status:"resuming",done:false,amount:attempt}),
      phase:(status,amount,total)=>{
        if(amount>1&&amount!==total&&performance.now()-at<150)return;
        at=performance.now();
        report({status,done:false,amount,total});
      },
      progress:(amount,total)=>{
        if(performance.now()-at<120&&amount<total)return;
        at=performance.now();
        report({status:"progress",done:false,amount,total});
      }
    };
    const deliver=async(paths:string[],clipboard:boolean)=>{
      await confirm("선택한 항목 "+paths.length+"개를 Mac mini에 보낼까요?",
        "폴더의 하위 항목도 Mac 홈의 ‘Passport Lab 받은 파일’에 저장합니다. 같은 이름이 있으면 중단합니다."+
        " 하위 폴더의 .DS_Store, Thumbs.db, desktop.ini는 제외합니다."+
        (clipboard?" Mac 클립보드에도 파일 목록이 들어갑니다.":""),"보내기");
      // The picker or confirmation can outlive the original clipboard.
      if(stalePaste())return changed;
      // Fixed 90/91 hardware probes keep their private, small-file protocol.
      const result=trial?{...await upload(h,paths,clipboard),copied:clipboard}:await sendTree(h,paths,clipboard);
      return {status:clipboard?(result.copied?"filesPasted":"macSaved"):"sent",amount:result.count};
    };
    guard();
    if(name==="local"){
      if(!chord("v"))throw new Problem("focus");
      return {status:"local"};
    }
    if(name==="send"||name==="sendFolder"){
      const folder=name==="sendFolder";
      if(folder&&probe)throw new Problem("invalid");
      const paths=probe?probe.selected:await pick(async()=>{
        const result=await dialog.showOpenDialog(win,{title:folder?"Mac mini로 보낼 폴더 선택":"Mac mini로 보낼 파일 선택",
          properties:[folder?"openDirectory":"openFile","multiSelections","dontAddToRecent"],buttonLabel:"선택"});
        return result.canceled?undefined:result.filePaths;
      });
      if(!paths?.length)throw new Problem("cancelled");
      return deliver(paths,false);
    }
    if(name==="paste"||name==="insert"){
      if(name==="insert"){
        if(typeof text!=="string"||!text.length)throw new Problem("empty");
        if(text.length>8192)throw new Problem("limit");
      }
      if(name==="paste"&&!trial&&!revision)throw new Problem("clipboard");
      let value:Contents|undefined;
      try{
        value=name==="insert"?{kind:"text",text:text!}:
          await windowsBoard(root,"read",shell?undefined:probe?.board,shell?undefined:trial,signal,expected?.sequence??revision);
      }catch(e){
        if(e instanceof Problem&&e.code==="changed")return changed;
        throw e;
      }
      if(stalePaste())return changed;
      if(!value)throw new Problem("empty");
      if(shell){
        const sample=probe?.board;
        if(value.kind==="files"?(sample?.kind!=="files"||value.paths.length!==sample.paths.length||
            !value.paths.every(path=>sample.paths.includes(path))):
            sample?.kind!=="text"||value.text!==sample.text)throw new Problem("changed");
      }
      guard();
      if(value.kind==="files")return deliver(value.paths,true);
      if(/[\r\n]/.test(value.text)||value.text.length>2048)
        await confirm("긴 텍스트나 여러 줄을 Mac에 붙여넣을까요?",
          "현재 Mac에서 입력하는 위치를 확인하세요. 터미널에서는 명령이 실행될 수 있습니다.","붙여넣기");
      if(stalePaste())return changed;
      await putText(h,value.text);
      return {status:name==="insert"?"inserted":"pasted"};
    }
    const value=trial?await take(h,name==="copy"):await receiveTree(h,name==="copy");
    if(name==="receive"){
      if(value.kind!=="files")throw new Problem("empty");
      return {status:"received",amount:value.paths.length};
    }
    return publish(value);
  }
  async function act(name:string,text?:string){
    if(ended)return;
    if(name==="cancel"){cancel();return;}
    if(running||!["copy","paste","local","send","sendFolder","receive","insert","retryCopy"].includes(name))return;
    if(!focused())return report({status:"focus",done:true});
    if(name!=="retryCopy")pending=undefined;
    const controller=new AbortController();
    running=controller;
    const timer=setTimeout(cancel,trial||name==="insert"||name==="local"?110000:3600000);
    report({status:name==="retryCopy"?"checkingSaved":"busy",done:false});
    let result:Omit<Report,"done">;
    try{result=await execute(name,controller,text);}
    catch(e){
      const code=(e as NodeJS.ErrnoException)?.code;
      // Cancellation or focus loss after publication must not say that
      // the already saved files were discarded.
      if(code==="uncertain"||code==="cleanup"){
        result={status:code};
      }else if(pending){
        const issue=controller.signal.aborted||code==="focus"?"stopped":
          code==="changed"?"changed":code==="clipboardBusy"?"busy":"other";
        result={status:"savedOnly",amount:pending.roots?.length??pending.files.length,issue};
      }else result={status:controller.signal.aborted?"cancelled":e instanceof Problem?e.code:
        code==="EEXIST"?"exists":code==="ENOSPC"?"space":code==="ENOENT"?"treeChanged":
        code==="EPERM"||code==="EACCES"?"permission":"connection"};
    }finally{clearTimeout(timer);running=undefined;}
    if(developer)developer.steps++;
    if(!ended)report({...result,done:true});
  }
  return {act,cancel,leave,close,busy:()=>!!running};
}
