// Throwaway X.224/TLS endpoint. Reads a synthetic in-memory key on stdin.
// One loopback connection, no login handler, no file or certificate store.
import {createServer} from 'node:net';
import {createSecureContext,TLSSocket} from 'node:tls';
import {createPrivateKey} from 'node:crypto';
import {once} from 'node:events';
import {basename} from 'node:path';

async function main(){
  if(!/^tabs68-[0-9a-f]{8}$/.test(basename(process.cwd())))throw Error();
  const lines=[];
  for await(const b of process.stdin)lines.push(b);
  const [mode,der,privateKey]=Buffer.concat(lines).toString('ascii').trim().split(/\r?\n/);
  const ctx=createSecureContext({
    cert:'-----BEGIN CERTIFICATE-----\n'+der+'\n-----END CERTIFICATE-----\n',
    key:createPrivateKey({key:Buffer.from(privateKey,'base64'),format:'der',type:'pkcs8'}).export({format:'pem',type:'pkcs8'}),
    minVersion:'TLSv1.2',maxVersion:'TLSv1.2'
  });
  lines.forEach(b=>b.fill(0));
  let accepted=false,valid=false,secure=false,extra=0,delay;
  const done=Promise.withResolvers();
  const server=createServer(sock=>{
    if(accepted){sock.destroy();return;}
    accepted=true;server.close();
    sock.setNoDelay(true);
    sock.on('error',()=>{});
    let first=Buffer.alloc(0);
    const onClose=()=>{clearInterval(delay);done.resolve();};
    sock.once('close',onClose);
    const count=data=>{extra+=data.length;};
    const receive=data=>{
      first=Buffer.concat([first,data]);
      if(first.length<19)return;
      sock.off('data',receive);
      valid=first.equals(Buffer.from('030000130ee000000000000100080003000000','hex'));
      if(!valid){sock.destroy();return;}
      const response=Buffer.from('030000130ed000001234000200080002000000','hex');
      if(mode==='short'){sock.on('data',count);sock.end(response.subarray(0,17));return;}
      if(mode==='refused')response[11]=3;
      if(mode==='noNla')response[15]=1;
      if(mode==='otherLength')response[3]=16;
      if(['refused','noNla','otherLength'].includes(mode)){
        sock.on('data',count);sock.end(response);return;
      }
      function upgrade(){
        sock.pause();
        const tls=new TLSSocket(sock,{isServer:true,secureContext:ctx,requestCert:false});
        tls.on('error',()=>tls.destroy());
        tls.on('data',count);
        tls.once('secure',()=>{secure=true;});
        tls.once('close',onClose);
        tls.resume();
      }
      if(mode==='slow'||mode==='split'){
        let i=0;
        const part=()=>{
          if(sock.destroyed){clearInterval(delay);return;}
          sock.write(response.subarray(i,i+1));
          if(++i===response.length){clearInterval(delay);upgrade();}
        };
        delay=setInterval(part,mode==='slow'?550:4);
        part();
      }else{sock.write(response);upgrade();}
    };
    sock.on('data',receive);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  if(server.address().address!=='127.0.0.1')throw Error();
  console.log(server.address().port);
  await done.promise;
  if(!accepted||!valid||server.listening||extra)throw Error();
  console.log(secure?'tls-no-data':'closed-no-data');
}
const alarm=setTimeout(()=>process.exit(3),14000);
try{await main();clearTimeout(alarm);}
catch{process.exit(2);}
