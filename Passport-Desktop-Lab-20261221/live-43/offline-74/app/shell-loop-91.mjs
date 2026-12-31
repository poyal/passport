// Real clipboard and Explorer preflight. No screen-sharing login or Finder input.
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {build} from 'esbuild';
import {withTrial} from './shell-harness-91.mjs';
import {inbound,outbound} from './trial-data-90.mjs';

const root=process.cwd();
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[0-9a-f]{8}$/);
const replaceWindows=process.argv[2]==='--replace-windows';
assert.equal(process.argv.length,replaceWindows?3:2);
Object.assign(process.env,{PASSPORT_LAB_MANUAL:'1',PASSPORT_LAB_CONTROL_OFFER:'1',PASSPORT_LAB_SOURCE:'apple-preview'});
await build({stdin:{contents:"export * from './transfer-90';export * from './board-90';",resolveDir:join(root,'stream')},
  platform:'node',format:'esm',bundle:true,outfile:'stream/shell-check-91.mjs'});
const {upload,take,putText,windowsBoard}=await import('./shell-check-91.mjs');
const trial=randomBytes(16).toString('hex');
try{
  await withTrial(root,trial,true,async({windows,data,state,match,signal,sequence,stage,remote})=>{
    stage('copy');
    await windows('copy');
    const read=await windowsBoard(root,'read',undefined,undefined,signal,sequence());
    assert(read.kind==='files'&&read.paths.length===3&&data.toMac.every(path=>read.paths.includes(path)),'Explorer paths');
    console.log('realFileDropRead=3');
    const hooks=async()=>{
      const {change,owner,window}=await state();
      return {root,signal,trial,owner,shell:{change,window},active:()=>true,choose:async()=>data.dst,chord:()=>false,
              record:pid=>console.log('peerPid='+pid)};
    };
    // Fail closed on stale revision / wrong target without disturbing even
    // our own clipboard. Exercise the actual guard in each helper process.
    stage('guards');
    const revision=sequence(),probe=await hooks();
    await assert.rejects(windowsBoard(root,'write',read,undefined,signal,revision+1),e=>e.code==='changed');
    assert.equal((await windows('state')).sequence,revision);
    await assert.rejects(upload({...probe,shell:{...probe.shell,change:probe.shell.change+1}},read.paths,true),
      e=>e.code==='changed');
    await assert.rejects(take({...probe,owner:probe.owner+1},false),e=>e.code==='focus');
    assert.equal((await state()).change,probe.shell.change);
    console.log('revisionGuards=3');
    stage('send');
    const sent=await upload(await hooks(),read.paths,true);
    assert.equal(sent.count,3);
    const change=await match('pc-files');
    stage('receive');
    const h=await hooks();
    assert.equal(h.shell.change,change);
    const received=await take(h,false);
    assert(received.kind==='files'&&received.paths.length===3&&data.fromMac.every(path=>received.paths.includes(path)),'Mac URLs');
    console.log('realBoardTrip='+JSON.stringify(await data.verify()));
    stage('write');
    await windowsBoard(root,'write',received,undefined,signal,sequence());
    await windows('outFiles');
    stage('paste');
    await windows('paste');
    console.log('explorerChecked='+await data.verifyExplorer());
    stage('native-editor');
    await windows('seed');
    await windows('inText');
    const input=await windowsBoard(root,'read',undefined,undefined,signal,sequence());
    assert(input.kind==='text'&&input.text===inbound,'Unicode input');
    let invocation;
    function chord(key){
      invocation=remote(key==='c'?'editor-copy':'editor-paste').catch(()=>({nativeEditor:false}));
      return true;
    }
    await state('clear');
    await putText({...await hooks(),chord},input.text);
    assert((await invocation).nativeEditor);
    const textChange=await match('pc-text');
    assert.equal((await state('source')).change,textChange);
    const output=await take({...await hooks(),chord},true);
    assert((await invocation).nativeEditor);
    assert(output.kind==='text'&&output.text===outbound,'Unicode output');
    await match('mac-text');
    await windowsBoard(root,'write',output,undefined,signal,sequence());
    await windows('outText');
    console.log('nativeUnicode=2');
  },replaceWindows);
  console.log('loopVerified=1');
}catch(e){
  console.log('shellFailure='+(e.code||e.name)+' line='+String(e.stack).match(/shell-(?:loop|harness)-91\.mjs:\d+/)?.[0]);
  process.exitCode=1;
}
