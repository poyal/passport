import assert from 'node:assert/strict';
import {basename,join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {mkdir,readdir,readFile,writeFile,unlink,rmdir,lstat,rename,open,link} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {scenario,api,makeFile,inspectFile,MiB,inspectNames,eventually} from './test-fixture-93.mjs';

const names=['자료 폴더 🌎','sub','한글 파일.txt','empty','zero.dat','거래.bin'];
async function populate(base,size){
  const [top,sub,text,empty,zero,binary]=names;
  const folder=join(base,top);
  await mkdir(folder);
  await mkdir(join(folder,sub));
  await mkdir(join(folder,empty));
  await writeFile(join(folder,sub,text),'한글 · Windows → Mac\nhello 🍵');
  await writeFile(join(folder,zero),'');
  const sum=await makeFile(join(base,binary),size);
  return {paths:[folder,join(base,binary)],sum,top,sub,text,empty,zero,binary};
}
async function checkBatch(base,sample){
  const {top,sub,text,empty,zero,binary,sum}=sample;
  assert.deepEqual((await readdir(base)).sort(),[top,binary].sort());
  assert.deepEqual((await readdir(join(base,top))).sort(),[sub,empty,zero].sort());
  assert.deepEqual(await readdir(join(base,top,empty)),[]);
  assert.equal((await lstat(join(base,top,zero))).size,0);
  assert.equal(await readFile(join(base,top,sub,text),'utf8'),'한글 · Windows → Mac\nhello 🍵');
  assert.equal(await inspectFile(join(base,binary)),sum);
}
const lost=()=>Object.assign(Error('channel loss'),{code:'LAB_CLOSED'});
for(const when of ['beforeRead','afterRead','confirmText','confirmFolder','unavailable']){
  await scenario('snapshot-'+when,async a=>{
    const path=join(a.source,'sample');
    await mkdir(path);
    a.local=when==='confirmFolder'?{kind:'files',paths:[path]}:{kind:'text',text:'한글\nEnglish'};
    const original=a.board;
    let reads=0;
    if(when==='unavailable')a.seq=0;
    a.board=async function(...args){
      reads++;
      if(when==='beforeRead')this.seq++;
      const data=await original.apply(this,args);
      if(when==='afterRead')this.seq++;
      return data;
    };
    a.confirm=()=>{a.confirms++;a.seq++;return {response:1};};
    await a.go('paste',when==='unavailable'?'clipboard':'pasteChanged');
    assert.equal(reads,when==='unavailable'?0:1);
    assert.equal(a.confirms,when.startsWith('confirm')?1:0);
    assert.deepEqual([a.keys.length,a.writes,a.channels.length],[0,0,0]);
    assert.deepEqual(await readdir(a.home),[]);
  });
}
await scenario('roundTrip',async a=>{
  const sample=await populate(a.source,2*MiB+19);
  a.local={kind:'files',paths:sample.paths};
  await a.go('paste','filesPasted');
  await checkBatch(a.dest,sample);
  a.mock.paths=JSON.parse(await readFile(join(a.dir,'copied'),'ascii'));
  await a.go('copy','filesCopied');
  await checkBatch(a.out,sample);
  assert.deepEqual(a.local.paths,[join(a.out,sample.top),join(a.out,sample.binary)]);
  assert.equal(a.keys.length,5);
  assert.deepEqual(a.channels.map(x=>x.op),['treePut','treeCopy']);
});
await scenario('midUpload',async a=>{
  const sample=await populate(a.source,6*MiB+31);
  a.chosen=sample.paths;
  a.onSend=async(value,header,call,cut)=>{
    if(call.index===1&&call.put>2*MiB)return cut(value.subarray(0,7000));
  };
  await a.go('send','sent');
  assert.equal(a.channels.length,2);
  assert(a.channels[1].offset>MiB);
  await checkBatch(a.dest,sample);
  assert.equal(a.picks.length,1);assert.equal(a.confirms,1);
});
await scenario('midDownload',async a=>{
  const sample=await populate(a.home,6*MiB+31);
  a.mock.paths=sample.paths.map(p=>basename(p));
  a.onRead=async(bytes,call,cut)=>{
    if(call.index===1&&call.get>2*MiB)return cut();
  };
  await a.go('copy','filesCopied');
  assert.equal(a.channels.length,2);
  assert(a.channels[1].request.offset>MiB);
  await checkBatch(a.out,sample);
  assert.equal(a.picks.length,1);assert.equal(a.keys.length,5);
});

// Empty, Unicode, mixed and normalized folders, publication and recovery.
await scenario('emptyFolders',async a=>{
  const folder=join(a.source,'사진');
  await mkdir(join(folder,'folder','여행'),{recursive:true});
  await writeFile(join(folder,'.DS_Store'),'metadata');
  await writeFile(join(folder,'folder','Thumbs.db'),'metadata');
  a.chosen=[folder];await a.go('sendFolder','sent');
  assert.deepEqual(a.picks,[['openDirectory','multiSelections','dontAddToRecent']]);
  const expected=['사진',join('사진','folder'),join('사진','folder','여행')];
  assert.deepEqual(await inspectNames(a.dest),expected);
  a.mock.paths=[join('received','사진')];
  await a.go('receive','received');
  assert.deepEqual(await inspectNames(a.out),expected);
  assert.equal(a.writes,0);assert.equal(a.keys.length,0);
});
await scenario('unicodeNfc',async a=>{
  a.mock.paths=['한글'.normalize('NFD')+'.txt'];
  await writeFile(join(a.home,a.mock.paths[0]),'받음');
  await a.go('receive','received');
  assert.deepEqual(await readdir(a.out),['한글.txt']);
});
for(let n=1;n<=5;n++)await scenario('interruptedKey-'+n,async a=>{
  a.rejectKey=n;
  await a.go('local','focus');
  assert.equal(a.channels.length,0);
  assert.equal(a.keys.length,n+(n===1?0:1));
  assert.deepEqual(a.keys.at(-1),[-3,0,0]);
  assert(a.keys.filter(k=>k[1]===118&&k[2]===1).length<=1);
});
await scenario('textOnce',async a=>{
  const text='English\r\n한국어 👋\n다음 줄';
  a.mock.text=text;
  await a.go('copy','copied');
  assert.deepEqual(a.local,{kind:'text',text});
  assert.equal(a.picks.length,0);assert.equal(a.keys.length,5);
  assert.equal(a.channels.length,1);
});
await scenario('oneMiBText',async a=>{
  const head='\ufeff한글과 English · 🧪\r\n';
  const text=head+'a'.repeat(MiB-Buffer.byteLength(head));
  a.local={kind:'text',text};
  await a.go('paste','pasted');
  assert.equal(a.confirms,1);
  a.mock.text=await readFile(join(a.dir,'text'),'utf8');
  assert(a.mock.text===text);
  a.local=undefined;
  await a.go('copy','copied');
  assert(a.local.text===text);
  assert.equal(a.keys.length,10);assert.equal(a.channels.length,2);
  a.local.text+='b';
  await a.go('paste','limit');assert.equal(a.channels.length,2);
});
await scenario('textEdges',async a=>{
  for(const text of ['nul\0','\ud800']){
    a.local={kind:'text',text};
    await a.go('paste','unsupported');
  }
  a.deny=true;a.local={kind:'text',text:'hello\r\n여러 줄'};
  await a.go('paste','cancelled');
  assert(!a.keys.length&&!a.channels.length&&a.confirms===1);
  await a.go('insert','empty','');
  await a.go('insert','limit','a'.repeat(8193));
  a.deny=false;
  await a.go('insert','inserted','가'.repeat(8192));
  assert((await readFile(join(a.dir,'text'),'utf8'))==='가'.repeat(8192));
  assert.equal(a.channels.length,1);assert.equal(a.keys.length,5);
});
await scenario('invalidUtf8',async a=>{
  a.mock.text='test';a.onRead=b=>{b[0]=255;};
  await a.go('copy','unsupported');
  assert.equal(a.writes,0);assert.equal(a.channels.length,1);
});
await scenario('staleText',async a=>{
  a.mock.text='한국어';a.onRead=()=>{a.seq++;};
  a.local={kind:'text',text:'existing'};
  await a.go('copy','clipboardChanged');
  assert.equal(a.local.text,'existing');assert.equal(a.keys.length,5);
});
await scenario('lostTextAck',async a=>{
  a.local={kind:'text',text:'영문 English'};
  a.onReply=(r,c,cut)=>r.paste?cut():undefined;
  await a.go('paste','connection');
  assert.equal(a.channels.length,1);assert.equal(a.keys.length,0);
});
await scenario('noTextReplay',async a=>{
  a.mock.text='테스트';
  a.onRead=(_b,_c,cut)=>cut();
  await a.go('copy','connection');
  assert.equal(a.channels.length,1);assert.equal(a.keys.length,5);
  assert.equal(a.writes,0);
});
await scenario('folderRetryCopy',async a=>{
  const sample=await populate(a.home,MiB);
  a.mock.paths=sample.paths.map(p=>basename(p));a.locked=true;
  const reply=await a.go('copy','savedOnly');assert.equal(reply.issue,'busy');assert.equal(reply.amount,2);
  a.locked=false;
  await a.go('retryCopy','filesRecopied');
  assert.deepEqual(a.local.paths,[join(a.out,sample.top),join(a.out,sample.binary)]);
  assert.equal(a.channels.length,1);assert.equal(a.keys.length,5);
});
for(const change of ['add','replace','remove','edit','empty','link']){
  await scenario('retryFolder-'+change,async a=>{
    const sample=await populate(a.home,0);
    a.mock.paths=sample.paths.map(p=>basename(p));a.locked=true;
    await a.go('copy','savedOnly');
    const folder=join(a.out,sample.top),path=join(folder,sample.sub,sample.text);
    if(change==='add')await writeFile(join(folder,sample.empty,'unrelated'),'new');
    if(change==='edit')await writeFile(path,'changed');
    if(change==='link')await link(path,join(a.out,'user-link'));
    if(change==='replace'){
      await rename(path,join(a.out,'old'));
      await writeFile(path,'edited');
    }
    if(change==='remove')await unlink(path);
    if(change==='empty')await rmdir(join(folder,sample.empty));
    a.locked=false;
    await a.go('retryCopy','savedChanged');
    await a.go('retryCopy','invalid');
    assert.equal(a.writes,1);assert.equal(a.channels.length,1);
  });
}
await scenario('macBoardMoved',async a=>{
  const file=join(a.source,'keep.bin');await makeFile(file,MiB);
  a.local={kind:'files',paths:[file]};
  a.onRequest=async req=>{if(req.publish)await writeFile(a.revision,'9',{flag:'r+'});};
  await a.go('paste','macSaved');
  assert.equal(await inspectFile(file),await inspectFile(join(a.dest,'keep.bin')));
  assert(!(await readdir(a.dir)).includes('copied'));
});
await scenario('winBoardMoved',async a=>{
  await writeFile(join(a.home,'hello.txt'),'hello');
  a.mock.paths=['hello.txt'];a.onRead=async()=>{a.seq++;};
  const result=await a.go('copy','savedOnly');
  assert.equal(result.issue,'changed');
  assert.equal(a.local,undefined);
  await a.go('retryCopy','filesRecopied');
  assert.equal(a.channels.length,1);
});
await scenario('fileConflictOnMac',async a=>{
  const sample=await populate(a.source,MiB);
  a.chosen=sample.paths;
  a.onRequest=async req=>{
    if(req.publish)await writeFile(join(a.dest,sample.binary),'leave this file',{flag:'wx'});
  };
  await a.go('send','exists');
  assert.deepEqual(await readdir(a.dest),[sample.binary]);
  assert.equal(await readFile(join(a.dest,sample.binary),'utf8'),'leave this file');
});
await scenario('folderConflictOnWindows',async a=>{
  const sample=await populate(a.home,MiB);a.mock.paths=sample.paths.map(p=>basename(p));
  a.onReply=async r=>{if(r.done)await mkdir(join(a.out,sample.binary));};
  await a.go('copy','exists');
  assert.deepEqual(await readdir(a.out),[sample.binary]);
  assert.deepEqual(await readdir(join(a.out,sample.binary)),[]);
  assert.equal(a.writes,0);
});
await scenario('previousUploadIntact',async a=>{
  const sample=await populate(a.source,MiB);
  a.chosen=sample.paths;
  await a.go('send','sent');
  await a.go('send','exists');
  await checkBatch(a.dest,sample);
});
await scenario('sameNameNormalization',async a=>{
  const names=['한글','한글'.normalize('NFD')];
  for(const n of names)await writeFile(join(a.source,n),'a',{flag:'wx'});
  a.chosen=names.map(n=>join(a.source,n));
  await a.go('send','exists');assert.equal(a.channels.length,0);
});
await scenario('hiddenChild',async a=>{
  const folder=join(a.source,'자료');await mkdir(folder);
  await writeFile(join(folder,'.private'),'ignored?');
  a.chosen=[folder];await a.go('sendFolder','hidden');
  assert.equal(a.channels.length,0);
});
await scenario('hardLinks',async a=>{
  const p=join(a.source,'file');await writeFile(p,'before');
  await link(p,join(a.home,'alias'));
  a.chosen=[p];await a.go('send','unsafe');
  a.mock.paths=['alias'];await a.go('receive','unsafe');
  assert.equal(await readFile(p,'utf8'),'before');
});
await scenario('declineFolder',async a=>{
  a.decline=true;await a.go('sendFolder','cancelled');
  a.decline=false;a.chosen=[a.source];a.deny=true;
  await a.go('sendFolder','cancelled');
  assert.equal(a.channels.length,0);
});
await scenario('emptyClipboard',async a=>{
  await a.go('receive','empty');assert.equal(a.picks.length,0);
});

// Faults at every boundary. Reopening is allowed only after a checkpoint.
for(const side of ['put','get']){
  const upload=side==='put';
  const op=upload?'send':'copy';
  async function setup(a){
    const file=join(upload?a.source:a.home,'transfer.dat');
    const sum=await makeFile(file,2*MiB+6);
    const target=join(upload?a.dest:a.out,'transfer.dat');
    if(upload)a.chosen=[file];else a.mock.paths=['transfer.dat'];
    return {file,sum,target};
  }
  async function empty(a){
    assert.deepEqual(await readdir(upload?a.home:a.out),[]);
    assert.equal(a.writes,0);
  }
  const actOnData=(a,callback)=>{
    if(upload)a.onSend=(value,header,c,cut)=>header.block?callback(value,c,cut):undefined;
    else a.onRead=callback;
  };
  for(const point of ['first','twice','hash']){
    await scenario(side+'-resume-'+point,async a=>{
      const {target,sum}=await setup(a);
      if(point==='hash'){
        a.onReply=async(reply,c,cut)=>{
          if(c.index===1&&(upload?reply.verified:reply.hashes))return cut();
        };
      }else{
        actOnData(a,async(buf,c,cut)=>{
          if(point==='first'&&c.index===1||point==='twice'&&c.index<=2&&(c.put||c.get)>=MiB)
            return cut(upload?buf.subarray(0,31):undefined);
        });
      }
      await a.go(op,upload?'sent':'filesCopied');
      const positions=a.channels.map(c=>upload?c.offset:c.request.offset);
      assert.deepEqual(positions,point==='hash'?[0,2*MiB+6]:point==='first'?[0,0]:[0,786432,1572864]);
      assert.equal(await inspectFile(target),sum);
      assert.equal(a.keys.length,upload?0:5);assert.equal(a.picks.length,1);
      assert.equal(a.writes,upload?0:1);
    });
  }
  await scenario(side+'-cancel',async a=>{
    await setup(a);
    a.notify=r=>{if(r.status==='progress'&&r.amount>0)a.ex.cancel();};
    await a.go(op,'cancelled');await empty(a);
    assert.equal(a.channels.length,1);
  });
  await scenario(side+'-blur',async a=>{
    await setup(a);
    a.notify=r=>{if(r.status==='progress'&&r.amount>0){a.focused=false;a.ex.leave();}};
    await a.go(op,'cancelled');await empty(a);
    assert.equal(a.channels.length,1);
  });
  await scenario(side+'-abortBackoff',async a=>{
    await setup(a);a.mock.shortLease=true;
    actOnData(a,async(buf,c,cut)=>{if((c.put||c.get)>MiB)return cut();});
    a.notify=r=>{if(r.status==='resuming')setTimeout(()=>a.ex.cancel(),80);};
    await a.go(op,'cancelled');
    await eventually(()=>!a.pids.size);await empty(a);
    assert.equal(a.channels.length,1);
  });
  await scenario(side+'-badPayload',async a=>{
    await setup(a);let changed=false;
    actOnData(a,async buf=>{if(!changed){buf[buf.length-1]^=1;changed=true;}});
    await a.go(op,'integrity');await empty(a);
    assert.equal(a.channels.length,1);
  });
  await scenario(side+'-badPrefix',async a=>{
    await setup(a);
    actOnData(a,async(buf,c,cut)=>{
      if(c.index!==1)return;
      if((c.put||c.get)>MiB)return cut();
      buf[buf.length-1]^=1;
    });
    await a.go(op,'integrity');await empty(a);
    assert.equal(a.channels.length,2);
  });
  await scenario(side+'-changedSource',async a=>{
    const {file}=await setup(a);
    actOnData(a,async(buf,c,cut)=>{
      if(c.index===1&&(c.put||c.get)>MiB){
        await writeFile(file,'different');
        return cut();
      }
    });
    await a.go(op,'treeChanged');await empty(a);
    assert.equal(a.channels.length,2);
  });
  await scenario(side+'-earlyFailure',async a=>{
    await setup(a);
    a.beforeDial=async()=>{throw lost();};
    await a.go(op,'connection');await empty(a);
    assert.equal(a.channels.length,1);assert.equal(a.keys.length,0);
  });
  await scenario(side+'-closeDuringTransfer',async a=>{
    await setup(a);
    a.notify=r=>{if(r.status==='progress'&&r.amount>0)a.ex.close();};
    await a.ex.act(op);
    assert(!a.reports.at(-1).done);await empty(a);
    assert.equal(a.channels.length,1);
  });
}
await scenario('existingEmptyFolderOnResume',async a=>{
  const sample=await populate(a.source,MiB*2);a.chosen=sample.paths;
  await mkdir(a.dest);
  const before=await lstat(a.dest,{bigint:true});
  a.onSend=async(b,h,c,cut)=>{
    if(c.index!==1)return;
    if(c.put>=MiB)return cut();
    b[b.length-1]^=1;
  };
  await a.go('send','integrity');
  assert.equal((await lstat(a.dest,{bigint:true})).ino,before.ino);
  assert.deepEqual(await readdir(a.dest),[]);
});
await scenario('lostPublishReceipt',async a=>{
  const sample=await populate(a.source,MiB);a.chosen=sample.paths;
  a.onReply=(r,c,cut)=>r.done?cut():undefined;
  await a.go('send','uncertain');
  assert.equal(a.channels.length,1);
  await checkBatch(a.dest,sample);
});
await scenario('clipboardChangedOnResume',async a=>{
  const sample=await populate(a.home,MiB);a.mock.paths=sample.paths.map(p=>basename(p));
  a.onRead=async(b,c,cut)=>{
    if(c.index===1){await writeFile(a.revision,'3',{flag:'r+'});return cut();}
  };
  await a.go('copy','treeChanged');
  assert.deepEqual(await readdir(a.out),[]);
  assert.equal(a.channels.length,2);assert.equal(a.keys.length,5);assert.equal(a.writes,0);
});
await scenario('stagedChangedOnDisk',async a=>{
  const sample=await populate(a.home,MiB);a.mock.paths=sample.paths.map(p=>basename(p));
  a.onReply=async r=>{
    if(!r.hashes)return;
    const paths=await readdir(a.out);
    for(const path of paths)await writeFile(join(a.out,path),'tampered');
  };
  await a.go('copy','integrity');
  assert.deepEqual(await readdir(a.out),[]);assert.equal(a.writes,0);
});
await scenario('duplicateGestureDuringResume',async a=>{
  const sample=await populate(a.home,MiB);a.mock.paths=sample.paths.map(p=>basename(p));
  a.onRead=async(b,c,cut)=>{if(c.index===1)return cut();};
  a.notify=r=>{if(r.status==='resuming'){void a.ex.act('paste');void a.ex.act('copy');}};
  await a.go('copy','filesCopied');
  assert.equal(a.channels.length,2);assert.equal(a.keys.length,5);assert.equal(a.writes,1);
  assert.equal(a.picks.length,1);
});
await scenario('cancelBeforePublication',async a=>{
  const sample=await populate(a.source,2*MiB);a.chosen=sample.paths;
  a.onReply=async r=>{if(r.verified)a.ex.cancel();};
  await a.go('send','cancelled');
  assert.deepEqual(await readdir(a.home),[]);
});
await scenario('wrongReplyRefused',async a=>{
  const sample=await populate(a.home,MiB);a.mock.paths=sample.paths.map(p=>basename(p));
  a.onReply=async r=>{if(r.block)r.block=Number.MAX_SAFE_INTEGER;};
  await a.go('copy','integrity');
  assert.deepEqual(await readdir(a.out),[]);assert.equal(a.channels.length,1);
});
for(const toMac of [true,false]){
  await scenario(toMac?'remoteSyncFull':'localSyncFull',async a=>{
    const folder=join(toMac?a.source:a.home,'batch');
    await mkdir(folder);
    for(let i=0;i<18;i++)await writeFile(join(folder,i+'.dat'),String(i));
    if(toMac){
      a.chosen=[folder];a.mock.noSpace=true;
      await a.go('sendFolder','space');
      assert.deepEqual(await readdir(a.home),[]);
    }else{
      a.mock.paths=['batch'];
      const probe=await open(join(a.dir,'mock.json'),'a');
      const proto=Object.getPrototypeOf(probe),sync=proto.sync;
      await probe.close();
      let calls=0;
      try{
        proto.sync=async function(){
          if(++calls===6)throw Object.assign(Error('synthetic full disk'),{code:'ENOSPC'});
          return sync.call(this);
        };
        await a.go('copy','space');
      }finally{proto.sync=sync;}
      assert.equal(calls,16);
      assert.deepEqual(await readdir(a.out),[]);
    }
    assert.equal(a.channels.length,1);assert.equal(a.writes,0);
  });
}
await scenario('foreignPartPreserved',async a=>{
  const leaf='download';await writeFile(join(a.home,leaf),'ours');a.mock.paths=[leaf];
  let foreign;
  a.onReply=async r=>{
    if(!r.hashes)return;
    const names=await readdir(a.out);
    assert.equal(names.length,1);
    foreign=join(a.out,names[0]);
    await rename(foreign,join(a.out,'original'));
    await writeFile(foreign,'someone else',{flag:'wx'});
  };
  await a.go('copy','cleanup');
  assert.equal(await readFile(foreign,'utf8'),'someone else');
  assert.equal(await readFile(join(a.out,'original'),'utf8'),'ours');
  assert.equal(a.writes,0);
  await rename(foreign,join(a.out,'sentinel'));
});
for(const change of ['earlyAbort','lateAbort','badAcknowledgment']){
  await scenario('commit-'+change,async a=>{
    const sample=await populate(a.source,4096);a.chosen=sample.paths;
    a.notify=r=>{if(change==='earlyAbort'&&r.status==='publishing')a.ex.cancel();};
    a.onReply=async(r,c,cut)=>{
      if(!r.done)return;
      if(change==='lateAbort'){a.ex.cancel();return cut();}
      if(change==='badAcknowledgment')r.copied=null;
    };
    await a.go('send',change==='earlyAbort'?'cancelled':'uncertain');
    if(change==='earlyAbort'){
      assert.deepEqual(await readdir(a.home),[]);assert(!a.channels[0].publish);
    }else await checkBatch(a.dest,sample);
    assert.equal(a.channels.length,1);
  });
}
for(const files of [1,2])for(const fits of [false,true]){
  await scenario('preflight-'+files+'-'+(fits?'fit':'low'),async a=>{
    for(let i=0;i<files;i++){
      const path=join(a.source,'data'+i);
      await writeFile(path,Buffer.alloc(5000,i));a.chosen.push(path);
    }
    a.mock.capacity=5000*files*(files===1?1:2)-(fits?0:1);
    await a.go('send',fits?'sent':'space');
    if(fits)assert.equal((await readdir(a.dest)).length,files);
    else{
      assert.deepEqual(await readdir(a.home),[]);
      assert.equal(a.channels[0].put,0);
    }
  });
}
for(const mode of ['bad','lost','cancel']){
  await scenario('diskProgress-'+mode,async a=>{
    const input=join(a.source,'file');
    await writeFile(input,'text');a.chosen=[input];
    a.onReply=async(r,c,cut)=>{
      if(r.checking!==undefined&&c.index===1){
        if(mode==='lost')return cut();
        if(mode==='cancel'){a.ex.cancel();return;}
        r.checking=1000;
      }
    };
    await a.go('send',mode==='lost'?'sent':mode==='cancel'?'cancelled':'integrity');
    if(mode==='lost'){
      assert.equal(a.channels.length,2);assert.equal(a.channels[1].offset,4);
      assert.equal(await readFile(join(a.dest,'file'),'utf8'),'text');
    }else assert.deepEqual(await readdir(a.home),[]);
  });
}
await scenario('remoteSplitCorruption',async a=>{
  a.chosen=[];
  for(const name of ['first','second']){
    const file=join(a.source,name);
    await writeFile(file,'original');a.chosen.push(file);
  }
  a.mock.corruptSplit=true;
  await a.go('send','integrity');
  assert.deepEqual(await readdir(a.home),[]);
  assert.equal(a.channels.length,1);
});
for(const side of ['win','mac'])for(const mode of ['editChild','addChild']){
  await scenario(side+'-'+mode,async a=>{
    const edit=mode==='editChild';
    const src=join(side==='mac'?a.source:a.home,'docs');
    const dest=join(side==='mac'?a.dest:a.out,'docs');
    await mkdir(src);
    await writeFile(join(src,'owned.txt'),'draft');
    await writeFile(join(src,'tail.txt'),'tail');
    const leaf=edit?'owned.txt':'other.txt',value=edit?'external edit':'other';
    if(side==='mac'){
      a.local={kind:'files',paths:[src]};
      a.mock[mode]=true;
      await a.go('paste','cleanup');
      assert(!(await readdir(a.dir)).includes('copied'));
    }else{
      a.mock.paths=['docs'];
      a.notify=r=>{
        if(r.status==='publishing'&&r.amount===3)writeFileSync(join(dest,leaf),value,{flag:edit?'w':'wx'});
      };
      await a.go('copy','cleanup');
      assert.equal(a.writes,0);
    }
    assert.deepEqual(await readdir(dest),[leaf]);
    assert.equal(await readFile(join(dest,leaf),'utf8'),value);
    assert.equal(a.channels.length,1);
  });
}
await scenario('retriesExhausted',async a=>{
  const sample=await populate(a.home,2*MiB);a.mock.paths=sample.paths.map(p=>basename(p));
  a.onRead=(b,c,cut)=>cut();
  const start=performance.now();
  await a.go('copy','connection');
  assert(performance.now()-start>=11550);
  assert.equal(a.channels.length,5);
  assert.deepEqual(a.reports.filter(r=>r.status==='resuming').map(r=>r.amount),[1,2,3,4]);
  assert.deepEqual(await readdir(a.out),[]);assert.equal(a.picks.length,1);
  assert.equal(a.writes,0);assert.equal(a.keys.length,5);
});
await scenario('tenSecondOutage',async a=>{
  const sample=await populate(a.home,4*MiB);a.mock.paths=sample.paths.map(p=>basename(p));
  let start=0;
  a.onRead=async(_,c,cut)=>{
    if(c.index===1&&c.get>MiB){start=performance.now();return cut();}
  };
  a.beforeDial=async()=>{if(start&&performance.now()-start<10000)throw lost();};
  await a.go('copy','filesCopied');
  const elapsedMs=Math.round(performance.now()-start);
  assert(elapsedMs>=10000);
  assert(a.channels.at(-1).request.offset>=MiB-262144);
  assert.equal(a.picks.length,1);assert.equal(a.keys.length,5);assert.equal(a.writes,1);
  await checkBatch(a.out,sample);
  console.log('fileOutage='+JSON.stringify({elapsedMs,attempts:a.channels.length,offset:a.channels.at(-1).request.offset}));
});
