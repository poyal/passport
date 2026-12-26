import {make} from './fixtures.mjs';
for(const [w,h,pattern] of [[1280,720,'mixed'],[1280,720,'partial'],[5120,2880,'mixed']]){
    for(let i=0;i<4;i++){
        const kind=pattern==='partial'&&i%2===0?'repeat':pattern;
        console.log(make(kind,w,h,6100+i).toString('base64'));
    }
}
