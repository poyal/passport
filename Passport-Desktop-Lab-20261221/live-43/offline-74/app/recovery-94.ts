// One instance per manual tab in the isolated preload. A quiet desktop is
// not by itself a failure. A trusted link transition or a failed transfer
// on the same host can justify asking for the current image once.
export type LinkState="ready"|"offline"|"settling"|"refreshing"|"stalled";
type Scene={serial:number,visible:boolean};
export class ScreenRecovery{
  private last=0;
  private paintedAt=0;
  private interrupted=false;
  private firstWhileOffline:number|undefined;
  private due=0;
  private deadline=0;
  private used=false;
  private requested=0;
  private freeze=false;
  private ended=false;
  private state:LinkState="ready";
  constructor(private readonly notify:(state:LinkState)=>void,
              private readonly request:(serial:number)=>boolean){}
  private set(state:LinkState){
    if(this.state===state||this.ended)return;
    // A failed SSH operation alone need not interrupt a working display.
    // An unanswered or rejected screen request, however, leaves no safe
    // target for new input. Only a newer painted frame clears the block.
    if(state==="stalled")this.freeze=true;
    this.state=state;this.notify(state);
  }
  private reset(){
    this.interrupted=false;
    this.firstWhileOffline=undefined;
    this.freeze=false;
    this.due=this.deadline=0;
    this.set("ready");
  }
  paint(serial:number,now:number){
    if(this.ended||!Number.isSafeInteger(serial)||serial<=this.last)return;
    this.last=serial;this.paintedAt=now;
    // One buffered frame can still arrive just after a real disconnect.
    // While the OS still reports offline, require continuing delivery
    // over at least a second before treating a LAN stream as live.
    if(this.interrupted){
      this.firstWhileOffline??=now;
      if(now-this.firstWhileOffline<1000)return;
    }
    this.reset();
  }
  offline(){
    if(this.ended||this.interrupted)return;
    this.interrupted=true;
    this.firstWhileOffline=undefined;
    this.freeze=true;
    this.due=this.deadline=0;
    this.set("offline");
  }
  online(now:number){
    if(this.ended||!this.interrupted)return;
    this.interrupted=false;
    this.firstWhileOffline=undefined;
    this.arm(now);
  }
  transport(now:number){
    if(this.ended||this.interrupted||this.used||this.state!=="ready"||!this.last)return;
    this.arm(now);
  }
  private arm(now:number){
    // Let an existing stream drain before asking the native reader to
    // renew. Its serial, parser boundary and pressure checks still apply.
    this.due=Math.max(now+500,this.paintedAt+2200);
    this.deadline=this.due+8000;
    this.set("settling");
  }
  get timed(){return !this.ended&&(this.due>0||this.deadline>0);}
  get stateNow(){return this.state;}
  get blocked(){return this.freeze;}
  tick(now:number,scene:Scene){
    if(this.ended||this.interrupted||!this.deadline)return;
    if(now>=this.deadline){
      this.deadline=this.due=0;
      this.set("stalled");
      return;
    }
    if(!this.due||now<this.due||!scene.visible||scene.serial!==this.last||this.last<2)return;
    this.due=0;
    // Retain capacity for a later user gesture. Never resubscribe twice
    // for the same image or silently reopen an authenticated connection.
    if(this.used||this.requested===this.last)return;
    if(this.request(this.last)){
      this.used=true;this.requested=this.last;
      this.set("refreshing");
    }
  }
  manual(serial:number,now=performance.now()){
    if(this.ended||this.interrupted||serial<2||serial!==this.last||serial===this.requested)return false;
    if(!this.request(serial))return false;
    this.freeze=true;
    this.requested=serial;
    this.due=0;
    this.deadline=now+8000;
    this.set("refreshing");
    return true;
  }
  reply(serial:number,ok:boolean){
    if(this.ended||this.interrupted||this.last!==serial||this.requested!==serial)return;
    if(!ok&&this.state!=="ready"){
      this.deadline=this.due=0;
      this.set("stalled");
    }
  }
  dispose(){this.ended=true;this.due=this.deadline=0;}
}
