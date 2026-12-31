// The only arguments to the Explorer helper are a generated basename, a
// revision number and fixed operation names. Do not log clipboard payloads.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join,basename} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {dataSet,prepare} from './trial-data-90.mjs';
import {peer} from './peer-90.ts';

export async function withTrial(root,trial,loop,run,replaceWindows=false){
  assert.equal(process.platform,'win32');
  assert.match(trial,/^[a-f0-9]{32}$/);
  assert(!process.env.PASSPORT_LAB_CONTROL_PROBE);
  process.env.PASSPORT_LAB_SHELL_PROBE=trial;
  const data=await dataSet(root,true,loop);
  let sequence=0,owned=false,target,ready=false,proof;
  const signal=AbortSignal.timeout(116000);
  const stage=s=>console.log('shellStep='+s);
  async function windows(op){
    const file=join(root,'stream','explorer-91.ps1');
    const args=['-NoProfile','-NonInteractive','-Sta','-File',file,'-Operation',op,'-Sample',basename(data.folder),
      '-Sequence',String(sequence),'-Side',loop?'PC':'Mac'];
    const {stdout}=await promisify(execFile)(join(process.env.ProgramFiles,'PowerShell','7','pwsh.exe'),args,
      {cwd:root,timeout:25000,windowsHide:true,maxBuffer:1000,env:{...process.env,POWERSHELL_TELEMETRY_OPTOUT:'1'}})
      .catch(e=>({stdout:e.stdout||'{}'}));
    const result=JSON.parse(stdout);
    if(!result.ok){
      console.log('explorerFailure='+JSON.stringify([op,result.stage,result.line]));
      throw Error('Explorer verification');
    }
    assert(result.operation===op&&Number.isInteger(result.sequence)&&result.sequence>0);
    if(op==='copy'||op==='paste'){
      assert(result.window&&result.closed);
      console.log('explorerVerb='+op+',3,closed');
    }
    if(op!=='state'&&op!=='clear'){
      owned=true;
      proof=op==='copy'?'inFiles':op==='paste'?'outFiles':op;
    }
    const last=sequence;
    sequence=result.sequence;
    // Explorer can finish delayed rendering as its helper exits. Re-open in
    // a second process and require all three exact paths before accepting a
    // newer sequence. Never take an arbitrary new revision as ours.
    if(op==='copy')return windows('inFiles');
    if(op!=='state')console.log('winRevisionStep='+op+','+(result.sequence-last));
    return result;
  }
  const remote=async op=>{
    await target.write(op+'\n');
    const reply=await target.line();
    if(reply.targetError||reply.closed===true&&typeof reply.clean==='boolean')throw Error('Mac trial ended');
    return reply;
  };
  async function state(op='state'){
    const s=await remote(op);
    assert(s.active===true&&s.owner>1&&Number.isSafeInteger(s.window)&&Number.isSafeInteger(s.change),'foreground');
    return s;
  }
  async function match(op){
    const end=performance.now()+2600;
    do{
      const s=await remote(op);
      if(s.match===true){console.log('macBoard='+op);return s.change;}
      await delay(55);
    }while(performance.now()<end);
    throw Error('Mac clipboard mismatch');
  }
  try{
    stage('initial');
    const start=await windows('state');
    // In the confirmed replacement mode the first Windows board operation
    // is always a guarded write of the three trial files. Never read the
    // starting clipboard or accept a different revision after this check.
    assert(start.empty||replaceWindows,'Windows clipboard in use');
    target=await peer(root,true,trial,signal,pid=>console.log('targetPid='+pid));
    const initial=await target.line();
    ready=initial.ready===true;
    assert(initial.empty===true,'Mac clipboard in use');
    assert(ready,'Mac focus');
    await prepare(target);
    console.log('emptyBoards='+(start.empty?2:1));
    await run({root,trial,stage,windows,data,remote,match,state,signal,sequence:()=>sequence});
  }catch(e){
    console.log('trialFailure='+(e.code||e.name)+' line='+String(e.stack).match(/shell-[a-z]+-91\.mjs:\d+/)?.[0]);
    throw e;
  }finally{
    try{
      if(target){
        try{
          if(ready)await target.write('close\n').catch(()=>{});
          let board=false,clean=false;
          for(let i=0;i<6;i++){
            const reply=await target.line();
            if(reply.boardCleared)board=true;
            if(reply.closed){
              clean=!!reply.clean;
              break;
            }
          }
          console.log('macClean='+JSON.stringify([Number(board),Number(clean)]));
          assert(board&&clean,'Mac cleanup');
        }finally{console.log('targetExit='+await target.close());}
      }
    }finally{
      try{
        if(owned){
          if(proof==='inFiles'||proof==='outFiles')await windows(proof);
          assert((await windows('clear')).empty,'Windows cleanup');
        }
        console.log('windowsBoardClean='+Number(owned));
      }finally{
        await data.cleanup();
        console.log('localClean=1');
        delete process.env.PASSPORT_LAB_SHELL_PROBE;
      }
    }
  }
}
