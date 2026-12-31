import {join} from 'node:path';
import {mkdir,mkdtemp,writeFile,readFile,readdir,lstat,unlink,rmdir,copyFile,constants} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';

export const inbound='Windows → Mac 한글 English 🌏\n둘째 줄\t0123';
export const outbound='Mac → Windows 복사 Passport 🚀\n입력 확인\t789';
export function samples(side){
  const names=[side+' 한글 ('+(side==='PC'?'1':'2')+').txt',side+' zero.bin',side+' 여러 바이트.bin'];
  const raw=Buffer.alloc(2097152);
  for(let i=0;i<raw.length;i++)raw[i]=i&255;
  const buffers=[Buffer.from(side+' 한글 test 🌏\n123'),Buffer.alloc(0),Buffer.concat([raw,Buffer.from(side+' 끝')])];
  return {names,buffers,bytes:buffers.reduce((a,b)=>a+b.length,0)};
}
export async function dataSet(root,explorer=false,loopback=false){
  assert.match(root,/[/\\]build[/\\]toolchains[/\\]tabs68-[0-9a-f]{8}$/);
  const folder=await mkdtemp(join(root,'control-'));
  const owner=randomBytes(16).toString('hex');
  const token=join(folder,'.owner');
  await writeFile(token,owner,{flag:'wx'});
  const inbound=samples('PC'),outbound=samples(loopback?'PC':'Mac');
  const source=explorer?join(folder,'explorer'):folder;
  if(explorer)await mkdir(source);
  const toMac=inbound.names.map(x=>join(source,x));
  const dst=join(folder,'received');
  await mkdir(dst);
  const fromMac=outbound.names.map(x=>join(dst,x));
  const pasted=join(folder,'pasted');
  await mkdir(pasted);
  const copies=outbound.names.map(x=>join(pasted,x));
  for(const [i,path] of toMac.entries())await writeFile(path,inbound.buffers[i],{flag:'wx'});
  return {folder,toMac,fromMac,dst,
    async verifyExplorer(){
      assert.equal((await readdir(pasted)).length,3);
      for(const [i,path] of copies.entries()){
        const file=await lstat(path);
        assert(file.isFile()&&!file.isSymbolicLink()&&(await readFile(path)).equals(outbound.buffers[i]),
          'Explorer file mismatch');
      }
      return copies.length;
    },
    async paste(paths){
      assert.deepEqual(paths,fromMac);
      for(const [i,path] of paths.entries()){
        await copyFile(path,copies[i],constants.COPYFILE_EXCL);
        assert((await readFile(copies[i])).equals(outbound.buffers[i]),'pasted file mismatch');
      }
      return paths.length;
    },
    async reset(){
      await this.verify();
      for(const path of fromMac)await unlink(path);
    },
    async verify(){
      assert.equal((await readdir(dst)).length,3);
      for(const [i,path] of fromMac.entries())
        assert((await readFile(path)).equals(outbound.buffers[i]),'download mismatch');
      return [toMac.length,inbound.bytes,fromMac.length,outbound.bytes];
    },
    async cleanup(){
      for(const d of [folder,dst,pasted,source])assert(!(await lstat(d)).isSymbolicLink());
      assert.equal(await readFile(token,'utf8'),owner);
      for(const [paths,source] of [[toMac,inbound],[fromMac,outbound],[copies,outbound]]){
        for(const [i,path] of paths.entries()){
          if(!(await lstat(path).catch(()=>null)))continue;
          const st=await lstat(path);
          assert(!st.isSymbolicLink()&&st.isFile()&&(await readFile(path)).equals(source.buffers[i]));
          await unlink(path);
        }
      }
      if(explorer)await rmdir(source);
      await rmdir(pasted);await rmdir(dst);
      await unlink(token);await rmdir(folder);
    }
  };
}
export async function prepare(p){
  await p.write('prepare\n');
  const {folder}=await p.line();
  assert.match(folder,/^\/[a-zA-Z0-9_./-]+\/passport-control-[a-f0-9]{32}$/);
  console.log('trialPath='+folder);
  assert.equal((await p.line()).prepared,true);
}
export async function inspect(p,n,source="pc"){
  await p.write('inspect\n');
  const meta=await p.line();
  assert.equal(meta.entries,n);
  assert.equal(meta.folder,n!==0);
  assert.equal(meta.verified,n);
  if(n)assert(source==="mac"?meta.sourceUrls:meta.urls);
  return meta;
}
export async function closeTarget(p,ready){
  try{
    if(ready)await p.write('close\n').catch(()=>{});
    let status=await p.line();
    if(status.targetError){
      console.log('targetError='+status.targetError);
      status=await p.line();
    }
    const result=[status.closed,status.clean,status.generalUnchanged].map(Number);
    console.log('targetClean='+JSON.stringify(result));
    assert.deepEqual(result,[1,1,1]);
  }finally{
    const code=await p.close();
    console.log('targetExit='+code);
    assert.equal(code,0);
  }
}
