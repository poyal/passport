// One full RGBA reference per tab, retained only when the trial requests it.
// Sparse ordinary boxes are independent of this reference. They never need
// to be applied here because a delta always replaces the entire canvas.
export class Baselines {
  private readonly frames=new Map<string,Uint8Array>();
  forget(id:string){this.frames.delete(id);}
  clear(){this.frames.clear();}
  expand(id:string,kind:number,payload:Uint8Array,bytes:number){
    if(!kind)return payload;
    if(bytes<1048576||bytes%512||bytes>5120*2880*4)throw Error('Bad base size');
    if(kind===1&&payload.byteLength===bytes){
      this.frames.set(id,payload);
      return payload;
    }
    const base=this.frames.get(id),mask=bytes/128;
    if(kind!==2||!base||base.byteLength!==bytes||payload.byteLength<mask||
      payload.byteLength>=bytes||(payload.byteLength-mask)%16||
      (base.byteOffset|payload.byteOffset)&3)throw Error('Bad delta');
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
