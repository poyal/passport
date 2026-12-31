// Both implementations must agree, including malformed entries, empty
// files, canonical names, exact row/byte limits and parent ordering.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {join,basename} from 'node:path';
import {lstat,readFile,writeFile,readdir,mkdir,symlink,unlink,readlink} from 'node:fs/promises';
import {api,root,scenario,MiB} from './test-fixture-93.mjs';

const limit=4*1024*MiB;
const f=(name,parent=-1,size=0,directory=false)=>({name,parent,size,directory});
const dir=(name,parent=-1)=>f(name,parent,0,true);
const suite=[];
function add(rows,expected){
  suite.push({rows,expected});
  if(!expected)assert.throws(()=>api.manifest(rows),{name:'Error'});
  else{
    const plan=api.manifest(rows);
    assert.deepEqual([plan.roots.length,plan.total],expected);
  }
}
for(const leaf of ['.','..','.env','.git',' ','a ', 'a.','file:name','x/a','X\\b','C:\\absolute',
    'evil\0','a\tb','f\n','a\u007f','A\u202E.exe','abc\u2069','a*','a?','a|','a<','a>','a"','CON',
    'con.xls','NUL.txt','PRN','AuX.txt','Com3.bin','LPT¹','conOUT$.dat','conin$','가','a'.repeat(201),
    '한'.repeat(67),'e\u0301','\ud800',null,12])add([dir('root'),f(leaf,0)],false);
for(const rows of [[],[null],[{}],[1],[[]],[{...f('file'),other:1}],[{...f('file'),directory:'true'}],
    [dir('a'),f('b',true)],[f('negative',-1,-1)],[f('fraction',-1,.5)],[f('s',-1,true)],
    [f('future',1),dir('other')],[f('self',0)],[f('not-folder'),f('child',0)],[f('bad-parent',-2)],
    [dir('D'),f('d')],[f('a'),f('A')],[f('strasse'),f('Straße')],[dir('f'),dir('t',0),f('T',0)],
    [f('I'),f('ı')],[f('ẞ'),f('ß')],[f('İ'),f('i\u0307')],[f('σ'),f('ς')],
    [f('file.1'),f('FILE.1')],[f('한글.txt'),f('한글.TXT')],[f('ﬁle'),f('file')],
    [f('oversize',-1,limit+1)],[f('top',-1,limit),f('plus',-1,1)],[f('directory',-1,2,true)],
    Array.from({length:17},(_,i)=>f('top'+i)),Array.from({length:17},(_,i)=>dir('dir',i-1)),
    Array.from({length:6},(_,i)=>dir('d'.repeat(200),i-1)),
    [dir('top'),...Array.from({length:1024},(_,i)=>f('file'+i,0))]])add(rows,false);
add([dir('복사 한글'),dir('빈 폴더',0),f('🎉',0,5),f('🎉',1,21)],[1,26]);
add([f('a'.repeat(200),-1,limit)],[1,limit]);
add(Array.from({length:16},(_,i)=>f('top'+i)),[16,0]);
add(Array.from({length:16},(_,i)=>dir('dir',i-1)),[1,0]);
add([dir('top'),...Array.from({length:1023},(_,i)=>f('file'+i,0))],[1,0]);
for(let i=0;i<500;i++){
  const parent=i%9;
  const rows=Array.from({length:10},(_,j)=>dir('폴더 '+i+'-'+j,j-1));
  const size=(i*1234567)%limit;
  add([...rows,f('A '+i,parent,size)],[1,size]);
  add([...rows,f('A '+i,parent,size),f('a '+i,parent,0)],false);
}
const python=spawn(process.argv[2],['-IBu',join(root,'stream','test-manifest-94.py')],
  {cwd:root,windowsHide:true,stdio:'pipe',timeout:45000,
   env:{SystemRoot:process.env.SystemRoot,TEMP:root,TMP:root}});
const end=once(python,'close');
const stdout=[],stderr=[];
python.stdout.on('data',b=>stdout.push(b));
python.stderr.on('data',b=>stderr.push(b));
python.stdin.on('error',()=>{});
python.stdin.end(suite.map(x=>JSON.stringify(x.rows)+'\n').join(''));
assert.equal((await end)[0],0,Buffer.concat(stderr).toString().slice(0,450));
assert.deepEqual(Buffer.concat(stdout).toString().trim().split(/\r?\n/).map(s=>JSON.parse(s)),suite.map(x=>x.expected));
for(const failure of ['arbitrary file path','progress','__proto__',null,42,[],{cause:'secret'}])
  await assert.rejects(api.answer({line:()=>({failure})}),err=>err.code==='invalid'&&err.message==='Transfer failed');
console.log('planReport='+JSON.stringify({valid:suite.filter(t=>t.expected).length,
  rejected:suite.filter(t=>!t.expected).length,untrustedStatus:7,bootstraps:4}));

await scenario('ntfsJunction',async a=>{
  const hidden=join(a.dir,'protected');
  await mkdir(hidden);await writeFile(join(hidden,'leave'),'intact');
  const alias=join(a.source,'junction');
  await symlink(hidden,alias,'junction');
  try{
    a.chosen=[a.source];await a.go('sendFolder','unsafe');
    assert.equal(a.channels.length,0);
    a.mock.paths=['hello.txt'];await writeFile(join(a.home,'hello.txt'),'hello');
    a.pick=()=>({canceled:false,filePaths:[alias]});
    await a.go('receive','unsafe');
    assert.deepEqual(await readdir(hidden),['leave']);
    assert.equal(await readFile(join(hidden,'leave'),'utf8'),'intact');
  }finally{
    assert((await lstat(alias)).isSymbolicLink());
    assert.equal((await readlink(alias)).toLowerCase(),hidden.toLowerCase());
    await unlink(alias);
  }
});
await scenario('actualTooDeep',async a=>{
  const nested=join(a.source,...Array(17).fill('x'));
  await mkdir(nested,{recursive:true});
  a.chosen=[join(a.source,'x')];
  await a.go('sendFolder','treeLimit');assert.equal(a.channels.length,0);
});
await scenario('realMaxTree',async a=>{
  const folder=join(a.source,'많은 파일');
  const leaf=i=>String(i).padStart(4,'0')+' 한글.txt';
  await mkdir(folder);
  for(let i=0;i<1023;i++)await writeFile(join(folder,leaf(i)),String(i));
  const extra=join(folder,'extra');
  await writeFile(extra,'');
  a.chosen=[folder];await a.go('sendFolder','treeLimit');assert.equal(a.channels.length,0);
  await unlink(extra);
  const start=performance.now();
  await a.go('sendFolder','sent');
  const sent=performance.now();
  a.mock.paths=[join('received',basename(folder))];
  await a.go('receive','received');
  const done=performance.now();
  const copy=join(a.out,basename(folder));
  assert.equal((await readdir(copy)).length,1023);
  for(let i=0;i<1023;i++)assert.equal(await readFile(join(copy,leaf(i)),'utf8'),String(i));
  console.log('maxTree='+JSON.stringify({items:1024,files:1023,uploadMs:Math.round(sent-start),downloadMs:Math.round(done-sent)}));
});
