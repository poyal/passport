// Lab adapter for the pinned noVNC-ARD module in ../mvs-config.ps1.
// The worker consumes each blit synchronously before starting the next.
const white = new Uint8Array([255,255,255,255]);
const black = new Uint8Array([0,0,0,255]);
const lookup = new Uint32Array(256*8);
for(let bits=0;bits<256;bits++){
    for(let x=0;x<8;x++){
        lookup[bits*8+x]=new Uint32Array((bits & (128>>x) ? white : black).buffer)[0];
    }
}
function row8(src,i,dst,j){
    dst[j]=src[i];dst[j+1]=src[i+1];dst[j+2]=src[i+2];dst[j+3]=src[i+3];
    dst[j+4]=src[i+4];dst[j+5]=src[i+5];dst[j+6]=src[i+6];dst[j+7]=src[i+7];
}
export function optimized(Base){
    for(const name of ['_decodeTwoColorBW','_decodeDCT','_putTile','_blitRegion','_copyTileDesc']){
        if(typeof Base.prototype[name]!=='function')throw Error('decoder revision');
    }
    return class LabTiles extends Base {
        lastDct=-1;
        lastSeq=-1;
        repeat=new Uint32Array(64);
        output=new Uint8Array(0);
        _decodeTwoColorBW(bits){
            // Map an aligned, complete row to 8 opaque RGBA values.
            if(bits._bitPos!==0||bits._length-bits._bytePos<9)return super._decodeTwoColorBW(bits);
            let offset=bits._bytePos;
            const data=bits._data,base=bits._offset,mask=data[base+offset++];
            for(let y=0;y<8;y++){
                const b=(mask&(128>>y))?255:data[base+offset++];
                row8(lookup,b*8,this._tileBuf32,y*8);
            }
            bits._bytePos=offset;
        }
        _decodeDCT(bits,lo,hi,index,prior){
            // Only an explicit repeat from this full update can skip IDCT.
            // No inference from equality of the compressed bytes across frames.
            if(prior>=0&&prior===this.lastDct&&this._frameSeq===this.lastSeq&&
               bits._bytePos<bits._length&&(bits._data[bits._offset+bits._bytePos]&(128>>bits._bitPos))){
                bits.readBit();
                this._copyTileDesc(prior,index);
                this._tileBuf32.set(this.repeat);
            }else{
                super._decodeDCT(bits,lo,hi,index,prior);
                this.repeat.set(this._tileBuf32);
            }
            this.lastSeq=this._frameSeq;
            this.lastDct=index;
        }
        _putTile(x,y,w,h){
            if(w!==8||h!==8)return super._putTile(x,y,w,h);
            const stride=this._fbWidth;
            for(let j=0;j<8;j++)row8(this._tileBuf32,8*j,this._fb32,(y+j)*stride+x);
        }
        _blitRegion(display,x,y,w,h){
            if(x===0&&w===this._fbWidth){
                display.blitImage(x,y,w,h,this._fb,y*w*4);
                return;
            }
            const n=w*h*4;
            if(this.output.length<n)this.output=new Uint8Array(n);
            const row=4*w,step=4*this._fbWidth;
            for(let i=0,p=step*y+x*4;i<n;i+=row,p+=step){
                this.output.set(this._fb.subarray(p,p+row),i);
            }
            display.blitImage(x,y,w,h,this.output,0);
        }
    };
}
