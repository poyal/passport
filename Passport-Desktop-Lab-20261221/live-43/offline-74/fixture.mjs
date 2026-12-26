import {make} from '../offline-63/fixtures.mjs';
import {writeSync} from 'node:fs';
const width=Number(process.argv[3]??1280);
if(![1280,5120].includes(width))throw Error('size');
function send(data){
    for(let i=0;i<data.length;) i+=writeSync(1,data,i,Math.min(data.length-i,65536));
}
const word=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);send(b)};
word(width);word(width*9/16);
const motion=process.argv[4]==='--motion';
let seed=746;
for(const k of ['repeat','partial','mixed']){
    const b=make(motion?'mixed':k,width,width*9/16,motion?++seed:746);
    word(b.length);send(b);
}
