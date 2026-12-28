// One full RGBA reference per tab, retained only when the trial requests it.
// Kinds 3 and 4 update that reference in the same order as the native sender.
type Region={x:number,y:number,w:number,h:number};
// Four opaque pixels occupy three little-endian words in transit. Preserve
// the exact compact mask and restore alpha before applying any delta.
export function unpackRgb(data:Uint8Array,bytes:number,delta:boolean,reuse?:Uint8Array){
  const mask=delta?bytes/128:0;
  if(!Number.isSafeInteger(bytes)||bytes<1048576||bytes>5120*2880*4||
     (delta&&bytes%512!==0)||data.byteOffset%4||data.length<=mask||(data.length-mask)%12)
    throw Error('Invalid RGB packet');
  const size=mask+(data.length-mask)/3*4;
  if(size<1048576||(delta?size>=bytes:size!==bytes))throw Error('Invalid RGB length');
  const src=new Uint32Array(data.buffer,data.byteOffset+mask,(data.length-mask)/4);
  if(reuse&&(delta||reuse.length!==size||reuse.byteOffset%4||reuse.buffer===data.buffer))
    throw Error('Invalid RGB destination');
  const result=reuse??new Uint8Array(size),dst=new Uint32Array(result.buffer,result.byteOffset+mask,(size-mask)/4);
  if(mask)result.set(data.subarray(0,mask));
  for(let i=0,j=0;i<src.length;i+=3,j+=4){
    const x=src[i],y=src[i+1],z=src[i+2];
    dst[j]=x|0xff000000;
    dst[j+1]=(x>>>24)|(y<<8)|0xff000000;
    dst[j+2]=(y>>>16)|(z<<16)|0xff000000;
    dst[j+3]=(z>>>8)|0xff000000;
  }
  return result;
}
// In-flight data stays separate from the committed baseline. Only the
// final display message can release a complete payload to the decoder.
type Part={sequence:number,total:number,offset:number,rgba:Uint8Array};
type Assembly={sequence:number,step:number,cursor:number,data:Uint8Array,joinUs:number};
export class Assemblies {
  private readonly active=new Map<string,Assembly>();
  forget(id:string){this.active.delete(id);}
  clear(){this.active.clear();}
  push(id:string,p:Part){
    const {sequence,total,offset,rgba}=p;
    if(!Number.isSafeInteger(sequence)||sequence<1||sequence>0xffffffff||
       !Number.isSafeInteger(total)||total<1048576||total>5120*2880*4||
       !Number.isSafeInteger(offset)||offset<0||!(rgba instanceof Uint8Array)||
       ![262144,524288,1048576].includes(rgba.length)||offset+rgba.length>=total)
      throw Error('Invalid image fragment');
    const start=performance.now();
    let a=this.active.get(id);
    if(!a){
      if(offset!==0||this.active.size>=4)throw Error('Missing first fragment');
      a={sequence,step:rgba.length,cursor:0,data:new Uint8Array(total),joinUs:0};
      this.active.set(id,a);
    }
    if(a.sequence!==sequence||a.cursor!==offset||a.data.length!==total||a.step!==rgba.length)
      throw Error('Mismatched image fragment');
    a.data.set(rgba,offset);a.cursor+=rgba.length;
    a.joinUs+=(performance.now()-start)*1000;
  }
  finish(id:string,sequence:number,total:number,rgba:Uint8Array){
    const a=this.active.get(id);
    if(!a){
      if(total!==rgba.byteLength)throw Error('Incomplete image');
      return {data:rgba,joinUs:0};
    }
    this.active.delete(id);
    if(a.sequence!==sequence||total!==a.data.length||!(rgba instanceof Uint8Array)||
       !rgba.length||rgba.length>a.step||a.cursor+rgba.length!==total)
      throw Error('Invalid final fragment');
    const start=performance.now();
    a.data.set(rgba,a.cursor);
    return {data:a.data,joinUs:Math.round(a.joinUs+(performance.now()-start)*1000)};
  }
}
// Independent of the retained delta reference. Validate the complete index
// stream as it is expanded and reject any truncated or oversized packet.
export function expandBlocks(data:Uint8Array,max:number){
  if(data.byteOffset%4||data.byteLength<24||data.byteLength%4||!Number.isSafeInteger(max)||
     max>5120*2880*4)throw Error('Invalid block payload');
  const header=new Uint32Array(data.buffer,data.byteOffset,2);
  const bytes=header[0],entries=header[1],prefix=bytes%32,n=(bytes-prefix)/16,offset=8+prefix+n*2;
  if(bytes<1048576||bytes>max||bytes%4||!entries||entries>Math.min(n/4,32768)||
     offset+entries*16!==data.byteLength)throw Error('Invalid block table');
  const codes=new Uint16Array(data.buffer,data.byteOffset+8+prefix,n);
  const words=new Uint32Array(data.buffer,data.byteOffset+offset,entries*4);
  const dst=new Uint32Array(bytes/4);
  if(prefix)new Uint8Array(dst.buffer,0,prefix).set(data.subarray(8,8+prefix));
  for(let i=0;i<n;i++){
    const code=codes[i];
    if(code>=entries)throw Error('Invalid block index');
    const a=code*4,b=i*4+prefix/4;
    dst[b]=words[a];dst[b+1]=words[a+1];dst[b+2]=words[a+2];dst[b+3]=words[a+3];
  }
  return new Uint8Array(dst.buffer);
}
export class Baselines {
  private readonly frames=new Map<string,Uint8Array>();
  // Overwrite only a complete replacement. No speculative credits.
  destination(id:string,kind:number,bytes:number){
    const frame=kind===1?this.frames.get(id):undefined;
    return frame&&frame.length===bytes&&frame.byteOffset%4===0?frame:undefined;
  }
  forget(id:string){this.frames.delete(id);}
  clear(){this.frames.clear();}
  expand(id:string,kind:number,payload:Uint8Array,bytes:number,boxes:Region[]=[],width=0){
    if(!kind)return payload;
    if(bytes<1048576||bytes%512||bytes>5120*2880*4)throw Error('Bad base size');
    if(kind===1&&payload.byteLength===bytes){
      this.frames.set(id,payload);
      return payload;
    }
    const base=this.frames.get(id);
    if(!base||base.byteLength!==bytes)throw Error('Missing baseline');
    if(kind===2)return this.apply(base,payload);
    const height=bytes/(4*width);
    if((kind!==3&&kind!==4)||!Number.isInteger(width)||width<1||width>5120||
      !Number.isInteger(height)||height>2880||!boxes.length||boxes.length>512)throw Error('Bad patch header');
    let length=0;
    for(const {x,y,w,h} of boxes){
      if(![x,y,w,h].every(Number.isInteger)||x<0||y<0||w<1||h<1||x+w>width||y+h>height)
        throw Error('Bad patch bounds');
      length+=4*w*h;
    }
    if(length>bytes||kind===3&&length!==payload.byteLength||
      kind===4&&(length<32768||length%512))throw Error('Bad patch size');
    const data=kind===3?payload:new Uint8Array(length);
    const rows=(save:boolean)=>{
      let off=0;
      for(const r of boxes)for(let j=0;j<r.h;j++){
        const p=4*((r.y+j)*width+r.x),n=4*r.w;
        if(save)base.set(data.subarray(off,off+n),p);
        else data.set(base.subarray(p,p+n),off);
        off+=n;
      }
    };
    if(kind===4){rows(false);this.apply(data,payload);}
    rows(true);
    return data;
  }
  private apply(base:Uint8Array,payload:Uint8Array){
    const bytes=base.byteLength,mask=bytes/128;
    if(payload.byteLength<mask||payload.byteLength>=bytes||(payload.byteLength-mask)%16||
      ((base.byteOffset|payload.byteOffset)&3))throw Error('Bad delta');
    const dst=new Uint32Array(base.buffer,base.byteOffset,bytes/4);
    const src=new Uint32Array(payload.buffer,payload.byteOffset,payload.byteLength/4);
    let read=mask/4;
    for(let i=0;i<mask;i++){
      let bits=payload[i];
      while(bits){
        if(read+4>src.length)throw Error('Short delta');
        const offset=i*32+(31-Math.clz32(bits&-bits))*4;
        dst[offset]=src[read++];dst[offset+1]=src[read++];
        dst[offset+2]=src[read++];dst[offset+3]=src[read++];
        bits&=bits-1;
      }
    }
    if(read!==src.length)throw Error('Excess delta');
    return base;
  }
}
