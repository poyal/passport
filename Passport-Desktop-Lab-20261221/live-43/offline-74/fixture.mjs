import {make} from '../offline-63/patterns.mjs';
import {writeSync} from 'node:fs';
const regions=process.argv[4]==='--region-band';
const width=regions?864:Number(process.argv[3]??1280);
if(!regions&&![1280,5120].includes(width))throw Error('size');
function send(data){
    for(let i=0;i<data.length;) i+=writeSync(1,data,i,Math.min(data.length-i,65536));
}
const word=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);send(b)};
const height=regions?640:width*9/16-(process.argv[4]==='--motion-band'?8:0);
word(width);word(height);
const motion=regions||['--motion','--motion-band'].includes(process.argv[4]);
let seed=746;
for(const k of ['repeat','partial','mixed']){
    const b=make(motion?'mixed':k,width,height,motion?++seed:746);
    word(b.length);send(b);
}
