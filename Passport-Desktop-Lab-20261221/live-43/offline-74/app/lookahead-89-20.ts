// Hidden replay only. One native slot, one renderer request. The slot stays
// pinned if a descriptor arrives while the last frame is being painted.
// release() is legal only after the caller has made a private copy.
// Avoid preparing another large patch if the current input is already
// over one 60 Hz frame old. The ordinary draw acknowledgement is independent.
export function freshInput(origin:number,now:number){
  return Number.isSafeInteger(origin)&&Number.isSafeInteger(now)&&origin>0&&now>=origin&&now-origin<=16666;
}
export class Lookahead<T>{
  private pending=false;
  private demand=false;
  private closed=false;
  private copying=false;
  private held?:T;
  request(){
    if(this.closed||this.demand)return false;
    this.demand=true;
    return true;
  }
  grant(){
    if(this.closed||this.pending||this.copying||this.held!==undefined)return false;
    this.pending=true;
    return true;
  }
  ready(value:T){
    if(!this.pending||this.closed||value===undefined)throw Error("Unpaid display");
    this.pending=false;
    this.held=value;
  }
  take(){
    if(this.closed||!this.demand||this.held===undefined)return;
    const packet=this.held;
    this.demand=false;
    this.copying=true;
    this.held=undefined;
    return packet;
  }
  release(){
    if(!this.copying||this.closed)throw Error("No private copy");
    this.copying=false;
  }
  stop(){
    this.closed=true;
    this.held=undefined;
  }
}
