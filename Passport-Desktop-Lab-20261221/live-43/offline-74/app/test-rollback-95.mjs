// Race a *second* new file against the last publication. Rollback must
// keep an edit to the first file even if byte count and mtime are unchanged.
import {join} from 'node:path';
import {lstatSync,utimesSync,writeFileSync} from 'node:fs';
import {mkdir,open,readFile,readdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {scenario} from './test-fixture-93.mjs';

const failures=[];
for(const side of ['win','mac'])for(const extra of [true,false]){
  const label=side+(extra?'-savedEdit':'-sameTime');
  try{
    await scenario(label,async a=>{
      const src=join(side==='mac'?a.source:a.home,'docs');
      const dest=join(side==='mac'?a.dest:a.out,'docs');
      await mkdir(src);
      await writeFile(join(src,'owned.txt'),'draft',{flag:'wx'});
      await writeFile(join(src,'tail.txt'),'tail',{flag:'wx'});
      if(side==='mac'){
        a.local={kind:'files',paths:[src]};
        a.mock.savedEdit=true;
        a.mock.addExtra=extra;
        await a.go('paste','cleanup');
        assert(!(await readdir(a.dir)).includes('copied'));
      }else{
        a.mock.paths=['docs'];
        // Give test files an exact whole-second timestamp before the
        // publisher records it. Restrict the hook to this one isolated run.
        const probe=await open(join(a.dir,'probe'),'wx');
        const proto=Object.getPrototypeOf(probe),sync=proto.sync;
        await probe.close();
        const when=1700000000;
        let seen=false;
        a.notify=r=>{
          if(r.status!=='publishing'||r.amount!==3)return;
          const file=join(dest,'owned.txt');
          const prev=lstatSync(file,{bigint:true});
          writeFileSync(file,'final',{flag:'r+'});
          utimesSync(file,when,when);
          const now=lstatSync(file,{bigint:true});
          assert.deepEqual([prev.size,prev.mtimeNs,prev.ino],[now.size,now.mtimeNs,now.ino]);
          if(extra)writeFileSync(join(dest,'other.txt'),'other',{flag:'wx'});
          seen=true;
        };
        try{
          proto.sync=async function(){await this.utimes(when,when);return sync.call(this);};
          await a.go('copy','cleanup');
        }finally{proto.sync=sync;}
        assert(seen);
        assert.equal(a.writes,0);
      }
      assert.deepEqual((await readdir(dest)).sort(),extra?['other.txt','owned.txt']:['owned.txt']);
      assert.equal(await readFile(join(dest,'owned.txt'),'utf8'),'final');
      if(extra)assert.equal(await readFile(join(dest,'other.txt'),'utf8'),'other');
      assert.equal(a.channels.length,1);
    });
  }catch(err){failures.push(label);console.error(label,err.message);}
}
assert.deepEqual(failures,[]);
