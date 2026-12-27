// One full RGBA reference per tab, retained only when the trial requests it.
// Kinds 3 and 4 update that reference in the same order as the native sender.
type Region={x:number,y:number,w:number,h:number};
export class Baselines {
  private readonly frames=new Map<string,Uint8Array>();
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
