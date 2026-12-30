// Offline proof from the two isolated windows and the authorized Mac trial.
// No host, account, PID, clipboard, screenshot or credential in the input.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {idAt,phase,median,pct95} from '../offline-61/replay.mjs';
const uint=x=>Number.isSafeInteger(x)&&x>=0;
function views({shown,closed},n,ends,w,h){
  assert.equal(shown.length,n);
  assert.equal(closed.length,ends);
  let previous=0;
  for(const [i,row] of shown.entries())assert.deepEqual(row,[i+1,w,h,1]);
  for(const [i,row] of closed.entries()){
    assert(row.length===5&&row.every(uint));
    const [count,delivered,workers,helpers,slots]=row;
    assert.deepEqual([count,workers,helpers,slots],[i+1,0,0,0]);
    assert(delivered>=previous&&(i>=n||delivered>previous));
    previous=delivered;
  }
}

export function offline({ui,tabs,launcher,prompt}){
  // Visible launcher, expected test title, graceful exit, profile removed.
  assert.deepEqual(launcher,[1,1,1,1]);
  // Focus, modal owner, owner enabled again, no pixels or live resources.
  assert.deepEqual(prompt,[[1,1,1],[1,0,0,0,0]]);
  views({shown:ui.shown.slice(0,-1),closed:ui.closed.slice(0,-1)},4,7,512,256);
  views({shown:ui.shown.slice(-1),closed:ui.closed.slice(-1)},1,1,512,256);
  assert.deepEqual(ui.refresh,[[1,2]]);
  assert.deepEqual([tabs.started,tabs.ended,tabs.peak,tabs.limit,tabs.foreignStop],[7,7,5,1,1]);
  assert.equal(tabs.alive+tabs.helpers+tabs.slotsAfterClose+tabs.invalidCommand+tabs.unknownNext,0);
  assert.deepEqual([tabs.switches,tabs.fileRevisits,tabs.sshSessions],[36,12,1]);
  assert(tabs.sftpListings>=12&&uint(tabs.elapsedMs)&&tabs.elapsedMs>0);
  assert.deepEqual([tabs.race,tabs.crossWindowRejected,tabs.crash,tabs.reload],[1,1,1,1]);
  assert.deepEqual([tabs.rfb.started,tabs.rfb.ended,tabs.rfb.errors],[7,7,0]);
  for(const k of ['raw','zlib','mvs','fragmented'])assert(uint(tabs.rfb[k])&&tabs.rfb[k]>0);
}

export function manual({live},count=2){
  views(live,count,count,2560,1440);
  assert.equal(live.accepted,count);
  assert.equal(live.motion.length,count);
  const all=[],moving=[];
  for(const [i,v] of live.motion.entries()){
    assert.equal(v.length,9);
    const [n,frames,start,end,skew,final,backwards,glyphs,rows]=v;
    assert.deepEqual([n,final,backwards,glyphs,rows.length],[i+1,60,0,48,48]);
    assert(uint(frames)&&frames>=48&&frames<=live.closed[i][1]-(live.closed[i-1]?.[1]??0));
    assert([start,end,skew].every(Number.isFinite)&&start>0&&end>0&&Math.max(start,end)<25&&Math.abs(skew)<15);
    for(const [j,row] of rows.entries()){
      const [id,confirmed,ms]=row;
      assert.equal(row.length,3);
      assert.equal(id,idAt(j));
      assert.equal(confirmed,1);
      assert(Number.isFinite(ms)&&ms>=0);
      all.push(ms);
      if(phase(id)==='sustained')moving.push(ms);
    }
  }
  assert.equal(moving.length,12*count);
  const stats=x=>({n:x.length,median:Number(median(x).toFixed(2)),p95:pct95(x),max:Math.max(...x),
    within150:x.filter(t=>t<=150).length});
  return {all:stats(all),moving:stats(moving)};
}

export function resumed({delayed}){
  const result=manual({live:delayed},1);
  const row=delayed.renewed;
  assert(Array.isArray(row)&&row.length===7&&row.every(uint));
  const [before,after,ms,subscribed,notices,serial,refresh]=row;
  assert(after>before&&before>=2&&ms>0&&ms<=8000);
  assert.deepEqual([subscribed,notices,serial],[1,1,before]);
  assert(refresh===0||refresh===before);
  return {ms,redraw:!!refresh,...result};
}

export function backgroundCheck({background}){
  const stats=manual({live:background},1);
  const {idle,returned}=background;
  assert.equal(idle.length,43);
  for(const [i,row] of idle.entries()){
    assert(row.length===6&&row.every(uint)&&row[0]===i);
    const [,elapsed,delivered,sequence]=row;
    assert(Math.abs(elapsed-30000*i)<5000);
    if(i){
      const previous=idle[i-1];
      assert(row.every((x,k)=>x>=previous[k]));
      assert(sequence>previous[3]&&sequence-previous[3]<78);
      // The tab can still be holding one previously granted update.
      assert(delivered-idle[0][2]<=1);
    }
  }
  assert(returned.length===7&&returned.every(uint));
  const [old,current,ms,delivered,pulses,bytes,serial]=returned;
  const last=idle.at(-1);
  assert(current>=old&&old>0&&ms>0&&ms<=8000);
  assert(delivered>=last[2]&&pulses>last[3]&&bytes>last[4]&&serial>last[5]);
  assert(delivered-idle[0][2]<=1);
  assert(current>=last[5]&&current>old);
  return {elapsed:last[1],updatesWhileHidden:delivered-idle[0][2],
    inputGrowth:last[5]-idle[0][5],bytesRead:last[4]-idle[0][4],ms,...stats};
}

if(import.meta.main){
  const d=JSON.parse(readFileSync(new URL('manual-89-29.json',import.meta.url),'utf8'));
  offline(d);
  const result=manual(d);
  console.log('manual',JSON.stringify(result));
  console.log('first subscription deferred',JSON.stringify(resumed(d)));
  console.log('return to Mac tab',JSON.stringify(backgroundCheck(d)));
  for(const change of [
    a=>a.live.accepted--,a=>a.live.closed[1][2]++,a=>a.live.motion[0][8].pop(),
    a=>a.live.motion[0][8][4][1]=0,a=>a.live.motion[1][8][1][2]=null,a=>a.live.motion[1][7]--,
    a=>a.ui.refresh=[],a=>a.tabs.rfb.errors++,a=>a.tabs.peak--,a=>a.tabs.slotsAfterClose++,
    a=>a.delayed.renewed[1]=a.delayed.renewed[0],a=>a.delayed.renewed[5]++,
    a=>a.delayed.motion[0][8][0][2]=-1,a=>a.background.idle.pop(),
    a=>a.background.idle[1][2]+=4,a=>a.background.returned[1]=0,
    a=>a.launcher[3]=0,a=>a.prompt[0][0]=0,a=>a.prompt[1][1]=1
  ]){
    const a=structuredClone(d);
    change(a);
    assert.throws(()=>{offline(a);manual(a);resumed(a);backgroundCheck(a)},assert.AssertionError);
  }
}
