// Run only inside a fresh, disposable checkout of the tracked app sources.
import {readFile,writeFile,copyFile,access} from 'node:fs/promises';
import {build} from 'esbuild';
import {build as viteBuild} from 'vite';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const root=process.cwd();
assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[a-f\d]{8}$/);
const stream=process.argv.includes('--stream');
await access('bin/'+(stream?'receiver':'tab')+(process.platform==='win32'?'.exe':''));
async function add(target,file,source,edits){
  const path='src/'+target+'/'+file;
  let code=await readFile(path,'utf8');
  for(const [a,b] of edits){
    assert.equal(code.split(a).length,2,'Unexpected upstream change at '+a);
    code=code.replace(a,b);
  }
  await writeFile(path,source+'\n'+code);
}
// Refresh the actual entry graph on every rebuild. Only the original
// installation may edit the host app's imports and component tree.
async function syncModules(){
  await copyFile('DesktopLab.tsx','src/renderer/DesktopLab.tsx');
  await copyFile(stream?'stream/main.ts':'main.ts','src/main/desktop-lab.ts');
  if(stream)await copyFile('stream/receive.ts','src/main/receive.ts');
  if(stream)for(const name of ['relay-89-16','ingest-89-16','streams-89-16','lookahead-89-20',
                             'control-90','peer-90','transfer-90','board-90','exchange-90',
                             'manifest-93','publish-93','tree-93'])
    await copyFile('stream/'+name+'.ts','src/main/'+name+'.ts');
  if(stream)for(const name of ['control-90','capture-90','recovery-94'])
    await copyFile('stream/'+name+'.ts','src/preload/'+name+'.ts');
  if(stream)await copyFile('stream/history.ts','src/main/history.ts');
  if(stream)await copyFile('stream/compact.ts','src/preload/desktop-compact.ts');
  await copyFile(stream?'stream/preload.ts':'preload.ts','src/preload/desktop-lab.ts');
}
const install=process.argv.includes('--install');
if(!install){
  const pkg=JSON.parse(await readFile('package.json','utf8'));
  assert.equal(pkg.name,'passport-desktop-lab');
  assert.equal(pkg.version,'1.5.8-lab');
}
await syncModules();
if(install){
  await add('renderer','App.tsx','import { useDesktopLab } from "./DesktopLab";',[
    ['const bootRef = useRef(boot),','const lab=useDesktopLab(active,setActive);\n  const bootRef = useRef(boot),'],
    ['].includes(active) &&','].includes(active) && !lab.owns(active) &&'],
    ['</WorkspaceSidebar>','{lab.tabs}</WorkspaceSidebar>'],
    ['<main className="app-main">','<main className="app-main">{lab.views}'],
    ['<span>Passport {boot.appVersion}</span>','{lab.status}<span>Passport {boot.appVersion}</span>']
  ]);
  await add('main','index.ts','import { attachDesktopLab } from "./desktop-lab";',[
    // A new manual viewer window starts empty. The isolated build does
    // not ship Passport Bash and must not auto-launch another user shell.
    ['createWindow({ withLocalTerminal: true })','createWindow({ withLocalTerminal: process.env.PASSPORT_LAB_MANUAL!=="1" })'],
    ['windows.set(win.id, win);','windows.set(win.id, win);\n  attachDesktopLab(win);']
  ]);
  await add('preload','index.ts','import "./desktop-lab";',[]);
  const pkg=JSON.parse(await readFile('package.json','utf8'));
  pkg.name='passport-desktop-lab';
  pkg.version='1.5.8-lab';
  await writeFile('package.json',JSON.stringify(pkg));
}
for(const target of ['main','preload']){
  await build({
    entryPoints:['src/'+target+'/index.ts'],outfile:'dist/'+target+'/index.cjs',
    bundle:true,platform:'node',format:'cjs',define:{PASSPORT_UPDATE_PUBLIC_KEY:'""'},
    external:['electron','better-sqlite3','ssh2','basic-ftp','font-list','node-pty']
  });
}
if(stream)await build({entryPoints:['src/main/ingest-89-16.ts'],outfile:'dist/main/ingest-89-16.cjs',
  bundle:true,platform:'node',format:'cjs'});
await viteBuild({configFile:resolve('vite.config.ts'),logLevel:'error',cacheDir:resolve('vite-cache')});
await build({entryPoints:['tests/fixtures/ssh-server.ts'],outfile:'fixture.cjs',platform:'node',format:'cjs',bundle:true,packages:'external'});
console.log('isolatedBuild=ok');
