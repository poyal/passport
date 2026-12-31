// The server and pinned client entry are derived from the same ephemeral
// local key. Use Node's standard PEM encoding accepted by ssh2. The
// private key stays in memory. No fallback or host verification changes.
import {generateKeyPairSync} from 'node:crypto';
import assert from 'node:assert/strict';
import {basename} from 'node:path';
import ssh2 from 'ssh2';

export function fixtureHost(){
  const {privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const pem=privateKey.export({type:'sec1',format:'pem'});
  const key=ssh2.utils.parseKey(pem);
  if(key instanceof Error||!key.isPrivateKey()||key.type!=='ecdsa-sha2-nistp256')
    throw Error('fixture host key format');
  const publicLine=key.type+' '+key.getPublicSSH().toString('base64');
  const client=ssh2.utils.parseKey(publicLine);
  if(client instanceof Error||client.isPrivateKey()||!client.getPublicSSH().equals(key.getPublicSSH()))
    throw Error('fixture public key format');
  return {private:pem,public:publicLine};
}

if(basename(process.argv[1])==='test-fixture-key-95.mjs'){
  assert.equal(process.argv.length,2);
  const count=1024;
  for(let i=0;i<count;i++){
    const host=fixtureHost();
    const server=new ssh2.Server({hostKeys:[host.private]});
    assert(!server.listening);
  }
  console.log('fixtureKeyFormats='+count);
}
