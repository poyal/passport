// Offline receipt only. No hardware, app launch, networking, credentials or writes.
// Run with node --permission --allow-fs-read=. ./verify-offline-95.mjs.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'));
const receipt=read('offline-95.json');
const previous=read('recovery-92.json');
const same=assert.deepEqual;
const MiB=1024*1024;
const watchers=[
  'idle-day','online-only','stable-serial','quiet-boundary','buffered-frame','lan-without-internet',
  'manual-no-reply','manual-refused','transport-stalled','transport-refused','closed','hidden-expired',
  'transport-advisory','manual-first','negative-reply','request-rejected','second-outage'
];
const transactions=[
  'snapshot-beforeRead','snapshot-afterRead','snapshot-confirmText','snapshot-confirmFolder',
  'snapshot-unavailable',
  'roundTrip','midUpload','midDownload','emptyFolders','unicodeNfc','interruptedKey-1','interruptedKey-2',
  'interruptedKey-3','interruptedKey-4','interruptedKey-5','textOnce','oneMiBText','textEdges',
  'invalidUtf8','staleText','lostTextAck','noTextReplay','folderRetryCopy','retryFolder-add',
  'retryFolder-replace','retryFolder-remove','retryFolder-edit','retryFolder-empty','retryFolder-link',
  'macBoardMoved','winBoardMoved','fileConflictOnMac','folderConflictOnWindows','previousUploadIntact',
  'sameNameNormalization','hiddenChild','hardLinks','declineFolder','emptyClipboard','put-resume-first',
  'put-resume-twice','put-resume-hash','put-cancel','put-blur','put-abortBackoff','put-badPayload',
  'put-badPrefix','put-changedSource','put-earlyFailure','put-closeDuringTransfer','get-resume-first',
  'get-resume-twice','get-resume-hash','get-cancel','get-blur','get-abortBackoff','get-badPayload',
  'get-badPrefix','get-changedSource','get-earlyFailure','get-closeDuringTransfer',
  'existingEmptyFolderOnResume','lostPublishReceipt','clipboardChangedOnResume','stagedChangedOnDisk',
  'duplicateGestureDuringResume','cancelBeforePublication','wrongReplyRefused','remoteSyncFull',
  'localSyncFull','foreignPartPreserved','commit-earlyAbort','commit-lateAbort','commit-badAcknowledgment',
  'preflight-1-low','preflight-1-fit','preflight-2-low','preflight-2-fit','diskProgress-bad',
  'diskProgress-lost','diskProgress-cancel','remoteSplitCorruption','win-editChild','win-addChild',
  'mac-editChild','mac-addChild','retriesExhausted','tenSecondOutage',
  'win-savedEdit','win-sameTime','mac-savedEdit','mac-sameTime',
  'ntfsJunction','actualTooDeep','realMaxTree','wallExpiry','sshExpiry','silentSsh','hiddenClipboardSsh','fourGiB'
];
const completed=['filesPasted','filesCopied','pasted','copied','inserted'];
const bridge={events:['paste','copy','paste','copy','insert'],boards:['read','write','read','write'],commands:20,completed};
function positive(n){assert(Number.isSafeInteger(n)&&n>0);}
function numeric(array,length){
  assert.equal(array.length,length);
  for(const n of array)assert(Number.isSafeInteger(n)&&n>=0);
}
function released(rows,count){
  assert.equal(rows.length,count);
  let last=0;
  for(const [i,[session,delivered,...rest]] of rows.entries()){
    assert.equal(session,i+1);
    positive(delivered);
    assert(delivered>=last);
    same(rest,[0,0,0]);
    last=delivered;
  }
  return last;
}
function controls(a){
  assert.equal(a.board,12);
  same(a.trace,previous.board.trace);
  same(a.pipe,[previous.board.results,1,6]);
  same(a.slots,[335,32,0]);
  same(a.edges,[8,4,1048576,16]);same(a.read,[1,1,1,2]);
  same(a.cases,previous.files.tests);
  assert.equal(a.total,24);
  same(a.ui,[844,1220,4,1,0,0]);same(a.formats,[12,1]);
  same([a.clean,a.validated],[1,true]);
  same(a.trusted,{keyEvents:6,untrusted:0,buttons:[4,2],wheel:[16,8],dragged:[-1,0,0],release:true});
  same(a.link,{widths:[760,844,1024,1220],stages:4,stale:0,after:2,paused:true});
  same(a.focus,{compositionRelease:2,staleRepeats:0,fresh:2,heldRepeat:3,orphanGestures:0});
  same(a.hidden,{blocked:true,stale:0,fresh:2,refreshAvailable:true});
  same(a.width,{pixels:2560*1440,scaled:13*8192,layouts:13,masks:257});
  same(a.refresh,[1,2]);
  released(a.views.slice(0,7),7);released(a.views.slice(7),1);
}
function display(d){
  same(d.watch,watchers);
  const modes=['natural','resubscribe','full','hidden','no-reply','close','quiet'];
  same(d.results.map(v=>v[0]),modes);
  for(const [i,[name,held,until,renewed,fullSerial]] of d.results.entries()){
    numeric([held,until,renewed,fullSerial],4);
    assert(held>=[295,995,9995,445,245,0,0][i]);
    if(name==='close'){same(d.results[i],[name,0,0,0,0]);continue;}
    if(name==='quiet')assert.equal(held,0);
    if(name==='no-reply')assert(until>=8000);
    else assert(until>0&&until<7000);
    assert.equal(renewed,name==='natural'?0:1);
    // The last value is the serial of the stale image, not a count.
    assert.equal(fullSerial,name==='full'||name==='no-reply'?2:0);
  }
  released(d.released,7);
  same(d.native,{tests:57,complete:3,invalid:6,live:1,zlibStream:4,markerPairs:82,refreshBounds:33,
    logicalPixels:14745600,geometryCases:1000,pendingChanges:32,rawMarkers:82,track:4,colors565:65536,
    settledReferences:40,pairedIDs:48,markerCells:16,idleBudget:5,bands:500,stops:37,
    fastStops:37,order:"ABBABAAB",stalePaint:"ok",coverageCases:41,autoPush:9,paced:6,
    matched:2,queue:6,strips:2,ring:2,bursts:2000});
  assert(d.control);
  same(d.synthetic,['Check','Wait']);same(d.boundaries,[39,60001]);
  const waits=d.wait.toSorted(([left],[right])=>left-right);
  same(waits.map(([id,,enables])=>[id,enables]),[[0,0],[1,1],[2,1]]);
  for(const [id,ms,,enabledAt] of waits){
    assert(ms>=(id===1?1800:20000));
    if(id===0)assert.equal(enabledAt,0);
    else assert(enabledAt>=1800&&enabledAt<=ms);
  }
}
function tabs(r,minutes=0,rounds=0){
  const total=rounds||minutes;
  const count=total?8:7;
  same([r.started,r.ended,r.peak,r.helpers,r.alive,r.slotsAfterClose,r.helpersStarted],[count,count,5,0,0,0,0]);
  same([r.sshSessions,r.crossWindowRejected,r.foreignStop,r.crash,r.reload,r.race,r.wide,r.apple],[1,1,1,1,1,true,true,false]);
  same([r.minuteChecks,r.profileRounds,r.switches,r.sftpListings,r.fileRevisits],[minutes,rounds,3*(12+total),14+total,12+total]);
  same([r.limit,r.invalidCommand,r.unknownNext,r.closedNext,r.closedStop],[1,0,0,0,0]);
  same([r.hidden.mode,r.hidden.shown,r.hidden.focused],['hidden',0,0]);
  same([r.rfb.started,r.rfb.ended,r.rfb.errors],[count,count,0]);
  [r.delivered,r.full,r.sparse,r.merged,r.rfb.raw,r.rfb.zlib,r.rfb.mvs,r.rfb.fragmented].forEach(positive);
  assert(r.full>=6&&r.bytes<r.fullBytes&&r.full+r.sparse===r.delivered);
  assert(r.holdMs>=minutes*60000+rounds*1400&&r.elapsedMs>r.holdMs);
  assert.equal(r.memoryKiB.length,Math.floor(total/5));
}
function rdp(p){
  assert(p.passed);
  same(p.rows.map(r=>r[0]),['valid','split','wrongPin','expired','future','short','refused','noNla','otherLength','slow']);
  for(const [name,elapsed,extra] of p.rows){
    numeric([elapsed,extra],2);
    assert.equal(extra,0);
    if(name==='slow')assert(elapsed>=7750&&elapsed<10500);
  }
}
function files(t){
  same(t.cases,transactions);
  assert.equal(new Set(t.cases).size,100);
  same(t.pipe,{splits:40,rejectedPeers:9,rejectedSizes:10,truncations:8,cancellations:5,headerLimit:65536});
  same(t.plans,{valid:505,rejected:572,untrustedStatus:7,bootstraps:4});
  const f=t.outage;
  same([f.attempts,f.offset],[5,786468]);
  assert(f.elapsedMs>=10000);
  same([t.batch.files,t.batch.items],[1023,1024]);positive(t.batch.uploadMs);positive(t.batch.downloadMs);
  numeric(t.expiry,2);assert(t.expiry.every(ms=>ms>=45000&&ms<54000));
  same(t.closed,[1,1,1]);
  same(t.ui,bridge);
  const size=12*MiB+831;
  assert.equal(t.ssh.length,2);
  for(const [index,s] of t.ssh.entries()){
    const peers=index===0?t.blackout.retries.length+2:4;
    same([s.size,s.handshakes,s.commands,s.drops,s.stalls],[size,peers,peers,2,2]);
    same([s.clients,s.sockets,s.processes],[0,0,0]);
    numeric(s.pauses,2);numeric(s.offsets,2);
    assert(s.pauses.every(n=>n>=10000));
    assert(s.offsets.every(n=>n>=MiB&&n<size-MiB));
  }
  const b=t.blackout;
  numeric(b.blackouts,2);assert(b.blackouts.every(ms=>ms>=15000&&ms<35000));
  assert(b.shaped>150);
  same(b.pauses,t.ssh[0].pauses);same(b.offsets,t.ssh[0].offsets);
  same([b.handshakes,b.commands],[t.ssh[0].handshakes,t.ssh[0].commands]);
  // At most four retries per direction, including a possible wait
  // while the upload helper is handing over its verified checkpoint.
  const pivot=b.retries.indexOf(1,1);
  assert(pivot>=1);
  for(const group of [b.retries.slice(0,pivot),b.retries.slice(pivot)]){
    assert(group.length<=4);
    same(group,group.map((_,i)=>i+1));
  }
  same(t.text,{roundTrip:true,insert:true,handshakes:7,commands:7,processes:0,sockets:0,clients:0});
  large(t);
}
function large(t){
  const g=t.large;
  same([g.length,g.hashes,g.keys,g.picks,g.peers,t.done],[4096*MiB,3,5,1,6,true]);
  same(g.offsets,[0,2304,3584,0,2048,3840].map(v=>v*MiB));
  same(g.retries,[1,2,1,2]);
  numeric(g.ms,3);g.ms.forEach(positive);
  numeric(g.peak,4);g.peak.forEach(positive);
  assert(g.peak[3]<512*MiB&&g.samples>=17);
}
function transfers(t,complete=true){
  const n=t.samples.length;
  assert.equal(t.complete,complete);
  assert(n>1);
  same(t.ui,bridge);
  assert.equal(t.closed,n);
  if(complete){
    assert(t.elapsedMs>=1800000);
    same([t.rounds,t.actions,t.handshakes,t.cuts,t.stalls,t.peers],[n,5*n,7*n,2*n,2*n,0]);
    assert(!('stop' in t));
  }else{
    assert.equal(t.stop,'fixture-key-format');
    assert(!('rounds' in t||'elapsedMs' in t));
  }
  let last=0;
  for(const [i,r] of t.samples.entries()){
    numeric(r,17);
    const [round,ms,heap,rss,arrays,handles,renderer,nodes,listeners,a,b,put,get,...outcome]=r;
    assert.equal(round,i+1);
    assert(ms>last&&(!complete||ms<=t.elapsedMs)&&a>=10000&&b>=10000&&ms-last>=a+b);
    [heap,rss,arrays,renderer,nodes,listeners].forEach(positive);
    assert(put>=MiB&&get>=MiB&&put<11*MiB+831&&get<11*MiB+831);
    same(outcome,[7,2,2,0]);
    same([handles,nodes,listeners],[t.samples[0][5],t.samples[0][7],t.samples[0][8]]);
    last=ms;
  }
  if(complete)assert(last>=1800000&&t.elapsedMs-last<1000);
}
function lifetime(t){
  const delivered=released(t.released,32);
  same([t.samples.length,t.started,t.ended,t.interrupted,t.hiddenReturns,t.delivered],[32,32,32,4,32,delivered]);
  let elapsed=0,serials=0;
  for(const [index,row] of t.samples.entries()){
    assert.equal(row.i,index+1);
    assert(row.elapsed>=113000&&row.final>18000);
    elapsed+=row.elapsed;serials+=row.final;
    const live=row.running,end=row.closed;
    numeric(live,14);numeric(end,14);
    assert(live[11]>0&&live[11]<=4096&&live[13]<=4096);
    live.slice(2,6).forEach(positive);
    same(end.slice(2,6),[0,0,0,0]);same(end.slice(11),[0,0,0]);
    for(const r of [live,end])assert(r[0]>0&&r[0]<2200*MiB&&r[1]>0&&r[1]<12000);
    assert(t.released[index][1]>(t.released[index-1]?.[1]??0));
  }
  same([t.activeMs,t.frames],[elapsed,serials]);
  assert(elapsed>=3600000&&elapsed<=t.elapsedMs&&delivered<serials);
}
function endurance(e){
  tabs(e,120);
  const rows=e.timeline;
  assert.equal(rows.length,27);
  same(rows.map(s=>s.stage),['start',...Array.from({length:24},(_,i)=>'minute-'+(i+1)*5),
      'closed-before-reload','released']);
  for(const [index,s] of rows.entries()){
    const prev=rows[index-1],count=index<=24?4:0;
    same([s.slots,s.native.count],[count,count]);
    [s.electron.private,s.electron.handles,s.electron.count,s.heap,s.dom.jsEventListeners].forEach(positive);
    assert(s.elapsedMs>0&&s.elapsedMs<=e.elapsedMs&&s.delivered<=e.delivered&&s.frames<=e.rfb.mvs);
    if(prev)assert(s.elapsedMs>prev.elapsedMs);
    if(count){
      positive(s.native.private);positive(s.native.handles);
      if(prev){
        assert(s.elapsedMs>=index*300000&&s.delivered>prev.delivered&&s.frames>prev.frames);
      }
    }else same([s.native.handles,s.native.private,s.native.working],[0,0,0]);
  }
  assert(rows[24].elapsedMs<=e.holdMs);
}
function canvas(c){
  same(c.input,[65536,125,256,24,12,11,32]);
  same(c.modes.map(m=>m.name),['plain','rgb','split','reuse']);
  let pixels=0;
  for(const [i,m] of c.modes.entries()){
    same(m.areas,[0,1,2,3,4,4,3,2,1,1,2,3,4,4,3,2,1,4]);
    same([m.frames,m.pixels,m.differences],[18,18*2560*1440,0]);
    same([m.original,m.bytes],[110493696,i%2?83132416:110493696]);
    pixels+=m.pixels;
  }
  assert.equal(pixels,265420800);
}
function memory(m){
  same(m.map(r=>r.echo),[true,false]);
  for(const sample of m){
    tabs(sample.tabs,0,75);
    const r=sample.samples;
    same(r.map(a=>a[0]),['start','round-15','round-30','round-45','round-60','round-75',
      'hidden-60s','closed-before-reload','released']);
    assert(r[6][1]-r[5][1]>=60000);
    for(const [i,s] of r.entries()){
      numeric(s.slice(1),9);
      if(i)assert(s[1]>r[i-1][1]);
      if(i<7){
        assert(s[6]>s[7]&&s[7]>0);
        same(s.slice(8),[28,4]);
      }else same(s.slice(8),[0,0]);
    }
    // The only growth in attached nodes was inside the terminal.
    for(const row of r.slice(1,7))assert.equal(row[6]-r[0][6],row[7]-r[0][7]);
    assert.equal(r[6][7]-r[0][7],sample.echo?18:0);
    assert(r[7][3]<r[6][3]);
  }
}
function baselines(h,d){
  same(h.saved,{codec:136,shutdown:102,repair:80,network:21,virtual:7,zlib:15344,mvs:30981});
  same(h.intervals,Array.from({length:3},()=>[10000,157601,2,0,192]));
  same([h.viewer,h.timing,h.compiled,h.paint,h.invalid,h.previous,h.minutes],[[3,0],960,true,6,3,[62,63,64],75]);
  same([d.pins,d.verified],[9,252]);
  same(d.vectors,{frames:751,states:60,cacheWrites:70656,invalid:12});
  const soak=d.soak;
  assert(soak.elapsedMs>=300000&&soak.frames>=256&&soak.cacheChecks===Math.floor(soak.frames/4));
  assert(soak.growthBytes<32*MiB&&soak.handleDelta<=2&&soak.peakBytes>0);
  assert.equal(soak.isolatedFailures,3);
}
function repeatChecks(a){
  same([a.link[0],a.link[3],a.link[4]],['full',1,2]);
  assert(a.link[1]>=9995&&a.link[2]>0&&a.link[2]<7000);
  same([a.batch.files,a.batch.items],[1023,1024]);positive(a.batch.uploadMs);positive(a.batch.downloadMs);
  numeric(a.expiry,2);assert(a.expiry.every(ms=>ms>=45000&&ms<54000));
  numeric(a.blackouts,2);assert(a.blackouts.every(ms=>ms>=15000&&ms<35000));
}
function macBoard(m){
  same(m.prior,['bodyChange','bodyFocus','readChange','settleChange','filesFocus','readFocus']);
  same(m.formats,{texts:2,paths:16,writes:3,rejected:[
    'trial','empty','extra','nul','embedded','malformed','oversized','many',
    'scheme','otherHost','hostLength','pathLength','badPath','missingPath'
  ]});
  const events=[];
  for(const name of ['stable','bodyChange','bodyFocus','writeFocus','readChange','readFocus']){
    events.push(['put',name,name==='stable'?'ok':name.endsWith('Change')?'changed':'focus']);
  }
  for(const name of ['stable','timeout','settleChange','settleFocus','filesChange','filesFocus','readChange','readFocus']){
    events.push(['treeCopy',name,name==='stable'?'ok':name==='timeout'?'unchanged':name.endsWith('Change')?'changed':'focus']);
  }
  same(m.events,events);
}
function verify(r){
  same([r.version,r.platform,r.scope,r.network,r.realDevices,r.systemClipboard],
    [95,'windows-x64','isolated','loopback',0,false]);
  assert.equal(r.product,'e396316c9e52e73a335ba364c394a2f5890d050b');
  assert.equal(r.code,'925b7cc83216f83db57d15f07891ac005f3bf298');
  same([r.history,r.completed],[97,9]);
  same(Object.keys(r.groups),['Local','Link','Tabs','Files','Canvas','TabMemory','TransferSoak','Lifetime','Endurance']);
  Object.values(r.groups).forEach(positive);
  controls(r.adapter);display(r.screen);canvas(r.canvas);tabs(r.tabs);
  rdp(r.rdp);files(r.tree);transfers(r.transfer);lifetime(r.lifetime);endurance(r.endurance);memory(r.memory);
  const first=r.firstScreens;
  lifetime(first.lifetime);endurance(first.endurance);canvas(first.canvas);memory(first.memory);
  assert(r.groups.Lifetime>=r.lifetime.elapsedMs&&r.groups.Endurance>=r.endurance.elapsedMs);
  assert(r.groups.TransferSoak>=r.transfer.elapsedMs);
  assert(r.groups.TabMemory>=r.memory.reduce((n,m)=>n+m.tabs.elapsedMs,0));
  assert(r.groups.Files>=r.tree.large.ms.reduce((n,t)=>n+t,0)+r.tree.batch.uploadMs+r.tree.batch.downloadMs);
  assert.equal(r.trials.length,5);
  for(const [i,t] of r.trials.entries())transfers(t,i!==1);
  assert.equal(r.trials[1].closed,43);
  same([r.fixture.shapes,r.fixture.closed],[1024,1]);
  same(r.fixture.text,r.tree.text);
  const f=r.fixture.ssh;
  same([f.size,f.handshakes,f.commands,f.drops,f.stalls,f.processes,f.clients,f.sockets],
       [12*MiB+831,4,4,2,2,0,0,0]);
  numeric(f.pauses,2);numeric(f.offsets,2);
  assert(f.pauses.every(ms=>ms>=10000)&&f.offsets.every(n=>n>=MiB&&n<f.size-MiB));
  macBoard(r.mac);
  const basic=r.defaultRun;
  same([basic.completed,basic.large,basic.rdp,basic.strict,basic.formats],[4,0,10,1,1024]);
  same(basic.groups,Object.keys(r.groups).slice(0,4));
  same(basic.cases,transactions.slice(0,-1));
  same(basic.text,r.tree.text);
  same(basic.closed,[1,1,1]);
  repeatChecks(basic);
  same(r.rollback.before,['win-savedEdit','win-sameTime','mac-savedEdit','mac-sameTime']);
  same(r.rollback.after,r.rollback.before);
  same(r.tree.cases.filter(name=>r.rollback.after.includes(name)),r.rollback.after);
  baselines(r.old,r.decoder);
  assert.equal(r.earlier.length,4);
  for(const [i,a] of r.earlier.entries()){
    same([a.completed,a.cases],[4,[91,91,96,100][i]]);
    repeatChecks(a);large(a);
  }
  same(r.verifiedBuilds,[9,1,1,1,1,1,4,4,1,1,1,4,1,1,1,1,4,1,1,1,4]);
  const c=r.cleanup;
  assert(c.builds>=r.verifiedBuilds.reduce((a,b)=>a+b,0)&&c.ports>0);
  same([c.folders,c.processes,c.listeners],[0,0,0]);
}
verify(receipt);

// Deliberately damage independent counters in memory. An inconsistent
// receipt must be rejected without editing any source or stored evidence.
const mutations=[
  r=>r.systemClipboard=true,r=>r.network='external',r=>r.completed--,r=>r.adapter.cases.pop(),
  r=>r.adapter.focus.orphanGestures++,r=>r.adapter.hidden.stale++,r=>r.screen.results[2][1]=0,
  r=>r.screen.results[2][4]=0,r=>r.screen.released[1][2]++,r=>r.screen.watch.pop(),
  r=>r.rdp.rows[2][2]++,r=>r.rdp.rows[9][1]=20000,r=>r.tree.cases.pop(),
  r=>r.tree.expiry[1]=900,r=>r.tree.plans.valid--,r=>r.tree.large.offsets[2]++,
  r=>r.tree.ssh[0].processes++,r=>r.tree.blackout.blackouts[1]=0,r=>r.tree.text.roundTrip=false,
  r=>r.tree.pipe.truncations--,r=>r.tree.ui.completed.pop(),r=>r.transfer.samples[1][16]++,
  r=>r.transfer.actions++,r=>r.lifetime.samples[3].closed[11]++,r=>r.lifetime.activeMs--,
  r=>r.endurance.timeline[22].slots--,r=>r.endurance.rfb.errors++,r=>r.endurance.holdMs=1,
  r=>r.canvas.input[3]--,r=>r.canvas.modes[3].differences++,r=>r.memory[1].samples[4][8]++,
  r=>r.earlier[0].large.hashes--,r=>r.old.intervals.pop(),r=>r.decoder.soak.cacheChecks++,
  r=>r.adapter.read[1]--,r=>r.trials[0].handshakes--,r=>r.memory[0].samples[3][7]++,
  r=>r.rollback.before.pop(),r=>r.rollback.after.pop(),r=>r.trials[1].complete=true,r=>r.earlier[2].link[3]++,
  r=>r.trials[2].samples.pop(),r=>r.mac.events.pop(),r=>r.mac.formats.rejected.pop(),r=>r.defaultRun.large++,
  r=>r.defaultRun.strict--,r=>r.mac.prior.pop(),
  r=>r.fixture.shapes--,r=>r.trials[1].closed++,r=>r.fixture.ssh.clients++,r=>r.defaultRun.formats--,
  r=>r.groups.Endurance=1,r=>r.firstScreens.memory[0].samples.pop(),r=>r.groups.TransferSoak=1,
  r=>r.firstScreens.lifetime.interrupted--,r=>r.firstScreens.endurance.alive++,r=>r.trials[4].samples.pop(),
  r=>r.cleanup.processes++,r=>r.cleanup.folders++,r=>r.cleanup.listeners++
];
for(const change of mutations){
  const edited=structuredClone(receipt);
  change(edited);
  assert.throws(()=>verify(edited),assert.AssertionError);
}
console.log('verified=95 cases='+transactions.length+' cycles='+receipt.lifetime.ended+
  ' groups='+receipt.completed+' transferRounds='+[...receipt.trials,receipt.transfer].filter(t=>t.complete).map(t=>t.rounds).join(',')+
  ' incomplete='+receipt.trials.filter(t=>!t.complete).length+' minutes='+receipt.endurance.minuteChecks+
  ' rejectedMutations='+mutations.length);
