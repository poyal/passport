// A lab-only adapter. Keep the pinned parser, DPCM prediction, cache and all
// descriptor writes. Only the last coefficient-to-pixel step changes.
const little=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;
const clip=n=>n<0?0:n>255?255:n;
function solid(a,k){
    // Ignore the signed 16-bit DC term, never miss a nonzero AC coefficient.
    if((a[k]&0xffff0000)|a[k+1])return false;
    let x=a[k+2]|a[k+3];
    for(let end=k+32,j=k+4;j<end;j+=4)x|=a[j]|a[j+1]|a[j+2]|a[j+3];
    return x===0;
}
export function renderer(Base,tables,idctFlat){
    if(!little||typeof Base.prototype._dequantAndRender!=='function')throw Error('unsupported tile layout');
    const {CR_R_TAB:red,CB_B_TAB:blue,CB_G_TAB:greenB,CR_G_TAB:greenR}=tables;
    return class SparseTiles extends Base {
        constructor(){
            super();
            const c=this._coeffs;
            if(!(c instanceof Int16Array)||c.length!==192)throw Error('unexpected coefficients');
            this.words63=new Uint32Array(c.buffer,c.byteOffset,96);
        }
        _dequantAndRender(){
            const a=this.words63,coeff=this._coeffs;
            if(coeff.buffer!==a.buffer||coeff.byteOffset!==a.byteOffset)return super._dequantAndRender();
            if(!solid(a,32)||!solid(a,64))return this.renderChroma63();
            const q=this._chromaQuant[0];
            const b=idctFlat(coeff[64]*q),r=idctFlat(coeff[128]*q);
            const dr=red[r],dg=(greenB[b]+greenR[r])>>16,db=blue[b];
            const tile=this._tileBuf32;
            if(solid(a,0)){
                const y=idctFlat(coeff[0]*this._lumaQuant[0]);
                tile.fill(0xff000000|(clip(y+db)<<16)|(clip(y+dg)<<8)|clip(y+dr));
                return;
            }
            const samples=this._ySpatial;
            this._transformPlane(0,this._lumaQuant,samples);
            if(!(dr|dg|db)){
                for(let j=0;j<64;j++)tile[j]=0xff000000|samples[j]*65793;
            }else{
                for(let j=0;j<64;j++){
                    const y=samples[j];
                    tile[j]=0xff000000|(clip(y+db)<<16)|(clip(y+dg)<<8)|clip(y+dr);
                }
            }
        }
        renderChroma63(){
            // Varying color. Retain the pinned inverse transforms and all
            // channel rounding, then store RGBA in one write per pixel.
            const y=this._ySpatial,cb=this._cbSpatial,cr=this._crSpatial;
            const t=this._tileBuf32;
            const a=this._transformPlane(0,this._lumaQuant,y);
            const b=this._transformPlane(64,this._chromaQuant,cb);
            const c=this._transformPlane(128,this._chromaQuant,cr);
            if(a>=0)y.fill(a);
            if(b>=0)cb.fill(b);
            if(c>=0)cr.fill(c);
            for(let j=0;j<64;j++){
                const v=y[j],u=cb[j],w=cr[j];
                const g=v+((greenB[u]+greenR[w])>>16);
                t[j]=0xff000000|(clip(v+blue[u])<<16)|(clip(g)<<8)|clip(v+red[w]);
            }
        }
    };
}
