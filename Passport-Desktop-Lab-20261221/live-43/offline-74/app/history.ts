// One timeline per receiver. Arrival order between the helper, parent and
// receiver is not guaranteed. Retain numeric samples and fixed stage names only.
type Row=Record<string,number>;
const capacity=4096;
const totals=()=>({serials:0,missing:0,incomplete:0,presented:0,incompletePresent:0,
  submitted:0,lockUs:0,gateUs:0,mvsUs:0,rawUs:0,otherUs:0,scanUs:0,copyUs:0,
  scaleUs:0,encodeUs:0,writeUs:0});
type Totals=ReturnType<typeof totals>;
function accumulate(t:Totals,r:Row|undefined,helper:boolean){
  t.serials++;
  if(!r){t.missing++;return;}
  if(r.enterUs===undefined||r.input===undefined||helper&&r.begin===undefined)t.incomplete++;
  if(r.enterUs!==undefined){
    t.submitted++;
    t.lockUs+=r.lockedUs-r.enterUs;
    t.gateUs+=r.admittedUs-r.lockedUs;
    t.mvsUs+=r.mvsUs;t.rawUs+=r.rawUs;
    t.otherUs+=r.doneUs-r.admittedUs-r.mvsUs-r.rawUs;
  }
  if(r.packedUs!==undefined||r.output!==undefined){
    if(r.output===undefined||r.packedUs===undefined)t.incompletePresent++;
    else{
      t.presented++;
      t.scanUs+=r.copyUs-r.snapshotUs;
      t.copyUs+=r.copiedUs-r.copyUs;
      t.scaleUs+=r.scaledUs-r.scaleUs;
      t.encodeUs+=r.packedUs-r.scaledUs;
      t.writeUs+=r.flushedUs-r.packedUs;
    }
  }
}
const ordered=(a:number[])=>a.every((v,i)=>!i||a[i-1]<=v);
export class TrialHistory {
  onSample?:(id:number,row:Row)=>void;
  windowTrial:number|null=null;
  readonly rows=new Map<number,Row>();
  private past=totals();
  private helper:boolean;
  private last=0;
  private late=0;
  private invalid=0;
  traffic:Row|null=null;
  discardedAtDeadline=0;
  watch:Row|null=null;
  reader:Row|null=null;
  tuned=false;
  chroma=false;
  batchCopies=false;
  partialCopies=false;
  helperPid?:number;
  readonly sessionStages:string[]=[];
  readonly renewals:number[][]=[];
  chartRefresh:number[]|null=null;
  readonly chartPulses:number[][]=[];
  // No display identifiers or layout bodies. -1 and 0 select the default
  // and first screen. 1 denotes a layout notice during an active stream.
  readonly screenEvents:number[][]=[];
  acceptPulse(row:number[]){
    const prior=this.chartPulses.at(-1);
    if(!Array.isArray(row)||row.length!==10||!row.every(Number.isSafeInteger)||
       row.some((v,i)=>v<(i===2?-1:0))||row[0]!==this.chartPulses.length+1||row[0]>14500||
       row[4]>Math.min(row[3],131072)||row[7]>row[6]||(row[2]!==-1&&row[3]>row[2])||
       prior&&((prior[2]===-1)!==(row[2]===-1)||row.some((v,i)=>i!==4&&v<prior[i]))){
      this.invalid++;return false;
    }
    this.chartPulses.push(row);
    return true;
  }
  finalRead:number[]|null=null;
  offsetUs:number|null=null;
  lean=false;
  // All three Windows processes read the performance counter. The worker
  // supplies one wall anchor. Keep wall fields for auditing, never clip times.
  aligned(keys:Iterable<number> = this.rows.keys()){
    const offset=this.offsetUs;
    if(offset===null)throw Error('Missing clock anchor');
    const ms=(tick:number)=>Math.floor((tick+offset)/1000);
    const result:Record<number,Row>={};
    for(const id of keys){
      const r=this.rows.get(id);
      if(!r)continue;
      const v=result[id]={...r};
      if(r.beginTick!==undefined){
        v.wallBegin=r.begin;v.wallReceived=r.received;
        v.begin=ms(r.beginTick);v.received=ms(r.endTick);
      }
      if(r.inputTick!==undefined){v.wallInput=r.input;v.input=ms(r.inputTick);}
      if(r.outputTick!==undefined){v.wallOutput=r.output;v.output=ms(r.outputTick);}
    }
    return result;
  }
  pregrants=0;
  withheld=0;
  // Ignore the time spent looking at a still screen. Check age only when
  // a complete new message arrives. Missing trace history disables speculation.
  pendingLongEnough(displayed:number,incoming:number,now:number,output=0){
    const first=this.rows.get(displayed+1)?.inputTick;
    return incoming-displayed>=3&&first!==undefined&&Number.isSafeInteger(first)&&
      now-Math.max(first,output)>=24000;
  }
  private ringSize:number;
  constructor(helper:boolean,ringSize=131072){
    this.helper=helper;this.ringSize=ringSize;
  }
  record(id:number,values:Row){
    if(!Number.isSafeInteger(id)||id<1||id>0xffffffff||!Object.values(values).every(Number.isSafeInteger)){
      this.invalid++;return;
    }
    if(id<=this.past.serials){this.late++;return;}
    if(id>this.last){
      const limit=id-(process.env.PASSPORT_LAB_WINDOW_TRIAL==="1"&&!process.env.PASSPORT_LAB_SOAK?16384:capacity);
      while(this.past.serials<limit&&this.past.serials<this.last){
        const n=this.past.serials+1;
        accumulate(this.past,this.rows.get(n),this.helper);
        this.rows.delete(n);
      }
      // A missing prefix or a jump in sequence numbers must not turn into
      // work proportional to an arbitrary ID received on the pipe.
      if(this.past.serials<limit){
        this.past.missing+=limit-this.past.serials;
        this.past.serials=limit;
      }
      this.last=id;
    }
    const row=this.rows.get(id);
    if(row&&Object.keys(values).some(k=>Object.hasOwn(row,k))){this.invalid++;return;}
    if(row)Object.assign(row,values);
    else this.rows.set(id,values);
    this.onSample?.(id,values);
  }
  line(line:string,source:'helper'|'worker'){
    if(source==='helper'&&/^sessionStage (prompt|submitted|accepted|shared|cancelled|rejected|stopped)$/.test(line)){
      if(this.sessionStages.length<8)this.sessionStages.push(line.slice('sessionStage '.length));
      return;
    }
    if(source==='worker'&&line==='tuned 1'){this.tuned=true;return;}
    if(source==='worker'&&line==='chroma 1'){this.chroma=true;return;}
    if(source==='worker'&&line==='batchCopies 1'){this.batchCopies=true;return;}
    if(source==='worker'&&line==='partialCopies 1'){this.partialCopies=true;return;}
    if(line.length>240){this.invalid++;return;}
    const [tag,...args]=line.split(' ');
    const [id,a,b,c,d,e,f,g]=args.map(Number);
    if(source==='worker'&&tag==='windowTrial'){
      if(this.windowTrial===null&&args.length===1&&/^[0123]$/.test(args[0]))this.windowTrial=id;
      else this.invalid++;
      return;
    }
    if(source==='worker'&&tag==='bandTotals'){
      if(this.windowTrial===3&&args.length===3&&args.every(v=>/^\d{1,15}$/.test(v))&&a>=b)
        return this.record(id,{testedBands:a,decodedBands:b});
      this.invalid++;return;
    }
    if(source==='worker'&&tag==='tileTotals'){
      if(args.length===4&&args.every(v=>/^\d{1,15}$/.test(v))&&a>=b+c&&this.windowTrial!==null&&
        (!b||this.windowTrial===1)&&(!c||this.windowTrial>=2))
        return this.record(id,{refinedTotal:a,reusedTotal:b,groupedTotal:c});
      this.invalid++;return;
    }
    if(source==='helper'&&tag==='discardedAtDeadline'){
      if(!this.discardedAtDeadline&&args.length===1&&args[0]==='1')this.discardedAtDeadline=1;
      else this.invalid++;
      return;
    }
    const known=source==='helper'?['traffic','receive','due','watch','reader','pressure','counter','copies','writing','flushed','renewed','chartRefresh','chartPulse','screenEvent','finalRead']:['submit','present','anchor','credit','shapes','paths','detail'];
    if(!known.includes(tag))return;
    if(!args.every(v=>/^-?\d{1,16}$/.test(v)&&Number.isSafeInteger(Number(v)))){this.invalid++;return;}
    if(tag==='chartPulse'){this.acceptPulse(args.map(Number));return;}
    if(tag==='screenEvent'){
      const prior=this.screenEvents.at(-1);
      if(args.length===3&&id>=1&&id<=0xffffffff&&a>=0&&(b===-1||b===0||b===1)&&
         (!prior||id>=prior[0]&&a>=prior[1])&&this.screenEvents.length<256)this.screenEvents.push([id,a,b]);
      else this.invalid++;
      return;
    }
    if(tag==='chartRefresh'){
      const renew=this.renewals.at(-1);
      if(!this.chartRefresh&&args.length===4&&renew&&id===renew[0]&&a-renew[1]>=1500&&a>=b&&b>=2500&&c>=0)
        this.chartRefresh=[id,a,b,c];
      else this.invalid++;
      return;
    }
    if(tag==='finalRead'&&args.length===3&&id>0&&id<=0xffffffff&&a>=0&&b>=a&&b>0&&!this.finalRead){
      this.finalRead=[id,a,b];return;
    }
    if(tag==='writing'&&args.length===2&&a>0)return this.record(id,{writingTick:a});
    if(tag==='flushed'&&args.length===3&&a>=0&&b>=a&&b>0)
      return this.record(id,{publishedTick:a,flushedTick:b});
    if(tag==='renewed'&&args.length===3&&id>=2&&id<=0xffffffff&&a>=1800&&a>=b&&b>=1000&&
      id>(this.renewals.at(-1)?.[0]??0)&&this.renewals.length<2){
      this.renewals.push([id,a,b]);return;
    }
    if(tag==='detail'&&args.length===12){
      const [,tileCopies,drains,finishNs,directCount,directNs,waitNs,symbols,hits,endings,shortBits,longBits]=args.map(Number);
      if(args.every(v=>Number(v)>=0)&&tileCopies<=2*5120*2880&&directCount<=drains&&drains<=tileCopies&&
        directNs+waitNs<=finishNs&&(drains||!finishNs)&&(directCount||!directNs)&&
        hits<=symbols&&endings<=symbols&&shortBits<=hits*8&&shortBits>=hits&&
        (symbols>hits?longBits>=symbols-hits:longBits===0))
        return this.record(id,{tileCopies,drains,finishNs,directCount,directNs,waitNs,symbols,hits,endings,shortBits,longBits});
    }
    if(tag==='paths'&&args.length===12){
      const [,fullTiles,parsed,dcReads,unitHits,acBlocks,partialTiles,skipped,refined,narrow,spaceUs,joinUs]=args.map(Number);
      if(args.every(v=>Number(v)>=0)&&fullTiles+partialTiles<=2*5120*2880&&
        unitHits<=dcReads&&dcReads<=parsed&&parsed<=fullTiles&&acBlocks<=15*parsed&&
        skipped%4===0&&skipped+refined<=partialTiles&&narrow<=refined)
        return this.record(id,{fullTiles,parsed,dcReads,unitHits,acBlocks,partialTiles,skipped,refined,narrow,spaceUs,joinUs});
    }
    if(tag==='shapes'&&args.length===7&&[a,b,c,d,e,f].every(n=>n>=0)&&b<=a&&
      a+c+d+e>=1&&a+c+d+e<=512&&f<=2&&(!f||(a>=2&&a<=64&&!c&&!d&&e<=1)))
      return this.record(id,{fullRects:a,smallRects:b,partialRects:c,quantRects:d,rawRects:e,groupState:f});
    if(tag==='credit'&&args.length===7&&a>=0&&a<=id&&b>0&&d>0&&d<=e&&ordered([b,c,e,f]))
      return this.record(id,{requestedAt:a,requestRead:b,accepted:c,eligible:d,takeTick:e,copyTick:f});
    if(tag==='anchor'&&args.length===3&&this.offsetUs===null&&id>0&&a>0&&[0,1].includes(b)){
      this.offsetUs=id-a;this.lean=!!b;return;
    }
    if(tag==='counter'&&args.length===3&&a>0&&b>=a)return this.record(id,{beginTick:a,endTick:b});
    if(tag==='pressure'&&args.length===6&&[a,b,c,d,e].every(n=>n>=0)&&d<=b&&e<=this.ringSize)
      return this.record(id,{pauses:a,blockedUs:b,resumeUs:c,longestUs:d,buffered:e});
    if(tag==='copies'&&args.length===3&&a>=0&&b>=0&&b<=a)return this.record(id,{mvsBytes:a,savedBytes:b});
    if(tag==='reader'&&args.length===6&&!this.reader&&b>=0&&c>=0&&c<=d&&d<=this.ringSize&&
        d<=b&&e>=0&&(id===-1&&a===-1||id>=2350&&a>=0&&a<=b)){
      this.reader={retryMs:id,retryBytes:a,bytes:b,buffered:c,peak:d,pauses:e};return;
    }
    if(tag==='watch'&&args.length===7&&!this.watch&&[id,a,b,c,e,f].every(v=>v>=0)&&
        a<=id&&c<=id&&e>=f&&(a===0?d===-1:d>=0&&d<=e)){
      this.watch={reads:id,deltas:a,enables:b,tickles:c,firstMs:d,longestMs:e,tailMs:f};return;
    }
    if(tag==='traffic'&&args.length===6&&args.every(v=>Number(v)>=0)){
      this.traffic={wire:id,ms:a,mvs:b,body:c,raw:d,zlib:e};return;
    }
    if(tag==='due'&&args.length===2&&a>=0)return this.record(id,{due:a});
    if(tag==='receive'&&args.length===4&&a>=0&&b>=a&&c>=-1)
      return this.record(id,{begin:a,received:b,queued:c});
    if(tag==='submit'&&args.length===7&&ordered([0,a,b,c,d])&&e>=0&&f>=0&&e+f<=d-c)
      return this.record(id,{enterUs:a,lockedUs:b,admittedUs:c,doneUs:d,mvsUs:e,rawUs:f,
        start:Math.floor(a/1000),done:Math.floor(d/1000)});
    if(tag==='present'&&args.length===8&&ordered([0,a,b,c,d,e,f,g]))
      return this.record(id,{snapshotUs:a,copyUs:b,copiedUs:c,scaleUs:d,scaledUs:e,packedUs:f,
        flushedUs:g,packed:Math.floor(f/1000)});
    this.invalid++;
  }
  summary(){
    const all={...this.past},windows=[];
    const first=this.past.serials+1;
    let begin:number|null=null,end:number|null=null;
    for(let start=first;start<=this.last;start+=512){
      const part=totals(),last=Math.min(this.last,start+511);
      for(let n=start;n<=last;n++){
        const r=this.rows.get(n);
        accumulate(all,r,this.helper);accumulate(part,r,this.helper);
        if(r?.enterUs!==undefined){begin??=r.enterUs;end=r.doneUs;}
      }
      windows.push({first:start,last,...part});
    }
    return {first:this.last?first:null,last:this.last,retained:this.rows.size,evicted:this.past.serials,
      retainedMs:begin===null||end===null?null:(end-begin)/1000,late:this.late,invalid:this.invalid,all,windows};
  }
}
