// Real Windows OpenSSH client, ephemeral SSH server, TCP relay and real
// transfer processes. Both listeners are local. The only allowed command
// is an unpredictable test id and never interpreted as code or a path.
import assert from 'node:assert/strict';
import {join,basename} from 'node:path';
import {writeFile,readFile,mkdir,readdir} from 'node:fs/promises';
import {createServer,connect} from 'node:net';
import {Transform} from 'node:stream';
import {setTimeout as delay} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import ssh2 from 'ssh2';
import {fixtureHost} from './test-fixture-key-95.mjs';
import {scenario,makeFile,inspectFile,MiB,eventually} from './test-fixture-93.mjs';

const loop='127.0.0.1';
async function bind(server){
  server.listen(0,loop);
  await once(server,'listening');
  const addr=server.address();
  assert.equal(addr.address,loop);
  return addr.port;
}
export async function verify(a,interact,round=1,variant='normal'){
  assert(Number.isInteger(round)&&round>=1&&round<=90);
  assert(['normal','expiry','silent'].includes(variant));
  const silent=variant==='silent';
  const blackouts=[0,0],cut=new Set();
  let uploading=true,shaped=0;
  const name='ssh-roundtrip-'+round+'.bin';
  const input=join(a.source,name);
  const size=12*MiB+831;
  const checksum=await makeFile(input,size);
  const host=fixtureHost();
  const user='lab'+randomBytes(10).toString('hex');
  const clients=new Set(),sockets=new Set(),helpers=new Set();
  const pauses=[];
  const pending=new Map();
  let handshakes=0,commands=0,drops=0,stalls=0,current;
  const server=new ssh2.Server({hostKeys:[host.private]},connection=>{
    clients.add(connection);
    connection.on('error',()=>{});
    connection.on('handshake',()=>handshakes++);
    connection.on('close',()=>clients.delete(connection));
    connection.on('authentication',ctx=>{
      if(ctx.username===user&&ctx.method==='none')ctx.accept();
      else ctx.reject();
    });
    connection.on('ready',()=>connection.on('session',(accept)=>{
      accept().on('exec',(open,reject,request)=>{
        const item=pending.get(request.command);
        if(!item)return reject();
        const {start,call}=item;
        pending.delete(request.command);commands++;
        const channel=open();
        const child=start();
        helpers.add(child);
        const closed=()=>{
          channel.unpipe(child.stdin);child.stdout.unpipe(channel);
          child.stdin.end();child.stdout.destroy();
        };
        child.on('error',e=>a.errors.push(e.code));
        child.stdin.on('error',()=>{});
        child.stdout.on('error',()=>{});
        child.stderr.on('data',b=>a.errors.push(b.toString().slice(0,350)));
        channel.on('error',()=>{});
        channel.once('close',closed);
        connection.once('close',closed);
        child.once('close',code=>{
          helpers.delete(child);
          if(code!==0)a.errors.push('helper '+code);
          if(!channel.destroyed){channel.exit(code??1);channel.end();}
        });
        channel.on('data',block=>{call.forwarded=(call.forwarded??0)+block.length;});
        channel.pipe(child.stdin);
        child.stdout.pipe(channel,{end:false});
      });
    }));
  });
  const sshPort=await bind(server);
  const relay=createServer(local=>{
    const c=current;
    if(!c||c.connected){local.destroy();return;}
    c.connected=true;
    const remote=connect(sshPort,loop);
    const relays=[],waiting=[],delayed=new Set();
    const up=uploading,direction=up?local:remote,side=up?0:1;
    let silentSince;
    const disconnect=()=>{
      clearTimeout(timer);
      for(const id of delayed)clearTimeout(id);
      delayed.clear();
      if(silentSince!==undefined){
        blackouts[side]=Math.round(performance.now()-silentSince);
        silentSince=undefined;
      }
      waiting.length=0;
      for(const pipe of relays)pipe.destroy();
      remote.destroy();local.destroy();
    };
    let timer,paused=false;
    for(const s of [local,remote]){
      sockets.add(s);s.setNoDelay(true);
      s.on('error',disconnect);
      s.once('close',()=>{clearTimeout(timer);sockets.delete(s);disconnect();});
    }
    let bytes=0,triggered=false;
    for(const [from,to] of [[local,remote],[remote,local]]){
      const relay=new Transform({transform(chunk,_,done){
        if(from===direction)bytes+=chunk.byteLength;
        const delivered=up?(c.forwarded??0):c.get;
        if(!triggered&&from===direction&&bytes>=3*MiB&&delivered>=1.5*MiB){
          triggered=true;
          if(!cut.has(side)){
            // A hard TCP cut, only after a genuine mid-file checkpoint.
            c.linkDropped=true;c.lostAt=performance.now();
            drops++;cut.add(side);
            if(silent){
              // Wait for a client keepalive timeout or close the link at
              // 29 s. A replacement channel may race the first helper.
              paused=true;silentSince=c.lostAt;
              timer=setTimeout(disconnect,29000);
              return;
            }
            disconnect();done();return;
          }
          // Hold both directions. A stream 'drain' cannot accidentally
          // reopen this gate. Each transform can hold only one callback.
          const start=performance.now();
          paused=true;stalls++;
          timer=setTimeout(()=>{
            pauses.push(Math.round(performance.now()-start));
            paused=false;
            for(const resume of waiting.splice(0))resume();
          },10010);
        }
        if(paused)waiting.push(()=>done(null,chunk));
        else if(silent){
          // Vary the relay's per-chunk wait. Real TCP ordering and the
          // unmodified production client keepalive options stay in force.
          const id=setTimeout(()=>{delayed.delete(id);done(null,chunk);},3+(shaped++*7)%10);
          delayed.add(id);
        }else done(null,chunk);
      }});
      relay.on('error',disconnect);relays.push(relay);
      from.pipe(relay).pipe(to);
    }
  });
  const port=await bind(relay);
  try{
    const known=join(a.dir,'fixture-known-hosts-'+round);
    await writeFile(known,'['+loop+']:'+port+' '+host.public.trim()+'\n',{flag:'wx'});
    a.link=async(start,c)=>{
      current=c;
      const token='fixture-'+randomBytes(24).toString('hex');
      pending.set(token,{start,call:c});
      const args=['-T','-F','none','-q','-o','BatchMode=yes','-o','ConnectTimeout=6',
        '-o','ConnectionAttempts=1','-o','StrictHostKeyChecking=yes','-o','UpdateHostKeys=no',
        '-o','IdentitiesOnly=yes','-o','IdentityAgent=none','-o','IdentityFile=none','-o','PreferredAuthentications=none',
        '-o','ForwardAgent=no','-o','ClearAllForwardings=yes','-o','GlobalKnownHostsFile=none',
        '-o','UserKnownHostsFile='+basename(known),'-o','ServerAliveInterval=8','-o','ServerAliveCountMax=2',
        '-l',user,'-p',String(port),loop,token];
      const env={SystemRoot:process.env.SystemRoot,ProgramData:process.env.ProgramData,
        WINDIR:process.env.WINDIR,USERPROFILE:a.dir,HOME:a.dir,TEMP:a.dir,TMP:a.dir};
      return spawn(join(process.env.SystemRoot,'System32','OpenSSH','ssh.exe'),args,
        {cwd:a.dir,env,stdio:'pipe',windowsHide:true});
    };
    if(variant==='expiry'){
      // Keep the actual client and the upload helper as distinct
      // processes. The receiver outlives the broken TCP connection.
      a.notify=r=>{if(r.status==='resuming')a.ex.cancel();};
      a.chosen=[input];
      await a.go('send','cancelled');
      await eventually(async()=>!a.pids.size&&!clients.size&&!sockets.size&&
        (await readdir(a.dest)).some(n=>n.endsWith('.resume')));
      assert.deepEqual([handshakes,commands,drops,helpers.size],[1,1,1,1]);
      const stopped=a.channels[0].lostAt;
      await delay(Math.max(0,stopped+42000-performance.now()));
      assert.equal(helpers.size,1);
      await eventually(()=>!helpers.size,12000);
      const elapsedMs=Math.round(performance.now()-stopped);
      assert(elapsedMs>=45000&&elapsedMs<54000);
      assert.deepEqual(await readdir(a.home),[]);
      console.log('sshExpiryMs='+elapsedMs);
      return;
    }
    const folder='폴더 🌏 '+round,text='Windows → Mac\n한국어 English';
    await mkdir(join(a.source,folder,'empty'),{recursive:true});
    await writeFile(join(a.source,folder,'파일.txt'),text);
    const gesture=interact??a.go;
    a.local={kind:'files',paths:[input,join(a.source,folder)]};
    await gesture('paste','filesPasted');
    assert.equal(await inspectFile(join(a.dest,name)),checksum);
    uploading=false;
    a.mock.paths=JSON.parse(await readFile(join(a.dir,'copied'),'ascii'));
    await gesture('copy','filesCopied');
    assert.equal(await inspectFile(join(a.out,name)),checksum);
    assert.equal(await readFile(join(a.out,folder,'파일.txt'),'utf8'),text);
    assert.deepEqual(await readdir(join(a.out,folder,'empty')),[]);
    assert.deepEqual(a.local.paths,[join(a.out,name),join(a.out,folder)]);
    await eventually(()=>!helpers.size&&!clients.size&&!sockets.size&&!a.pids.size);
    const filePeers=a.channels.length;
    assert(filePeers>=4&&filePeers<=(silent?10:4));
    assert.deepEqual([handshakes,commands,drops,stalls,pending.size],[filePeers,filePeers,2,2,0]);
    assert.deepEqual([a.keys.length,a.confirms,a.picks.length,a.writes],[5,1,1,1]);
    const retries=a.reports.filter(v=>v.status==='resuming').map(v=>v.amount);
    if(!silent)assert.deepEqual(retries,[1,1]);
    assert.equal(retries.length,filePeers-2);
    const offsets=a.channels.map(c=>c.offset??c.request?.offset).filter(v=>v>0);
    assert.equal(offsets.length,2);
    for(const p of offsets)assert(p>=MiB&&p<size-MiB);
    assert(pauses.length===2&&pauses.every(ms=>ms>=10000));
    console.log('sshReport='+JSON.stringify({size,handshakes,commands,drops,stalls,pauses,offsets,
      processes:helpers.size+a.pids.size,sockets:sockets.size,clients:clients.size}));
    if(silent){
      assert(blackouts.every(t=>t>=15000&&t<35000));
      assert(shaped>150);
      console.log('silentReport='+JSON.stringify({blackouts,pauses,shaped,retries,offsets,handshakes,commands}));
      return;
    }
    const mixed='한글 · English 👋\r\n줄바꿈 e\u0301 🍀';
    a.local={kind:'text',text:mixed};
    await gesture('paste','pasted');
    const payload=await readFile(join(a.dir,'text'),'utf8');
    assert.equal(payload,mixed);
    a.mock.paths=[];a.mock.text=payload;
    a.local=undefined;
    await gesture('copy','copied');
    assert.deepEqual(a.local,{kind:'text',text:mixed});
    const inputText='한글 입력 · English 🐈';
    await gesture('insert','inserted',inputText);
    assert.equal(await readFile(join(a.dir,'text'),'utf8'),inputText);
    assert.deepEqual(a.keys.filter(k=>k[0]===-2&&k[2]===1&&k[1]<128).map(k=>k[1]),[99,118,99,118]);
    assert.deepEqual([a.confirms,a.picks.length,a.writes],[2,1,2]);
    await eventually(()=>!helpers.size&&!clients.size&&!sockets.size&&!a.pids.size);
    assert.deepEqual([handshakes,commands,drops,stalls,a.channels.length,pending.size],[7,7,2,2,7,0]);
    console.log('sshText='+JSON.stringify({roundTrip:true,insert:true,handshakes,commands,
      processes:helpers.size+a.pids.size,sockets:sockets.size,clients:clients.size}));
  }finally{
    a.link=undefined;
    for(const s of sockets)s.destroy();
    for(const c of clients)c.end();
    for(const p of helpers){
      const closed=once(p,'close').catch(()=>{});
      if(p.exitCode===null)p.kill();
      await closed;
    }
    for(const s of [relay,server])await new Promise(resolve=>s.close(resolve));
    assert(!relay.listening);
    console.log('sshFixtureClosed=1');
  }
}
if(basename(process.argv[1])==='test-ssh-94.mjs'){
  const silent=process.argv[3]==='--silent';
  await scenario(silent?'silentSsh':'localSsh',a=>verify(a,undefined,1,silent?'silent':'normal'));
}
