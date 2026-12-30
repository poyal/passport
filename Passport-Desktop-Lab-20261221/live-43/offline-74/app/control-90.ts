// Only fixed numeric RFB actions may cross the private display port.
// No key names, clipboard contents, file paths or transport bytes.
export type Input=[number,number,number];
export const release=():Input=>[-3,0,0];
export const command=0xffeb;
export function validInput(v:unknown):v is Input{
  if(!Array.isArray(v)||v.length!==3||!v.every(Number.isSafeInteger))return false;
  const [op,a,b]=v;
  if(op===-3)return a===0&&b===0;
  if(op===-1)return a>=0&&a<1440*65536&&a%65536<2560&&b>=0&&b<24;
  return op===-2&&(b===0||b===1)&&(a>=32&&a<=126||a>=0xff50&&a<=0xff57||
    a>=0xffbe&&a<=0xffc9||[0xff08,0xff09,0xff0d,0xff1b,0xffff,0xffe1,0xffe3,command,0xffe9,0xffe7].includes(a));
}

export function point(r:{left:number,top:number,width:number,height:number},x:number,y:number,drag=false){
  const scale=Math.min(r.width/2560,r.height/1440);
  if(!Number.isFinite(scale)||scale<=0)return;
  const px=(x-r.left-(r.width-2560*scale)/2)/scale;
  const py=(y-r.top-(r.height-1440*scale)/2)/scale;
  if(!Number.isFinite(px)||!Number.isFinite(py)||!drag&&(px<0||py<0||px>=2560||py>=1440))return;
  return Math.min(1439,Math.max(0,Math.round(py)))*65536+Math.min(2559,Math.max(0,Math.round(px)));
}
export function buttonMask(buttons:number){
  // DOM uses bit 1 for the right button. RFB uses it for the middle.
  return (buttons&1)|((buttons&2)<<1)|((buttons&4)>>1);
}
const symbols:Record<string,number>={
  Backspace:0xff08,Tab:0xff09,Enter:0xff0d,NumpadEnter:0xff0d,Escape:0xff1b,
  Home:0xff50,ArrowLeft:0xff51,ArrowUp:0xff52,ArrowRight:0xff53,ArrowDown:0xff54,
  PageUp:0xff55,PageDown:0xff56,End:0xff57,Delete:0xffff,
  ShiftLeft:0xffe1,ShiftRight:0xffe1,ControlLeft:0xffe3,ControlRight:0xffe3,
  AltLeft:0xffe7,AltRight:0xffe7,MetaLeft:command,MetaRight:command
};
export function keysym(code:string,key:string,shift=false){
  if(Object.hasOwn(symbols,code))return symbols[code];
  if(/^F([1-9]|1[0-2])$/.test(code))return 0xffbd+Number(code.slice(1));
  if(shift&&/^[a-z]$/.test(key))return key.toUpperCase().charCodeAt(0);
  if(key.length===1&&key.charCodeAt(0)>=32&&key.charCodeAt(0)<=126)return key.charCodeAt(0);
  if(/^Key[A-Z]$/.test(code))return (shift?code.slice(3):code.slice(3).toLowerCase()).charCodeAt(0);
  return 0;
}
